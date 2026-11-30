interface Env {
  GEMINI_API_KEY: string
  TMDB_API_KEY: string
  ALLOWED_ORIGIN: string
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://yose.is-a.dev',
  'https://yohn-maistre.github.io'
]

function resolveAllowedOrigin(request: Request, env: Env): { allowed: boolean; origin: string } {
  const configured = env.ALLOWED_ORIGIN || 'https://yose.is-a.dev'
  const reqOrigin = request.headers.get('Origin')
  if (!reqOrigin) {
    // Allow non-browser GET /tmdb/search calls without Origin, but token minting checks below.
    return { allowed: false, origin: configured }
  }
  const allowlist = new Set([configured, ...DEFAULT_ALLOWED_ORIGINS])
  if (allowlist.has(reqOrigin)) {
    return { allowed: true, origin: reqOrigin }
  }
  try {
    const u = new URL(reqOrigin)
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
      return { allowed: true, origin: reqOrigin }
    }
  } catch {}
  return { allowed: false, origin: configured }
}

const cors = (origin: string) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin'
})

const json = (body: unknown, status: number, headers: HeadersInit) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  })

/** Lightweight in-isolate sliding-window burst limiter per IP + route. */
const RATE_BUCKETS = new Map<string, number[]>()
function checkRateLimit(key: string, maxRequests: number, windowMs: number): { ok: boolean; retryAfter?: number } {
  const now = Date.now()
  const cutoff = now - windowMs
  const existing = (RATE_BUCKETS.get(key) ?? []).filter((ts) => ts > cutoff)
  if (existing.length >= maxRequests) {
    const retryAfter = Math.max(1, Math.ceil((existing[0] + windowMs - now) / 1000))
    RATE_BUCKETS.set(key, existing)
    return { ok: false, retryAfter }
  }
  existing.push(now)
  RATE_BUCKETS.set(key, existing)
  if (RATE_BUCKETS.size > 2000) {
    // Periodic eviction to prevent unbounded memory growth.
    for (const [k, list] of RATE_BUCKETS) {
      if (list.every((ts) => ts <= cutoff)) RATE_BUCKETS.delete(k)
    }
  }
  return { ok: true }
}

type ErrorKind = 'rate-limit' | 'quota' | 'auth' | 'upstream' | 'unknown'

interface ClassifiedError {
  kind: ErrorKind
  status: number
  message: string
  retryAfter?: number
}

const SAFE_MESSAGES: Record<ErrorKind, string> = {
  'rate-limit': 'Voice service is busy right now. Try again shortly.',
  quota: 'Daily voice quota is temporarily exhausted.',
  auth: 'Voice service authentication failed.',
  upstream: 'Voice service is temporarily unavailable.',
  unknown: 'Unexpected upstream error.'
}

async function classifyUpstream(res: Response): Promise<ClassifiedError> {
  const status = res.status
  const text = await res.text()
  let retryAfter: number | undefined

  const header = res.headers.get('retry-after')
  if (header) {
    const n = Number.parseInt(header, 10)
    if (Number.isFinite(n)) retryAfter = n
  }

  if (retryAfter === undefined && text) {
    const m = text.match(/"retryDelay"\s*:\s*"(\d+)s"/)
    if (m) retryAfter = Number.parseInt(m[1], 10)
  }

  let kind: ErrorKind = 'unknown'
  if (status === 429) {
    kind = 'rate-limit'
    if (retryAfter === undefined) retryAfter = 60
  } else if (status === 403) {
    kind = /quota|limit/i.test(text) ? 'quota' : 'auth'
    if (kind === 'quota' && retryAfter === undefined) retryAfter = 60
  } else if (status === 401) {
    kind = 'auth'
  } else if (status >= 500) {
    kind = 'upstream'
  }

  return { kind, status, message: SAFE_MESSAGES[kind], retryAfter }
}

async function mintEphemeralToken(env: Env): Promise<Response> {
  const now = Date.now()
  const expire_time = new Date(now + 30 * 60_000).toISOString()
  const new_session_expire_time = new Date(now + 60_000).toISOString()

  return fetch(
    `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uses: 1,
        expire_time,
        new_session_expire_time
      })
    }
  )
}

async function searchTmdb(query: string, env: Env): Promise<unknown> {
  const url = `https://api.themoviedb.org/3/search/multi?api_key=${env.TMDB_API_KEY}&query=${encodeURIComponent(query)}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`TMDB ${res.status}`)
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> }
  return (data.results ?? []).slice(0, 3).map((r: any) => ({
    title: r.title ?? r.name,
    type: r.media_type,
    year: String(r.release_date ?? r.first_air_date ?? '').slice(0, 4),
    overview: r.overview,
    rating: r.vote_average,
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null
  }))
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { allowed, origin } = resolveAllowedOrigin(request, env)
    const headers = cors(origin)
    const url = new URL(request.url)
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown'

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers })
    }

    if (url.pathname === '/token' && request.method === 'POST') {
      if (!allowed) {
        return json({ error: 'Origin not allowed', kind: 'auth' as ErrorKind }, 403, headers)
      }
      const rl = checkRateLimit(`token:${clientIp}`, 12, 60_000)
      if (!rl.ok) {
        return json(
          { error: SAFE_MESSAGES['rate-limit'], kind: 'rate-limit' as ErrorKind, retryAfter: rl.retryAfter },
          429,
          { ...headers, 'Retry-After': String(rl.retryAfter ?? 60) }
        )
      }
      try {
        const upstream = await mintEphemeralToken(env)
        if (!upstream.ok) {
          const err = await classifyUpstream(upstream)
          return json(
            { error: err.message, kind: err.kind, retryAfter: err.retryAfter },
            err.status === 429 ? 429 : 502,
            headers
          )
        }
        return json(await upstream.json(), 200, headers)
      } catch {
        return json(
          { error: SAFE_MESSAGES.upstream, kind: 'upstream' as ErrorKind },
          502,
          headers
        )
      }
    }

    if (url.pathname === '/tmdb/search' && request.method === 'GET') {
      const rl = checkRateLimit(`tmdb:${clientIp}`, 30, 60_000)
      if (!rl.ok) {
        return json(
          { error: 'Too many requests' },
          429,
          { ...headers, 'Retry-After': String(rl.retryAfter ?? 60) }
        )
      }
      const q = url.searchParams.get('q')?.trim()
      if (!q || q.length > 120) return json({ error: 'invalid q' }, 400, headers)
      try {
        return json(await searchTmdb(q, env), 200, {
          ...headers,
          'Cache-Control': 'public, max-age=3600'
        })
      } catch {
        return json({ error: 'TMDB lookup failed' }, 502, headers)
      }
    }

    return new Response('Not found', { status: 404, headers })
  }
}
