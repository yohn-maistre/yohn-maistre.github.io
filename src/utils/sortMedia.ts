export type MediaType = 'movie' | 'series' | 'book'

export interface Media {
  type: MediaType | string
  title: string
  creator?: string
  author?: string
  shelf?: string
  genre?: string
  year?: number
  score?: number
  date?: string
  comment?: string
  quote?: string
  cover?: string
  link?: string
  recommend?: boolean
  favorite?: boolean
}

export function getMediaYear(item: Media): number | null {
  if (typeof item.year === 'number' && Number.isFinite(item.year) && item.year >= 1000) {
    return item.year
  }
  if (item.date) {
    const parsed = new Date(item.date).getFullYear()
    if (Number.isFinite(parsed) && parsed >= 1000) return parsed
  }
  return null
}

export function slugifyMedia(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function sortMediaByDate(media: Media[]): Media[] {
  return [...media].sort((a, b) => {
    const ya = a.date ? new Date(a.date).getTime() : (a.year ?? 0) * 31557600000
    const yb = b.date ? new Date(b.date).getTime() : (b.year ?? 0) * 31557600000
    const safeA = Number.isFinite(ya) ? ya : 0
    const safeB = Number.isFinite(yb) ? yb : 0
    if (safeB !== safeA) return safeB - safeA
    return a.title.localeCompare(b.title)
  })
}