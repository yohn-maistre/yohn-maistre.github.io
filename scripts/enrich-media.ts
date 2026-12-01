#!/usr/bin/env bun
/**
 * Repeatable media metadata & cover art enricher for public/media.json.
 *
 * Usage:
 *   bun run scripts/enrich-media.ts                      # fill missing covers in public/media.json
 *   bun run scripts/enrich-media.ts path/to/watchlist.md # import/merge markdown list into public/media.json
 *   bun run scripts/enrich-media.ts --force              # re-fetch all covers from Wikipedia / TVMaze / OpenLibrary
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const MEDIA_JSON_PATH = resolve(process.cwd(), 'public/media.json')
const UA = 'yose-portfolio-media-enricher/1.0 (https://yose.is-a.dev)'

export interface MediaRecord {
  type: 'movie' | 'series' | 'book'
  title: string
  creator: string
  author?: string
  shelf: string
  genre: string
  year?: number
  date: string
  score?: number
  comment: string
  quote?: string
  cover: string
  link: string
  recommend?: boolean
  favorite?: boolean
}

interface RawItem {
  type: 'movie' | 'series' | 'book'
  title: string
  cleanTitle: string
  explicitYear?: number
  creator: string
  shelf: string
}

function parseWatchlist(md: string): RawItem[] {
  const items: RawItem[] = []
  let currentType: 'movie' | 'series' | 'book' = 'movie'
  let currentShelf = ''

  for (const rawLine of md.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('## ')) {
      const h2 = line.slice(3).trim()
      if (/^Movies/i.test(h2)) {
        currentType = 'movie'
        currentShelf = 'Other films'
      } else if (/^Series/i.test(h2)) {
        currentType = 'series'
        currentShelf = 'Series, Anime & Shorts'
      } else if (/^Books/i.test(h2)) {
        currentType = 'book'
        currentShelf = 'Books'
      }
      continue
    }
    if (line.startsWith('### ')) {
      currentShelf = line.slice(4).trim()
      continue
    }
    if (line.startsWith('- ')) {
      const entry = line.slice(2).trim()
      const sepIdx = entry.lastIndexOf(' — ')
      let titlePart = entry
      let creator = ''
      if (sepIdx !== -1) {
        titlePart = entry.slice(0, sepIdx).trim()
        creator = entry.slice(sepIdx + 3).trim()
      }
      const yearMatch = titlePart.match(/\((\d{4})\)\s*$/)
      const explicitYear = yearMatch ? Number(yearMatch[1]) : undefined
      const cleanTitle = titlePart.replace(/\s*\(\d{4}\)\s*$/, '').trim()
      items.push({
        type: currentType,
        title: titlePart,
        cleanTitle,
        explicitYear,
        creator,
        shelf: currentShelf
      })
    }
  }
  return items
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function isGoodPosterImage(url: string, width?: number, height?: number): boolean {
  if (!url) return false
  const lower = url.toLowerCase()
  if (lower.endsWith('.svg') || lower.includes('.svg.png')) return false
  if (lower.includes('flag_of_') || lower.includes('commons-logo') || lower.includes('question_book')) {
    return false
  }
  if (width && height && width > height * 1.45) return false
  return true
}

async function fetchJson(url: string, timeoutMs = 10000): Promise<any | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: controller.signal
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

interface WikiResult {
  cover: string
  link: string
  summary: string
  year?: number
}

async function searchWikipedia(queries: string[], expectedKeywords: string[]): Promise<WikiResult | null> {
  for (const q of queries) {
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}` +
      `&gsrlimit=6&prop=pageimages|info|extracts&inprop=url&pilicense=any&pithumbsize=500` +
      `&exintro=1&explaintext=1&exsentences=2&format=json&origin=*`
    const data = await fetchJson(url)
    const pagesObj = data?.query?.pages
    if (!pagesObj) continue
    const pages: any[] = Object.values(pagesObj).sort((a: any, b: any) => (a.index ?? 99) - (b.index ?? 99))

    let best: { score: number; page: any } | null = null
    for (const p of pages) {
      const thumb = p.thumbnail?.source
      if (!thumb || !isGoodPosterImage(thumb, p.thumbnail?.width, p.thumbnail?.height)) continue
      const titleLower = (p.title ?? '').toLowerCase()
      const extractLower = (p.extract ?? '').toLowerCase()
      let score = 10 - (p.index ?? 5)
      for (const kw of expectedKeywords) {
        if (titleLower.includes(kw)) score += 6
        if (extractLower.includes(kw)) score += 3
      }
      if (thumb.includes('/wikipedia/en/')) score += 4
      if (!best || score > best.score) best = { score, page: p }
    }

    if (best) {
      const p = best.page
      const yearMatch = (p.extract ?? '').match(/\b(1[5-9]\d{2}|20[0-2]\d)\b/)
      return {
        cover: p.thumbnail.source,
        link: p.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
        summary: (p.extract ?? '').trim(),
        year: yearMatch ? Number(yearMatch[1]) : undefined
      }
    }
  }
  return null
}

async function searchTvMaze(title: string): Promise<WikiResult | null> {
  const clean = title.split(':')[0].replace(/"/g, '').trim()
  const data = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(clean)}`)
  if (!Array.isArray(data) || !data.length) return null
  const show = data.find((d: any) => d.show?.image?.original || d.show?.image?.medium)?.show
  if (!show) return null
  const summary = String(show.summary ?? '').replace(/<[^>]+>/g, '').trim()
  const year = show.premiered ? Number(String(show.premiered).slice(0, 4)) : undefined
  return {
    cover: show.image.original || show.image.medium,
    link: show.url || '',
    summary: summary.slice(0, 320),
    year: Number.isFinite(year) ? year : undefined
  }
}

async function searchOpenLibrary(title: string, author: string): Promise<WikiResult | null> {
  const shortTitle = title.split(':')[0].trim()
  const authorLast = author.split(/[,&/]/)[0].trim().split(/\s+/).pop() || ''
  const queries = [
    `title=${encodeURIComponent(title)}${authorLast ? `&author=${encodeURIComponent(authorLast)}` : ''}`,
    `title=${encodeURIComponent(shortTitle)}${authorLast ? `&author=${encodeURIComponent(authorLast)}` : ''}`,
    `q=${encodeURIComponent(`${shortTitle} ${authorLast}`.trim())}`
  ]
  for (const qs of queries) {
    const data = await fetchJson(
      `https://openlibrary.org/search.json?${qs}&limit=6&fields=title,author_name,first_publish_year,cover_i,key`
    )
    const docs: any[] = data?.docs ?? []
    const withCover = docs.find((d) => typeof d.cover_i === 'number' && d.cover_i > 0)
    if (withCover) {
      return {
        cover: `https://covers.openlibrary.org/b/id/${withCover.cover_i}-L.jpg`,
        link: withCover.key ? `https://openlibrary.org${withCover.key}` : '',
        summary: '',
        year: typeof withCover.first_publish_year === 'number' ? withCover.first_publish_year : undefined
      }
    }
  }
  return null
}

async function enrichItem(item: RawItem, existing?: Partial<MediaRecord>, force = false): Promise<MediaRecord> {
  if (!force && existing?.cover) {
    const year = existing.year ?? item.explicitYear
    return {
      type: item.type,
      title: item.title,
      creator: item.creator || existing.creator || '',
      ...(item.type === 'book' ? { author: item.creator || existing.author || '' } : {}),
      shelf: item.shelf || existing.shelf || '',
      genre: item.shelf || existing.genre || '',
      ...(year ? { year } : {}),
      date: existing.date || (year ? `${year}-01-01` : ''),
      ...(existing.score ? { score: existing.score } : {}),
      comment: existing.comment ?? '',
      ...(existing.quote ? { quote: existing.quote } : {}),
      cover: existing.cover,
      link: existing.link ?? '',
      ...(existing.recommend !== undefined ? { recommend: existing.recommend } : {}),
      ...(existing.favorite !== undefined ? { favorite: existing.favorite } : {})
    }
  }

  let res: WikiResult | null = null
  if (item.type === 'series') {
    res =
      (await searchTvMaze(item.cleanTitle)) ??
      (await searchWikipedia(
        [`${item.cleanTitle} ${item.creator} series`, `${item.cleanTitle} anime`, `${item.cleanTitle} film`],
        ['series', 'anime', 'episode', 'television', 'short']
      ))
  } else if (item.type === 'movie') {
    const yr = item.explicitYear ? ` ${item.explicitYear}` : ''
    res = await searchWikipedia(
      [
        `${item.cleanTitle}${yr} film`,
        `${item.cleanTitle} ${item.creator} film`,
        `${item.cleanTitle}`
      ],
      ['film', 'directed', 'cinema', 'movie']
    )
  } else {
    res =
      (await searchOpenLibrary(item.cleanTitle, item.creator)) ??
      (await searchWikipedia(
        [`${item.cleanTitle} ${item.creator} book`, `${item.cleanTitle} novel`, `${item.cleanTitle}`],
        ['book', 'novel', 'author', 'published']
      ))
  }

  const year = item.explicitYear ?? existing?.year ?? res?.year
  return {
    type: item.type,
    title: item.title,
    creator: item.creator || existing?.creator || '',
    ...(item.type === 'book' ? { author: item.creator || existing?.author || '' } : {}),
    shelf: item.shelf,
    genre: item.shelf,
    ...(year ? { year } : {}),
    date: existing?.date || (year ? `${year}-01-01` : ''),
    ...(existing?.score ? { score: existing.score } : {}),
    comment: existing?.comment || res?.summary || '',
    ...(existing?.quote ? { quote: existing.quote } : {}),
    cover: res?.cover || existing?.cover || '',
    link: res?.link || existing?.link || '',
    ...(existing?.recommend !== undefined ? { recommend: existing.recommend } : {}),
    ...(existing?.favorite !== undefined ? { favorite: existing.favorite } : {})
  }
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
      if ((i + 1) % 25 === 0 || i + 1 === items.length) {
        console.log(`[enrich-media] processed ${i + 1}/${items.length}`)
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results
}

async function main() {
  const args = process.argv.slice(2)
  const force = args.includes('--force')
  const mdArg = args.find((a) => !a.startsWith('--'))

  let existingList: MediaRecord[] = []
  try {
    const raw = JSON.parse(await readFile(MEDIA_JSON_PATH, 'utf-8'))
    existingList = raw.media ?? []
  } catch {
    existingList = []
  }

  const existingMap = new Map<string, MediaRecord>()
  for (const item of existingList) {
    existingMap.set(`${item.type}:${norm(item.title)}`, item)
  }

  let targets: RawItem[]
  if (mdArg) {
    const md = await readFile(resolve(process.cwd(), mdArg), 'utf-8')
    targets = parseWatchlist(md)
    console.log(`[enrich-media] parsed ${targets.length} items from ${mdArg}`)
  } else {
    targets = existingList.map((m) => ({
      type: m.type,
      title: m.title,
      cleanTitle: m.title.replace(/\s*\(\d{4}\)\s*$/, '').trim(),
      explicitYear: m.year,
      creator: m.creator || m.author || '',
      shelf: m.shelf || m.genre || ''
    }))
    console.log(`[enrich-media] refreshing ${targets.length} items from public/media.json`)
  }

  const enriched = await runPool(targets, 5, (item) =>
    enrichItem(item, existingMap.get(`${item.type}:${norm(item.title)}`), force)
  )

  const missing = enriched.filter((m) => !m.cover)
  console.log(
    `[enrich-media] done: ${enriched.length - missing.length}/${enriched.length} covers resolved (${missing.length} missing)`
  )
  await writeFile(MEDIA_JSON_PATH, JSON.stringify({ media: enriched }, null, 2) + '\n', 'utf-8')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
