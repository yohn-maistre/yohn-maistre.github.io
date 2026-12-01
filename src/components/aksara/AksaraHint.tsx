import { useEffect, useState } from 'react'

export type Corner = 'tl' | 'tr' | 'bl' | 'br'

interface AksaraHintProps {
  lang: 'en' | 'id'
  /** Only cycles hints when Aksara is idle and no higher-priority pill is visible. */
  active: boolean
  /** Which corner the orb is anchored to — bubble floats cleanly away from screen edge. */
  corner?: Corner
}

const HINTS: Record<'en' | 'id', string[]> = {
  id: [
    'Tanya Aksara soal Yose',
    'Mau ngobrol sebentar?',
    'Klik untuk suara Aksara',
    'Ada cerita di balik proyek ini'
  ],
  en: [
    'Ask Aksara about Yosé',
    'Tap to talk with Aksara',
    'Curious about a project?',
    'Voice guide · tap to chat'
  ]
}

const INITIAL_DELAY_MS = 7_500
const REPEAT_DELAY_MS = 55_000
const VISIBLE_MS = 8_500

function pickHint(lang: 'en' | 'id', prev: string | null): string {
  const pool = HINTS[lang]
  if (pool.length <= 1) return pool[0]
  for (let i = 0; i < 6; i++) {
    const choice = pool[Math.floor(Math.random() * pool.length)]
    if (choice !== prev) return choice
  }
  return pool[0]
}

/**
 * Proactive speech bubble rendered ABSOLUTELY relative to the fixed 56×56 orb
 * anchor in AksaraCorner so popping in/out NEVER shifts the orb's position.
 */
export default function AksaraHint({ lang, active, corner = 'br' }: AksaraHintProps) {
  const [visible, setVisible] = useState(false)
  const [text, setText] = useState<string>(() => HINTS[lang][0])
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = () => setReducedMotion(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    let cancelled = false
    let prev: string | null = null
    let hideTimer = 0
    let nextTimer = 0

    const show = () => {
      if (cancelled) return
      const next = pickHint(lang, prev)
      prev = next
      setText(next)
      setVisible(true)
      hideTimer = window.setTimeout(() => {
        if (cancelled) return
        setVisible(false)
        nextTimer = window.setTimeout(show, REPEAT_DELAY_MS - VISIBLE_MS)
      }, VISIBLE_MS)
    }

    nextTimer = window.setTimeout(show, INITIAL_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(hideTimer)
      window.clearTimeout(nextTimer)
    }
  }, [active, lang])

  if (!visible) return null

  const isTop = corner === 'tl' || corner === 'tr'
  const isLeft = corner === 'tl' || corner === 'bl'

  return (
    <div
      aria-hidden='true'
      className='aksara-hint-bubble'
      style={{
        position: 'absolute',
        ...(isTop ? { top: 'calc(100% + 12px)' } : { bottom: 'calc(100% + 12px)' }),
        ...(isLeft ? { left: 0 } : { right: 0 }),
        background: 'hsl(var(--popover) / 0.94)',
        color: 'hsl(var(--popover-foreground))',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        border: '1px solid hsl(var(--border) / 0.85)',
        padding: '0.42rem 0.78rem',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 500,
        lineHeight: 1.3,
        letterSpacing: '0.01em',
        whiteSpace: 'nowrap',
        boxShadow: '0 8px 24px rgba(10, 22, 38, 0.16), 0 1px 2px rgba(0, 0, 0, 0.08)',
        pointerEvents: 'none',
        animation: reducedMotion
          ? 'none'
          : isTop
            ? 'aksaraBubbleDown 280ms cubic-bezier(.22,1,.36,1) both'
            : 'aksaraBubbleUp 280ms cubic-bezier(.22,1,.36,1) both',
        transformOrigin: `${isLeft ? 'left' : 'right'} ${isTop ? 'top' : 'bottom'}`
      }}
    >
      <span>{text}</span>
      <span
        style={{
          position: 'absolute',
          ...(isTop ? { top: -5 } : { bottom: -5 }),
          ...(isLeft ? { left: 22 } : { right: 22 }),
          width: 9,
          height: 9,
          background: 'hsl(var(--popover) / 0.94)',
          borderRight: isTop ? 'none' : '1px solid hsl(var(--border) / 0.85)',
          borderBottom: isTop ? 'none' : '1px solid hsl(var(--border) / 0.85)',
          borderLeft: isTop ? '1px solid hsl(var(--border) / 0.85)' : 'none',
          borderTop: isTop ? '1px solid hsl(var(--border) / 0.85)' : 'none',
          transform: 'rotate(45deg)'
        }}
      />
    </div>
  )
}
