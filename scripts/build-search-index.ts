/*
 * Builds public/voice/search-index.json — a BM25 content index for
 * Aksara's `search_content` tool. Runs before `astro build`.
 */

import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const OUT = join(ROOT, 'public/voice/search-index.json')
const BLOG_DIR = join(ROOT, 'src/content/blog')
const GARDEN_DIR = join(ROOT, 'src/content/mind-garden')

const SUMMARY_CHARS = 240
const MAX_BODY_CHARS = 4000

interface Doc {
  id: string
  kind: 'blog' | 'garden' | 'project'
  lang: 'en' | 'id'
  slug: string
  title: string
  description?: string
  date?: string
  tags: string[]
  url: string
  summary: string
  body: string
}

function parseFrontmatter(raw: string): { data: Record<string, unknown>; content: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!m) return { data: {}, content: raw }
  const data: Record<string, unknown> = {}
  let activeArrayKey: string | null = null

  for (const line of m[1].split(/\r?\n/)) {
    const arrayItem = line.match(/^\s+-\s+(.+)$/)
    if (arrayItem && activeArrayKey) {
      const list = (data[activeArrayKey] as string[]) ?? []
      list.push(arrayItem[1].trim().replace(/^['"]|['"]$/g, ''))
      data[activeArrayKey] = list
      continue
    }
    const idx = line.indexOf(':')
    if (idx <= 0) {
      activeArrayKey = null
      continue
    }
    const key = line.slice(0, idx).trim()
    const rawVal = line.slice(idx + 1).trim()
    if (!rawVal) {
      data[key] = []
      activeArrayKey = key
      continue
    }
    activeArrayKey = null
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      data[key] = rawVal
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean)
    } else {
      data[key] = rawVal.replace(/^['"]|['"]$/g, '')
    }
  }
  return { data, content: m[2] }
}

function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/[*_~`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function walk(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return []
  const entries = await readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walk(full)))
    else if (/\.(md|mdx)$/.test(e.name)) out.push(full)
  }
  return out
}

async function loadEntries(baseDir: string, kind: 'blog' | 'garden'): Promise<Doc[]> {
  const files = await walk(baseDir)
  const docs: Doc[] = []
  for (const file of files) {
    const raw = await readFile(file, 'utf-8')
    const { data, content } = parseFrontmatter(raw)
    if (data.draft === true || data.draft === 'true') continue
    const rel = relative(baseDir, file).replace(/\\/g, '/')
    const lang: 'en' | 'id' = rel.startsWith('id/') ? 'id' : 'en'
    const slug = rel
      .replace(/^(en|id)\//, '')
      .replace(/\/index\.(md|mdx)$/, '')
      .replace(/\.(md|mdx)$/, '')
    const title = String(data.title ?? slug)
    const description = data.description ? String(data.description) : undefined
    const date = data.publishDate ? String(data.publishDate) : undefined
    const tags = Array.isArray(data.tags) ? (data.tags as string[]) : []
    const plain = stripMarkdown(content)
    const body = plain.slice(0, MAX_BODY_CHARS)
    const summary = plain.slice(0, SUMMARY_CHARS) + (plain.length > SUMMARY_CHARS ? '…' : '')
    const langPrefix = lang === 'id' ? '/id' : ''
    const folder = kind === 'blog' ? 'blog' : 'mind-garden'
    const url = `${langPrefix}/${folder}/${slug}`
    docs.push({
      id: `${kind}:${lang}:${slug}`,
      kind,
      lang,
      slug,
      title,
      description,
      date,
      tags,
      url,
      summary,
      body
    })
  }
  return docs
}

const PROJECT_DOCS: Doc[] = [
  {
    id: 'project:en:etnos',
    kind: 'project',
    lang: 'en',
    slug: 'etnos',
    title: 'ETNOS — community knowledge platform for Tanah Papua',
    description:
      'Open-source AT Protocol community platform turning conversation, voice notes, and 3D captures into community-reviewed Kamus and Ensiklopedia.',
    tags: ['papua', 'atproto', 'svelte', 'cloudflare', 'languages', 'abstraksi'],
    url: '/projects',
    summary:
      'Open-source community platform at etnos.space built on AT Protocol: posts, voice notes, 3D captures, Kamus, Ensiklopedia, and a human-reviewed AI librarian.',
    body: 'ETNOS etnos.space Tanah Papua AT Protocol Svelte 5 Cloudflare Workers Durable Objects Kamus Ensiklopedia Aksara librarian Abstraksi Indigenous language preservation.'
  },
  {
    id: 'project:en:aksara-core',
    kind: 'project',
    lang: 'en',
    slug: 'aksara-core',
    title: 'Aksara Core — local-first sovereign AI workspace',
    description:
      'Local-first AI workspace and institutional runtime built with Rust, SQLite, Mastra, React 19, and Tauri 2.',
    tags: ['agents', 'rust', 'local-first', 'mastra', 'tauri', 'ai'],
    url: '/projects',
    summary:
      'Local-first sovereign AI workspace combining a Rust/SQLite kernel, Mastra durable agent runtime, LongMemory, and Reading Room workbench.',
    body: 'Aksara Core Rust SQLite Mastra React 19 Tauri 2 LongMemory local-first sovereign AI workspace Abstraksi piloted in Kabupaten Jayapura UMKM office.'
  },
  {
    id: 'project:en:klerk',
    kind: 'project',
    lang: 'en',
    slug: 'klerk',
    title: 'Klerk — project operating memory, relay & document intelligence',
    description:
      'Source-first project operating memory, Slack/Mattermost bilingual relay, and hybrid-retrieval Google Drive document assistant.',
    tags: ['rag', 'langgraph', 'pydanticai', 'lancedb', 'nextjs', 'fastapi'],
    url: '/projects',
    summary:
      'Source-first project operating memory and bilingual translation relay, alongside hybrid BGE-M3 + BM25 + ColBERT Google Drive document intelligence.',
    body: 'Klerk operating memory Flue Next.js FastAPI Slack Mattermost relay document-intelligence-assistant Google Drive LangGraph PydanticAI LanceDB BGE-M3 ColBERT grounded citations.'
  },
  {
    id: 'project:en:detak-detik',
    kind: 'project',
    lang: 'en',
    slug: 'detak-detik',
    title: 'Detak Detik — Indonesian civic transparency broadsheet',
    description:
      'Daily civic-transparency broadsheet built from public datasets with a multi-agent newsroom and interactive maps.',
    tags: ['civic', 'indonesia', 'astro', 'svelte', 'maplibre', 'agents'],
    url: '/projects',
    summary:
      'Daily civic-transparency broadsheet for Indonesia covering budgets, procurement, prices, courts, and deforestation with a PydanticAI multi-agent newsroom.',
    body: 'Detak Detik civic transparency broadsheet Indonesia MapLibre GL Astro Svelte 5 PydanticAI LiteLLM Cloudflare Worker public data.'
  },
  {
    id: 'project:en:carecompass',
    kind: 'project',
    lang: 'en',
    slug: 'carecompass',
    title: 'CareCompass — clinical triage hierarchical attention network',
    description:
      'Multi-Task Hierarchical Attention Network trained from scratch in PyTorch with MC Dropout uncertainty.',
    tags: ['pytorch', 'ml', 'healthcare', 'onnx', 'fastapi'],
    url: '/projects',
    summary:
      'Clinical triage MT-HAN model trained from scratch: 93.3% ± 2.3% 5-fold accuracy, psychosocial need detection, and Bayesian uncertainty via MC Dropout.',
    body: 'CareCompass clinical triage PyTorch Multi-Task Hierarchical Attention Network MT-HAN ONNX FastAPI Streamlit MC Dropout Bayesian uncertainty.'
  },
  {
    id: 'project:en:nonafiksi',
    kind: 'project',
    lang: 'en',
    slug: 'nonafiksi',
    title: 'NonaFiksi — AI-interviewed pixel-RPG story press',
    description:
      'Interactive story press turning personal links and life stories into playable pixel-RPG character cards and streets.',
    tags: ['ai', 'game', 'cloudflare', 'interactive'],
    url: '/projects',
    summary:
      'Interactive story press where Nona Aksara interviews visitors and generates a playable pixel-RPG home and neighborhood.',
    body: 'NonaFiksi pixel RPG story press Cloudflare Workers Durable Objects D1 interactive storytelling.'
  },
  {
    id: 'project:en:cartensz-atlas',
    kind: 'project',
    lang: 'en',
    slug: 'cartensz-atlas',
    title: 'Project Cartensz & ATLAS — multi-agent threat intelligence',
    description:
      'Local SetFit threat triage pipeline and seven-agent LangGraph + Neo4j + LiveKit operations orchestrator.',
    tags: ['langgraph', 'neo4j', 'livekit', 'setfit', 'security'],
    url: '/projects',
    summary:
      'Tactical threat analysis pipelines using SetFit (NusaBERT), DuckDB, LangGraph, Neo4j, LiveKit voice, and NeMo Guardrails.',
    body: 'Project Cartensz ATLAS multi-agent threat intelligence SetFit NusaBERT LangGraph LiveKit Neo4j DuckDB NeMo Guardrails FastAPI.'
  },
  {
    id: 'project:en:portfolio',
    kind: 'project',
    lang: 'en',
    slug: 'portfolio',
    title: 'yose.is-a.dev',
    description: 'This bilingual portfolio, mind garden, media library, and live voice companion.',
    tags: ['astro', 'react', 'voice', 'gemini-live', 'personal'],
    url: '/',
    summary:
      'Personal portfolio built with Astro 5, React 19, UnoCSS, Three.js, and Aksara on Gemini 3.8 Live.',
    body: 'yose.is-a.dev Astro 5 React 19 UnoCSS Three.js Gemini 3.8 Live voice agent bilingual EN ID media library resume.'
  }
]

async function main() {
  const blog = await loadEntries(BLOG_DIR, 'blog')
  const garden = await loadEntries(GARDEN_DIR, 'garden')
  const docs: Doc[] = [...blog, ...garden, ...PROJECT_DOCS]

  const index = {
    version: 1,
    generated_at: new Date().toISOString(),
    docs
  }
  await mkdir(join(ROOT, 'public/voice'), { recursive: true })
  await writeFile(OUT, JSON.stringify(index), 'utf-8')
  const kb = (Buffer.byteLength(JSON.stringify(index)) / 1024).toFixed(1)
  console.log(
    `[search-index] wrote ${relative(ROOT, OUT)} — ${kb} KB, ${blog.length} blog + ${garden.length} garden + ${PROJECT_DOCS.length} projects`
  )
}

main().catch((e) => {
  console.error('[search-index] failed:', e)
  process.exit(1)
})
