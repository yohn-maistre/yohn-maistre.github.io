import {
  AKSARA_MODEL,
  AKSARA_SYSTEM_PROMPT,
  AKSARA_VOICE
} from './system-prompt'
import {
  buildSessionStartHint,
  formatBundleForPrompt,
  loadAksaraContext
} from './site-context'
import { AKSARA_GEMINI_TOOLS, runTool, type ToolContext } from './tools'
import { searchMoviesTv } from './tmdb-tool'

const TOKEN_ENDPOINT = import.meta.env.PUBLIC_TOKEN_ENDPOINT as string
const LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained'

const INPUT_SAMPLE_RATE = 16000
const OUTPUT_SAMPLE_RATE = 24000
/** Tiny initial jitter lead-in (seconds) so the first syllable never clips on cold playback. */
const INITIAL_PLAYBACK_LEAD_S = 0.08

export type AgentState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'sleeping'
  | 'error'

export type ErrorKind =
  | 'rate-limit'
  | 'quota'
  | 'auth'
  | 'network'
  | 'mic-denied'
  | 'unknown'

export interface AgentError {
  kind: ErrorKind
  message: string
  /** Seconds until retry is sensible. Always set for rate-limit/quota. */
  retryAfter?: number
}

export interface GeminiLiveClientOpts {
  onState: (s: AgentState) => void
  onPlaybackTrack?: (track: MediaStreamTrack | undefined) => void
  onError?: (e: AgentError) => void
  /** Called whenever the server sends a fresh session-resumption handle (valid 2h). */
  onResumeHandle?: (handle: string) => void
  /** Optional handle persisted from a recently dropped/closed session in this visit. */
  initialResumeHandle?: string
  /** UI locale at session start. Defaults to 'id'. */
  lang?: 'en' | 'id'
  /** Initial pathname; tool handlers see live values via updateContext. */
  pathname?: string
  /** Programmatic navigation hook. Defaults to window.__astroNavigate / location.assign. */
  navigate?: (path: string) => void
  /** Optional toast hook surfaced to tools that act on the user's behalf. */
  toast?: (msg: string) => void
}

interface FunctionCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export class GeminiLiveClient {
  private ws?: WebSocket
  private captureCtx?: AudioContext
  private playbackCtx?: AudioContext
  private playbackDest?: MediaStreamAudioDestinationNode
  private worklet?: AudioWorkletNode
  private mic?: MediaStream
  private playbackQueueEnd = 0
  private activeSources = new Set<AudioBufferSourceNode>()
  private state: AgentState = 'idle'
  private ctxLang: 'en' | 'id' = 'id'
  private ctxPathname = '/'
  private paused = false
  /** Session-resumption handle from the server; passed back on reconnect to restore context. */
  private resumeHandle?: string
  private windDownTimer = 0
  private hardCutoffTimer = 0
  /** Soft segment cap at 4 min; reconnects transparently with resumption handle. */
  private static readonly SEGMENT_MS = 240_000
  private static readonly MAX_RECYCLES = 2
  private recycleCount = 0
  private reconnecting = false

  constructor(private opts: GeminiLiveClientOpts) {
    this.ctxLang = opts.lang ?? 'id'
    this.ctxPathname =
      opts.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/')
    this.resumeHandle = opts.initialResumeHandle
  }

  updateContext(next: { lang?: 'en' | 'id'; pathname?: string }): void {
    let changed = false
    if (next.lang && next.lang !== this.ctxLang) {
      this.ctxLang = next.lang
      changed = true
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text: `[locale changed to ${next.lang}]` }] }],
              turnComplete: false
            }
          })
        )
      }
    }
    if (next.pathname && next.pathname !== this.ctxPathname) {
      this.ctxPathname = next.pathname
      changed = true
    }
    if (changed) console.log('[gemini-live] context', this.ctxLang, this.ctxPathname)
  }

  injectSystemTurn(text: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: true
        }
      })
    )
  }

  async connect(): Promise<void> {
    this.setState('connecting')
    this.paused = false
    // Pre-warm playback AudioContext synchronously inside the user click gesture
    // so iOS Safari / Chromium autoplay policies never mute or clip the opening words.
    this.ensurePlaybackContext()
    try {
      const [token, bundle] = await Promise.all([
        this.fetchToken(),
        loadAksaraContext().catch((e) => {
          console.warn('[gemini-live] context bundle failed', e)
          return null
        })
      ])
      const contextSuffix = bundle ? '\n\n' + formatBundleForPrompt(bundle) : ''
      const resumingPriorSession = Boolean(this.resumeHandle)
      try {
        await this.openSocket(token, contextSuffix)
      } catch (openErr) {
        // If a stale resumption handle was rejected before setup, retry cleanly once without it.
        if (resumingPriorSession) {
          console.warn('[gemini-live] stale resume handle rejected — starting fresh session')
          this.resumeHandle = undefined
          const freshToken = await this.fetchToken()
          await this.openSocket(freshToken, contextSuffix)
        } else {
          throw openErr
        }
      }
      await this.startCapture()
      if (this.resumeHandle && resumingPriorSession) {
        this.injectSystemTurn(
          '[user resumed after a brief pause — welcome them back in one short natural phrase in the language they were using, then wait silently.]'
        )
      } else {
        this.sendGreetingPrimer()
      }
      this.armSessionCaps()
      this.setState('listening')
    } catch (e) {
      const err = this.classifyError(e)
      this.opts.onError?.(err)
      this.setState(err.kind === 'rate-limit' || err.kind === 'quota' ? 'sleeping' : 'error')
      this.disconnect({ keepState: true })
      throw e
    }
  }

  private ensurePlaybackContext(): void {
    if (typeof window === 'undefined') return
    if (!this.playbackCtx) {
      const Ctx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.playbackCtx = new Ctx({ sampleRate: OUTPUT_SAMPLE_RATE })
      this.playbackDest = this.playbackCtx.createMediaStreamDestination()
      this.opts.onPlaybackTrack?.(this.playbackDest.stream.getAudioTracks()[0])
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => {})
    }
  }

  private classifyError(raw: unknown): AgentError {
    if (raw instanceof Error) {
      const m = raw.message
      try {
        const inner = m.match(/\{.*\}/s)?.[0]
        if (inner) {
          const parsed = JSON.parse(inner) as {
            kind?: ErrorKind
            retryAfter?: number
            error?: string
          }
          if (parsed.kind) {
            return { kind: parsed.kind, message: parsed.error ?? m, retryAfter: parsed.retryAfter }
          }
        }
      } catch {}
      if (/permission|NotAllowedError|denied/i.test(m)) {
        return { kind: 'mic-denied', message: m }
      }
      if (/429/.test(m)) return { kind: 'rate-limit', message: m, retryAfter: 60 }
      if (/401|403/.test(m)) return { kind: 'auth', message: m }
      if (/WebSocket|fetch|Network/i.test(m)) return { kind: 'network', message: m }
      return { kind: 'unknown', message: m }
    }
    return { kind: 'unknown', message: String(raw) }
  }

  disconnect(opts: { keepState?: boolean } = {}): void {
    this.clearSessionCaps()
    this.paused = false
    const old = this.ws
    this.ws = undefined
    if (old) {
      old.onopen = null
      old.onmessage = null
      old.onerror = null
      old.onclose = null
      if (old.readyState !== WebSocket.CLOSED) old.close()
    }
    this.stopAllPlayback()
    this.worklet?.disconnect()
    this.worklet = undefined
    this.mic?.getTracks().forEach((t) => t.stop())
    this.mic = undefined
    this.captureCtx?.close().catch(() => {})
    this.captureCtx = undefined
    this.playbackCtx?.close().catch(() => {})
    this.playbackCtx = undefined
    this.playbackDest = undefined
    this.opts.onPlaybackTrack?.(undefined)
    if (!opts.keepState) this.setState('idle')
  }

  /**
   * Pause cleanly without burning upstream audio frames: gates the worklet,
   * notifies Gemini 3.8 Live's VAD via `audioStreamEnd: true`, mutes the mic
   * tracks, and halts active playback while keeping the socket warm for quick resume.
   */
  pause(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.paused = true
    this.mic?.getTracks().forEach((t) => (t.enabled = false))
    try {
      this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
    } catch {}
    this.stopAllPlayback()
    this.clearSessionCaps()
    this.setState('idle')
  }

  /**
   * Resume a paused session over the warm WS if still open; returns false if
   * the socket died so the caller falls through to connect() (with resumeHandle).
   */
  resume(): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    this.ensurePlaybackContext()
    this.paused = false
    this.mic?.getTracks().forEach((t) => (t.enabled = true))
    this.armSessionCaps()
    this.injectSystemTurn(
      '[user resumed after a brief pause within the same visit — welcome them back in one short natural phrase in the language they were using, then wait silently. Do NOT redo the greeting.]'
    )
    this.setState('listening')
    return true
  }

  get isResumable(): boolean {
    return this.ws !== undefined && this.ws.readyState === WebSocket.OPEN
  }

  private armSessionCaps(): void {
    this.clearSessionCaps()
    this.hardCutoffTimer = window.setTimeout(
      () => this.recycleOrEnd(),
      GeminiLiveClient.SEGMENT_MS
    )
  }

  private recycleOrEnd(): void {
    this.clearSessionCaps()
    if (this.resumeHandle && this.recycleCount < GeminiLiveClient.MAX_RECYCLES) {
      this.recycleCount++
      console.log('[gemini-live] recycling segment', this.recycleCount, 'of', GeminiLiveClient.MAX_RECYCLES)
      void this.reconnectWithHandle()
      return
    }
    console.log('[gemini-live] per-visit ceiling reached — winding down')
    this.injectSystemTurn(
      '[wind down — the live session has reached its per-visit limit and will close in a few seconds. ' +
        'In the language the visitor has been using, warmly let them know they can tap back in anytime. One short warm goodbye.]'
    )
    this.windDownTimer = window.setTimeout(() => this.disconnect(), 8000)
  }

  private async reconnectWithHandle(): Promise<void> {
    if (this.reconnecting) return
    this.reconnecting = true
    try {
      const old = this.ws
      this.ws = undefined
      if (old) {
        old.onopen = null
        old.onmessage = null
        old.onerror = null
        old.onclose = null
        if (old.readyState !== WebSocket.CLOSED) old.close()
      }
      const [token, bundle] = await Promise.all([
        this.fetchToken(),
        loadAksaraContext().catch(() => null)
      ])
      const contextSuffix = bundle ? '\n\n' + formatBundleForPrompt(bundle) : ''
      await this.openSocket(token, contextSuffix)
      this.armSessionCaps()
      this.setState('listening')
    } catch (e) {
      console.error('[gemini-live] reconnect-with-handle failed — closing', e)
      this.disconnect()
    } finally {
      this.reconnecting = false
    }
  }

  private clearSessionCaps(): void {
    if (this.windDownTimer) {
      window.clearTimeout(this.windDownTimer)
      this.windDownTimer = 0
    }
    if (this.hardCutoffTimer) {
      window.clearTimeout(this.hardCutoffTimer)
      this.hardCutoffTimer = 0
    }
  }

  private setState(s: AgentState) {
    if (this.state === s) return
    this.state = s
    this.opts.onState(s)
  }

  private async fetchToken(): Promise<string> {
    const url = `${TOKEN_ENDPOINT}/token`
    let res: Response
    try {
      res = await fetch(url, { method: 'POST' })
    } catch (e) {
      throw new Error(`Network: ${(e as Error).message}`)
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`Token mint failed ${res.status}: ${body}`)
    }
    const body = (await res.json()) as { name?: string }
    if (!body.name) throw new Error('Token response missing "name" field')
    return body.name
  }

  private openSocket(token: string, contextSuffix = ''): Promise<void> {
    const url = `${LIVE_WS_BASE}?access_token=${encodeURIComponent(token)}`
    const systemText = AKSARA_SYSTEM_PROMPT + contextSuffix
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      ws.binaryType = 'arraybuffer'

      let setupAcked = false

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: AKSARA_MODEL,
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  // Native-audio gemini-3.8-live does not accept speechConfig.languageCode;
                  // language selection is handled smoothly through systemInstruction + audio.
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: AKSARA_VOICE }
                  }
                }
              },
              systemInstruction: { parts: [{ text: systemText }] },
              tools: AKSARA_GEMINI_TOOLS,
              realtimeInputConfig: {
                automaticActivityDetection: {
                  startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
                  endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
                  prefixPaddingMs: 120,
                  silenceDurationMs: 600
                }
              },
              sessionResumption: { handle: this.resumeHandle ?? null },
              contextWindowCompression: {
                triggerTokens: '25000',
                slidingWindow: { targetTokens: '12000' }
              }
            }
          })
        )
      }

      ws.onmessage = async (ev) => {
        if (this.ws !== ws) return
        try {
          const text = await toText(ev.data)
          const msg = JSON.parse(text)
          if (msg.setupComplete && !setupAcked) {
            setupAcked = true
            resolve()
          }
          this.handleServer(msg)
        } catch (e) {
          console.warn('[gemini-live] message parse error', e)
        }
      }

      ws.onerror = (e) => {
        console.error('[gemini-live] WS error', e)
        if (!setupAcked) reject(new Error('WebSocket error before setup'))
      }

      ws.onclose = (ev) => {
        if (this.ws !== ws) return
        const rateLimitCodes = [1008, 1011, 1013]
        if (!setupAcked) {
          if (rateLimitCodes.includes(ev.code)) {
            const synthetic = JSON.stringify({
              kind: 'rate-limit',
              retryAfter: 60,
              error: ev.reason || `WS ${ev.code}`
            })
            reject(new Error(`Token mint failed 429: ${synthetic}`))
          } else {
            reject(new Error(`WebSocket closed: ${ev.code} ${ev.reason}`))
          }
        } else if (
          rateLimitCodes.includes(ev.code) &&
          this.state !== 'idle' &&
          this.state !== 'sleeping'
        ) {
          this.opts.onError?.({
            kind: 'rate-limit',
            message: `WS ${ev.code}: ${ev.reason}`,
            retryAfter: 60
          })
          this.setState('sleeping')
          this.disconnect({ keepState: true })
        } else if (ev.code === 1006 && this.resumeHandle && this.state !== 'idle' && this.state !== 'sleeping') {
          // Unexpected network drop mid-conversation — transparently resume with handle.
          console.warn('[gemini-live] unexpected 1006 drop — attempting resume')
          void this.reconnectWithHandle()
        } else if (this.state === 'idle') {
          this.ws = undefined
        } else if (this.state !== 'sleeping') {
          this.disconnect()
        }
      }
    })
  }

  private sendGreetingPrimer(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    const lang: 'en' | 'id' = this.ctxLang
    const hour = new Date().getHours()
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: buildSessionStartHint({ lang, hour }) }] }],
          turnComplete: true
        }
      })
    )
  }

  private async startCapture(): Promise<void> {
    this.captureCtx = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE })
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume().catch(() => {})
    }
    await this.captureCtx.audioWorklet.addModule('/voice/pcm-worklet.js')

    try {
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        }
      })
    } catch (e) {
      throw new Error(`Mic permission denied: ${(e as Error).message}`)
    }
    const source = this.captureCtx.createMediaStreamSource(this.mic)
    this.worklet = new AudioWorkletNode(this.captureCtx, 'pcm16-downsampler')
    this.worklet.port.onmessage = (ev) => {
      if (this.paused) return
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
      const buf = ev.data as ArrayBuffer
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: { data: arrayBufferToBase64(buf), mimeType: 'audio/pcm;rate=16000' }
          }
        })
      )
    }
    source.connect(this.worklet)
  }

  private handleServer(msg: any) {
    if (msg.serverContent) {
      const sc = msg.serverContent
      if (sc.interrupted) {
        this.stopAllPlayback()
        this.setState('listening')
      }
      const parts: any[] = sc.modelTurn?.parts ?? []
      let gotAudio = false
      for (const part of parts) {
        const inline = part.inlineData
        if (inline?.mimeType?.startsWith('audio/')) {
          gotAudio = true
          this.setState('speaking')
          this.enqueuePlayback(inline.data)
        }
      }
      if (!gotAudio && parts.length === 0 && !sc.interrupted && !sc.turnComplete) {
        this.setState('thinking')
      }
      if (sc.turnComplete) this.setState('listening')
    }
    if (msg.toolCall) {
      this.dispatchToolCalls(msg.toolCall.functionCalls ?? [])
    }
    if (msg.sessionResumptionUpdate) {
      const u = msg.sessionResumptionUpdate
      if (u.resumable && u.newHandle) {
        this.resumeHandle = u.newHandle
        this.opts.onResumeHandle?.(u.newHandle)
      }
    }
    if (msg.goAway) {
      console.warn('[gemini-live] goAway — timeLeft', msg.goAway?.timeLeft)
      this.recycleOrEnd()
    }
  }

  private async dispatchToolCalls(calls: FunctionCall[]) {
    const ctx: ToolContext = {
      lang: this.ctxLang,
      pathname: this.ctxPathname,
      navigate:
        this.opts.navigate ??
        ((path) => {
          if (typeof window === 'undefined') return
          const astroNav = (window as unknown as { __astroNavigate?: (p: string) => void })
            .__astroNavigate
          if (typeof astroNav === 'function') {
            astroNav(path)
          } else {
            window.location.assign(path)
          }
        }),
      toast: this.opts.toast,
      injectSystemTurn: (t) => this.injectSystemTurn(t)
    }
    const responses = await Promise.all(
      calls.map(async (call) => {
        try {
          let output: unknown
          if (call.name === 'search_movies_tv') {
            output = await searchMoviesTv(String(call.args.query ?? ''))
          } else {
            output = await runTool(call.name, call.args, ctx)
          }
          return { id: call.id, name: call.name, response: { output } }
        } catch (e) {
          return {
            id: call.id,
            name: call.name,
            response: { error: (e as Error).message }
          }
        }
      })
    )
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }))
    }
  }

  private enqueuePlayback(b64: string) {
    this.ensurePlaybackContext()
    const ctx = this.playbackCtx!
    const bytes = base64ToUint8Array(b64)
    const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    const float = new Float32Array(int16.length)
    for (let i = 0; i < int16.length; i++) float[i] = int16[i] / 0x8000
    const buf = ctx.createBuffer(1, float.length, OUTPUT_SAMPLE_RATE)
    buf.copyToChannel(float, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)
    if (this.playbackDest) src.connect(this.playbackDest)

    // When starting a fresh utterance (queue idle), add a tiny lead-in buffer
    // so the browser audio graph never clips the first 40-60ms.
    const baseStart =
      this.playbackQueueEnd <= ctx.currentTime
        ? ctx.currentTime + INITIAL_PLAYBACK_LEAD_S
        : this.playbackQueueEnd
    src.start(baseStart)
    this.playbackQueueEnd = baseStart + buf.duration
    this.activeSources.add(src)
    src.onended = () => this.activeSources.delete(src)
  }

  private stopAllPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop()
      } catch {}
    }
    this.activeSources.clear()
    this.playbackQueueEnd = 0
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const chunkSize = 0x8000
  let bin = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return globalThis.btoa(bin)
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = globalThis.atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return arr
}

async function toText(data: unknown): Promise<string> {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
  if (data instanceof Blob) return data.text()
  return String(data)
}
