import { z } from 'astro/zod'
import type { Media } from './sortMedia.ts'

const BookSchema = z.object({
  title: z.string(),
  author_name: z.array(z.string()).optional(),
  first_publish_year: z.number().optional(),
  cover_i: z.number().optional()
})

const USER_AGENT = 'yose-portfolio/1.0 (https://yose.is-a.dev)'

export async function getMovieDetails(title: string) {
  const apiKey = import.meta.env.TMDB_API_KEY
  if (!apiKey) return null

  try {
    const searchResponse = await fetch(
      `https://api.themoviedb.org/3/search/movie?api_key=${apiKey}&query=${encodeURIComponent(title)}`
    )
    if (!searchResponse.ok) return null
    const searchData = await searchResponse.json()
    const movie = searchData?.results?.[0]
    if (movie?.poster_path) {
      return {
        cover: `https://image.tmdb.org/t/p/w500${movie.poster_path}`,
        rating: movie.vote_average
      }
    }
  } catch (error) {
    console.error(`Error fetching movie details for "${title}":`, error)
  }
  return null
}

export async function getBookDetails(title: string, author?: string) {
  try {
    let query = `q=${encodeURIComponent(title)}`
    if (author) {
      query += `&author=${encodeURIComponent(author)}`
    }
    const response = await fetch(`https://openlibrary.org/search.json?${query}&limit=3`, {
      headers: { 'User-Agent': USER_AGENT }
    })
    if (!response.ok) return null
    const data = await response.json()
    if (Array.isArray(data?.docs) && data.docs.length > 0) {
      const parsed = BookSchema.safeParse(data.docs[0])
      if (parsed.success && parsed.data.cover_i) {
        return {
          cover: `https://covers.openlibrary.org/b/id/${parsed.data.cover_i}-L.jpg`
        }
      }
    }
  } catch (error) {
    console.error(`Error fetching book details for "${title}":`, error)
  }
  return null
}

/**
 * Resolves cached metadata immediately without external API calls when cover art
 * is already populated in public/media.json, falling back safely if an uncached item is added.
 */
export async function resolveMediaItem(item: Media): Promise<Media> {
  if (item.cover && item.cover.trim().length > 0) {
    return item
  }
  if (item.type === 'movie') {
    const details = await getMovieDetails(item.title)
    return details ? { ...item, ...details } : item
  }
  if (item.type === 'book') {
    const details = await getBookDetails(item.title, item.creator || item.author)
    return details ? { ...item, ...details } : item
  }
  return item
}
