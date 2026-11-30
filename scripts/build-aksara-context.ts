/*
 * Builds public/voice/aksara-context.json — the bundle Aksara fetches
 * at session start so she knows Yose's current work, bio, and writing.
 * Runs before `astro build` (see package.json#scripts.build).
 */

import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'

import { TECH_STACK } from '../src/consts/tech-stack'
import { SOCIAL_LINKS, SITE } from '../src/consts'

const ROOT = process.cwd()
const OUT = join(ROOT, 'public/voice/aksara-context.json')
const BIO_PATH = join(ROOT, 'src/data/aksara-bio.md')
const BLOG_DIR = join(ROOT, 'src/content/blog')
const GARDEN_DIR = join(ROOT, 'src/content/mind-garden')

const MAX_POSTS = 20
const MAX_GARDEN = 20
const EXCERPT_WORDS = 120

interface Entry {
  slug: string
  lang: 'en' | 'id'
  title: string
  description?: string
  date?: string
  tags: string[]
  excerpt: string
}

interface Bundle {
  generated_at: string
  site: { url: string; title: string }
  bio_md: string
  tech_stack: typeof TECH_STACK
  socials: Array<{ label: string; href: string }>
  projects: Array<{ name: string; category: string; description: string; url?: string }>
  blog: Entry[]
  mind_garden: Entry[]
}

const PROJECTS: Bundle['projects'] = [
  {
    name: 'ETNOS',
    category: 'Community Knowledge & AT Protocol',
    description:
      'Open-source community platform for Tanah Papua on AT Protocol turning everyday conversation, voice notes, and 3D captures into community-reviewed Kamus (dictionary) and Ensiklopedia.',
    url: 'https://etnos.space'
  },
  {
    name: 'Aksara Core',
    category: 'Agentic AI Workspaces',
    description:
      'Local-first sovereign AI workspace and institutional runtime built with Rust, SQLite, Mastra, React 19, Tauri 2, and LongMemory.',
    url: 'https://github.com/yohn-maistre/aksara-core'
  },
  {
    name: 'Klerk',
    category: 'Agentic AI & Knowledge Systems',
    description:
      'Source-first project operating memory, memory graph, planning workspace, and bilingual Slack/Mattermost translation relay, paired with hybrid-retrieval Google Drive document intelligence.',
    url: 'https://github.com/yohn-maistre/klerk'
  },
  {
    name: 'Detak Detik',
    category: 'Civic Data & Multi-Agent Newsroom',
    description:
      'Daily civic-transparency broadsheet for Indonesia built from public datasets (maps, budgets, procurement, prices, deforestation) with a multi-agent newsroom and citation-gated terminal agent.',
    url: 'https://github.com/yohn-maistre/detak-detik'
  },
  {
    name: 'CareCompass Triage',
    category: 'Machine Learning',
    description:
      'Multi-Task Hierarchical Attention Network trained from scratch in PyTorch for clinical specialty triage (93.3% ± 2.3% 5-fold CV accuracy, MC Dropout uncertainty, ONNX).',
    url: 'https://github.com/yohn-maistre/carecompass-clinical-triage'
  },
  {
    name: 'NonaFiksi',
    category: 'Interactive AI & Web',
    description:
      'AI-interviewed story press that turns personal links and stories into a playable pixel-RPG character card and neighborhood.',
    url: 'https://github.com/yohn-maistre/nonafiksi'
  },
  {
    name: 'Project Cartensz',
    category: 'Threat Intelligence',
    description:
      'Five-stage tactical threat intelligence pipeline pairing local SetFit (NusaBERT) classification with LLM brief synthesis.',
    url: 'https://github.com/yohn-maistre/project-cartensz'
  },
  {
    name: 'ATLAS Multi-Agent Threat Intel',
    category: 'Agentic AI & Intelligence',
    description:
      'Multi-agent threat intelligence orchestrator coordinating seven specialist agents with LangGraph, LiveKit voice, Neo4j, DuckDB, and NeMo Guardrails.',
    url: 'https://github.com/yohn-maistre/atlas-multi-agent-threat-intel'
  },
  {
    name: 'Philo Fight Club AI',
    category: 'Voice AI',
    description:
      'Real-time voice debate platform challenging historical philosopher personas over low-latency audio streams.',
    url: 'https://github.com/yohn-maistre/philo-fight-club-ai'
  },
  {
    name: 'BPS Papua Chat',
    category: 'Generative AI & Data',
    description:
      'Natural language query and visualization interface for official BPS Papua statistical datasets.',
    url: 'https://github.com/yohn-maistre/bps-data-vis-chat'
  },
  {
    name: 'Respiratory Diseases Classifier',
    category: 'Machine Learning & Audio',
    description:
      'Acoustic feature extraction and classification app identifying pulmonary conditions from respiratory audio recordings.',
    url: 'https://github.com/yohn-maistre/respiratory-diseases-classifier'
  },
  {
    name: 'Honai Metro',
    category: 'Fediverse & Web',
    description:
      'Svelte-based decentralized Fediverse client tailored for Papuan community instances.',
    url: 'https://github.com/yohn-maistre/honai-metro'
  },
  {
    name: 'yose.is-a.dev',
    category: 'Personal',
    description:
      'This bilingual portfolio, digital mind garden, media library, and live Gemini 3.8 Live voice companion built with Astro 5, React 19, and UnoCSS.',
    url: 'https://github.com/yohn-maistre/yohn-maistre.github.io'
  }
]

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

function excerptOf(md: string, words = EXCERPT_WORDS): string {
  const plain = stripMarkdown(md)
  const tokens = plain.split(/\s+/)
  if (tokens.length <= words) return plain
  return tokens.slice(0, words).join(' ') + '…'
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

async function loadEntries(baseDir: string, kind: 'blog' | 'garden'): Promise<Entry[]> {
  const files = await walk(baseDir)
  const entries: Entry[] = []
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
    entries.push({
      slug: `${kind}/${slug}`,
      lang,
      title,
      description,
      date,
      tags,
      excerpt: excerptOf(content)
    })
  }
  entries.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  return entries
}

async function main() {
  const bioMd = existsSync(BIO_PATH) ? await readFile(BIO_PATH, 'utf-8') : ''
  const blog = (await loadEntries(BLOG_DIR, 'blog')).slice(0, MAX_POSTS)
  const mind_garden = (await loadEntries(GARDEN_DIR, 'garden')).slice(0, MAX_GARDEN)

  const bundle: Bundle = {
    generated_at: new Date().toISOString(),
    site: { url: SITE.SITEURL, title: SITE.TITLE },
    bio_md: bioMd,
    tech_stack: TECH_STACK,
    socials: [
      ...SOCIAL_LINKS.map(({ label, href }) => ({ label, href })),
      { label: 'LinkedIn', href: 'https://www.linkedin.com/in/yose-marthin-giyay' },
      { label: 'ETNOS', href: 'https://etnos.space' },
      { label: 'Resume', href: 'https://yose.is-a.dev/resume' }
    ],
    projects: PROJECTS,
    blog,
    mind_garden
  }

  await mkdir(join(ROOT, 'public/voice'), { recursive: true })
  await writeFile(OUT, JSON.stringify(bundle, null, 2), 'utf-8')
  const kb = (Buffer.byteLength(JSON.stringify(bundle)) / 1024).toFixed(1)
  console.log(
    `[aksara-context] wrote ${relative(ROOT, OUT)} — ${kb} KB, ${blog.length} blog + ${mind_garden.length} garden + ${PROJECTS.length} projects`
  )
}

main().catch((e) => {
  console.error('[aksara-context] failed:', e)
  process.exit(1)
})
