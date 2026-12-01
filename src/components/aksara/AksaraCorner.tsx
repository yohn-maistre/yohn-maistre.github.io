import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'

import type { AgentError, AgentState } from '@/lib/voice/gemini-live-client'
import { useVoiceStore } from '@/lib/voice/use-voice-store'
import { voiceStore } from '@/lib/voice/voice-store'

import AksaraHint, { type Corner } from './AksaraHint'

interface AksaraCornerProps {
  lang?: 'en' | 'id'
}

const CORNER_STORAGE_KEY = 'aksara_corner_pos_v1'
const DRAG_THRESHOLD_PX = 6
const ORB_SIZE = 56
const VIEWPORT_MARGIN = 14

function loadCorner(): Corner {
  if (typeof localStorage === 'undefined') return 'br'
  const v = localStorage.getItem(CORNER_STORAGE_KEY)
  return v === 'tl' || v === 'tr' || v === 'bl' || v === 'br' ? v : 'br'
}

function cornerAnchorStyle(c: Corner): CSSProperties {
  const SAFE_R = 'max(env(safe-area-inset-right, 0px), 1.25rem)'
  const SAFE_B = 'max(env(safe-area-inset-bottom, 0px), 1.25rem)'
  const SAFE_L = 'max(env(safe-area-inset-left, 0px), 1.25rem)'
  const SAFE_T = 'max(env(safe-area-inset-top, 0px), 1.25rem)'
  const base: CSSProperties = {
    position: 'fixed',
    zIndex: 50,
    width: ORB_SIZE,
    height: ORB_SIZE,
    pointerEvents: 'none'
  }
  switch (c) {
    case 'tl':
      return { ...base, top: SAFE_T, left: SAFE_L }
    case 'tr':
      return { ...base, top: SAFE_T, right: SAFE_R }
    case 'bl':
      return { ...base, bottom: SAFE_B, left: SAFE_L }
    case 'br':
      return { ...base, bottom: SAFE_B, right: SAFE_R }
  }
}

function nearestCorner(x: number, y: number): Corner {
  const isLeft = x < window.innerWidth / 2
  const isTop = y < window.innerHeight / 2
  return `${isTop ? 't' : 'b'}${isLeft ? 'l' : 'r'}` as Corner
}

function formatCountdown(seconds: number, lang: 'en' | 'id'): string {
  if (seconds <= 0) return lang === 'id' ? 'siap sebentar lagi…' : 'almost ready…'
  if (seconds < 60) return lang === 'id' ? `siap ${seconds}d` : `back in ${seconds}s`
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return lang === 'id' ? `siap ${m}m ${s}d` : `back in ${m}m ${s}s`
  }
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return lang === 'id' ? `kuota harian (${h}j ${m}m)` : `daily cap (${h}h ${m}m)`
}

function errorLabel(err: AgentError, lang: 'en' | 'id'): string {
  switch (err.kind) {
    case 'mic-denied':
      return lang === 'id' ? 'Butuh izin mikrofon' : 'Mic permission needed'
    case 'rate-limit':
    case 'quota':
      return lang === 'id' ? 'Sedang padat, coba sebentar lagi' : 'Busy right now — try shortly'
    case 'auth':
      return lang === 'id' ? 'Gagal autentikasi suara' : 'Voice auth failed'
    case 'network':
      return lang === 'id' ? 'Koneksi terputus' : 'Connection dropped'
    default:
      return lang === 'id' ? 'Gagal tersambung, klik lagi' : 'Could not connect — tap to retry'
  }
}

function stateLabel(state: AgentState, canResume: boolean, lang: 'en' | 'id'): string {
  switch (state) {
    case 'idle':
      if (canResume) return lang === 'id' ? 'Lanjutkan dengan Aksara' : 'Resume Aksara'
      return lang === 'id' ? 'Ngobrol dengan Aksara' : 'Talk to Aksara'
    case 'connecting':
      return lang === 'id' ? 'Menyambung…' : 'Connecting…'
    case 'listening':
      return lang === 'id' ? 'Mendengarkan' : 'Listening'
    case 'thinking':
      return lang === 'id' ? 'Berpikir…' : 'Thinking…'
    case 'speaking':
      return lang === 'id' ? 'Berbicara' : 'Speaking'
    case 'sleeping':
      return lang === 'id' ? 'Istirahat sebentar' : 'Resting'
    case 'error':
      return lang === 'id' ? 'Coba sambung lagi' : 'Tap to retry'
  }
}

interface OrbTheme {
  core: string
  aurora: string
  glow: string
  ring: string
  dot: string
  spinDuration: string
}

// Mirrors OrbAnimation.tsx's deep-navy -> bright cyan-teal palette so the
// homepage particle creature and the corner orb belong to one visual family.
const ORB_THEMES: Record<AgentState, OrbTheme> = {
  idle: {
    core: 'radial-gradient(circle at 32% 28%, #5b90c2 0%, #1d436b 52%, #0c213d 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(126, 200, 238, 0.55), rgba(34, 79, 128, 0.1), rgba(168, 214, 232, 0.5), rgba(14, 37, 69, 0.2), rgba(126, 200, 238, 0.55))',
    glow: 'rgba(89, 148, 204, 0.42)',
    ring: 'rgba(130, 192, 235, 0.32)',
    dot: '#7ec8ee',
    spinDuration: '12s'
  },
  connecting: {
    core: 'radial-gradient(circle at 32% 28%, #dfb897 0%, #87593c 55%, #2b1a12 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(242, 208, 175, 0.7), rgba(110, 68, 42, 0.15), rgba(226, 178, 142, 0.6), rgba(45, 28, 18, 0.2), rgba(242, 208, 175, 0.7))',
    glow: 'rgba(218, 168, 128, 0.55)',
    ring: 'rgba(235, 190, 150, 0.45)',
    dot: '#e6b892',
    spinDuration: '4s'
  },
  listening: {
    core: 'radial-gradient(circle at 32% 28%, #77d4ec 0%, #1b6587 52%, #0b2d42 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(120, 224, 245, 0.72), rgba(18, 72, 102, 0.15), rgba(95, 190, 220, 0.68), rgba(10, 44, 66, 0.2), rgba(120, 224, 245, 0.72))',
    glow: 'rgba(95, 195, 232, 0.62)',
    ring: 'rgba(110, 212, 240, 0.48)',
    dot: '#62d0ea',
    spinDuration: '7s'
  },
  thinking: {
    core: 'radial-gradient(circle at 32% 28%, #8bd6f0 0%, #245f8c 52%, #0d2b45 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(145, 225, 250, 0.75), rgba(26, 75, 120, 0.12), rgba(102, 186, 230, 0.7), rgba(12, 42, 68, 0.2), rgba(145, 225, 250, 0.75))',
    glow: 'rgba(112, 198, 240, 0.62)',
    ring: 'rgba(130, 212, 248, 0.48)',
    dot: '#82d2f4',
    spinDuration: '4.5s'
  },
  speaking: {
    core: 'radial-gradient(circle at 32% 28%, #9be9f7 0%, #227b9e 50%, #0b3349 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(164, 242, 255, 0.85), rgba(20, 96, 128, 0.15), rgba(95, 212, 238, 0.8), rgba(12, 52, 74, 0.15), rgba(164, 242, 255, 0.85))',
    glow: 'rgba(104, 218, 245, 0.78)',
    ring: 'rgba(132, 232, 252, 0.6)',
    dot: '#7ee6f8',
    spinDuration: '3.5s'
  },
  sleeping: {
    core: 'radial-gradient(circle at 32% 28%, #477185 0%, #1e3b4a 55%, #11242f 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(96, 148, 174, 0.35), rgba(20, 42, 54, 0.1), rgba(76, 124, 148, 0.3), rgba(15, 32, 42, 0.15), rgba(96, 148, 174, 0.35))',
    glow: 'rgba(72, 124, 152, 0.32)',
    ring: 'rgba(95, 148, 175, 0.22)',
    dot: '#6e9eb5',
    spinDuration: '16s'
  },
  error: {
    core: 'radial-gradient(circle at 32% 28%, #e29696 0%, #8f3d44 55%, #3d181c 100%)',
    aurora:
      'conic-gradient(from 0deg, rgba(242, 168, 168, 0.6), rgba(95, 34, 40, 0.15), rgba(224, 134, 134, 0.55), rgba(55, 20, 24, 0.2), rgba(242, 168, 168, 0.6))',
    glow: 'rgba(218, 114, 120, 0.5)',
    ring: 'rgba(235, 136, 140, 0.42)',
    dot: '#e88b90',
    spinDuration: '9s'
  }
}

function OrbGlyph({ state }: { state: AgentState }) {
  if (state === 'connecting') {
    return (
      <svg width='22' height='22' viewBox='0 0 24 24' fill='none' aria-hidden='true' className='aksara-spin'>
        <circle cx='12' cy='12' r='8' stroke='rgba(255,255,255,0.28)' strokeWidth='2' />
        <path
          d='M12 4a8 8 0 0 1 8 8'
          stroke='rgba(255,255,255,0.95)'
          strokeWidth='2.2'
          strokeLinecap='round'
        />
      </svg>
    )
  }
  if (state === 'speaking') {
    return (
      <span className='aksara-bars' aria-hidden='true'>
        <span className='aksara-bar aksara-bar-1' />
        <span className='aksara-bar aksara-bar-2' />
        <span className='aksara-bar aksara-bar-3' />
      </span>
    )
  }
  if (state === 'listening') {
    return (
      <svg width='22' height='22' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <circle cx='12' cy='12' r='3.5' fill='rgba(255,255,255,0.95)' />
        <circle
          cx='12'
          cy='12'
          r='7.5'
          stroke='rgba(255,255,255,0.65)'
          strokeWidth='1.5'
          className='aksara-listen-ring'
        />
      </svg>
    )
  }
  if (state === 'thinking') {
    return (
      <span className='aksara-dots' aria-hidden='true'>
        <span />
        <span />
        <span />
      </span>
    )
  }
  if (state === 'sleeping') {
    return (
      <svg width='18' height='18' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
          d='M18.5 14.2A7 7 0 0 1 9.8 5.5a7 7 0 1 0 8.7 8.7Z'
          stroke='rgba(255,255,255,0.88)'
          strokeWidth='1.8'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (state === 'error') {
    return (
      <svg width='19' height='19' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
          d='M12 7.5v5.5m0 3.5h.01'
          stroke='rgba(255,255,255,0.95)'
          strokeWidth='2.2'
          strokeLinecap='round'
        />
      </svg>
    )
  }
  // Idle: minimalist 4-point Aksara sparkle
  return (
    <svg width='21' height='21' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <path
        d='M12 3.5c.45 4.2 2.3 6.05 6.5 6.5-4.2.45-6.05 2.3-6.5 6.5-.45-4.2-2.3-6.05-6.5-6.5 4.2-.45 6.05-2.3 6.5-6.5Z'
        fill='rgba(255,255,255,0.92)'
      />
      <circle cx='18.2' cy='17.6' r='1.35' fill='rgba(255,255,255,0.72)' />
    </svg>
  )
}

export default function AksaraCorner({ lang = 'id' }: AksaraCornerProps) {
  const { state, error, track, wakeAt, canResume, toast } = useVoiceStore()
  const [hovered, setHovered] = useState(false)
  const [corner, setCorner] = useState<Corner>(() => loadCorner())
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null)
  const [errorBannerVisible, setErrorBannerVisible] = useState(false)

  const anchorRef = useRef<HTMLDivElement>(null)
  const orbBtnRef = useRef<HTMLButtonElement>(null)
  const dragRef = useRef<{
    startX: number
    startY: number
    originLeft: number
    originTop: number
    isDragging: boolean
  } | null>(null)
  const didDragRef = useRef(false)

  const analyserRef = useRef<AnalyserNode | null>(null)
  const dataRef = useRef<Uint8Array | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  )
  const isHome = pathname === '/' || pathname === '/id/' || pathname === '/id'

  useEffect(() => {
    const onPageLoad = () => {
      const next = window.location.pathname
      setPathname(next)
      voiceStore.updateContext({ pathname: next })
    }
    document.addEventListener('astro:after-swap', onPageLoad)
    return () => document.removeEventListener('astro:after-swap', onPageLoad)
  }, [])

  useEffect(() => {
    voiceStore.updateContext({ lang })
  }, [lang])

  useEffect(() => {
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.setItem(CORNER_STORAGE_KEY, corner)
    } catch {}
  }, [corner])

  // Auto-surface non-sleeping error banner for 6s so mobile users see why it failed.
  useEffect(() => {
    if (!error || state === 'sleeping') {
      setErrorBannerVisible(false)
      return
    }
    setErrorBannerVisible(true)
    const id = window.setTimeout(() => setErrorBannerVisible(false), 6000)
    return () => window.clearTimeout(id)
  }, [error, state])

  // Audio analyser — skip entirely on home where OrbAnimation owns the visuals.
  useEffect(() => {
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
      analyserRef.current = null
      dataRef.current = null
    }
    if (isHome || !track) return
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const an = ctx.createAnalyser()
    an.fftSize = 32
    const src = ctx.createMediaStreamSource(new MediaStream([track]))
    src.connect(an)
    audioCtxRef.current = ctx
    analyserRef.current = an
    dataRef.current = new Uint8Array(an.frequencyBinCount)
    return () => {
      ctx.close().catch(() => {})
    }
  }, [track, isHome])

  // Audio amplitude animation — runs ONLY while speaking on non-home pages,
  // mutating a CSS custom property directly (zero React re-renders per frame).
  useEffect(() => {
    const el = anchorRef.current
    if (isHome || state !== 'speaking' || !analyserRef.current || !dataRef.current) {
      el?.style.setProperty('--orb-amp', '0')
      return
    }
    let raf = 0
    let smooth = 0
    const loop = () => {
      if (analyserRef.current && dataRef.current) {
        analyserRef.current.getByteFrequencyData(
          dataRef.current as unknown as Uint8Array<ArrayBuffer>
        )
        const avg = dataRef.current.reduce((a, b) => a + b, 0) / dataRef.current.length
        const target = Math.min(1, avg / 110)
        smooth = smooth * 0.72 + target * 0.28
        anchorRef.current?.style.setProperty('--orb-amp', smooth.toFixed(3))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      anchorRef.current?.style.setProperty('--orb-amp', '0')
    }
  }, [state, track, isHome])

  const start = useCallback(() => {
    void voiceStore.start({ lang, pathname })
  }, [lang, pathname])

  const pause = useCallback(() => {
    voiceStore.stop()
  }, [])

  const end = useCallback(() => {
    voiceStore.endSession()
  }, [])

  const isSessionLive =
    state === 'connecting' || state === 'listening' || state === 'thinking' || state === 'speaking'

  const activate = useCallback(() => {
    if (state === 'sleeping' || state === 'connecting') return
    if (state === 'idle' || state === 'error') {
      start()
    } else {
      pause()
    }
  }, [state, start, pause])

  /* ---------- clamped drag handling ---------- */
  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      isDragging: false
    }
    didDragRef.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d) return
    const rawDx = e.clientX - d.startX
    const rawDy = e.clientY - d.startY
    if (!d.isDragging && Math.hypot(rawDx, rawDy) > DRAG_THRESHOLD_PX) {
      d.isDragging = true
      didDragRef.current = true
    }
    if (d.isDragging) {
      const minDx = VIEWPORT_MARGIN - d.originLeft
      const maxDx = window.innerWidth - VIEWPORT_MARGIN - ORB_SIZE - d.originLeft
      const minDy = VIEWPORT_MARGIN - d.originTop
      const maxDy = window.innerHeight - VIEWPORT_MARGIN - ORB_SIZE - d.originTop
      setDragOffset({
        x: Math.max(minDx, Math.min(maxDx, rawDx)),
        y: Math.max(minDy, Math.min(maxDy, rawDy))
      })
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {}
    const wasDragging = d.isDragging
    dragRef.current = null
    if (wasDragging) {
      setCorner(nearestCorner(e.clientX, e.clientY))
      setDragOffset(null)
      return
    }
    setDragOffset(null)
  }

  const handlePointerCancel = () => {
    dragRef.current = null
    didDragRef.current = false
    setDragOffset(null)
  }

  const handleClick = () => {
    if (didDragRef.current) {
      didDragRef.current = false
      return
    }
    activate()
  }

  if (isHome) return null

  const theme = ORB_THEMES[state]
  const isDragging = dragOffset !== null
  const isTop = corner === 'tl' || corner === 'tr'
  const isLeft = corner === 'tl' || corner === 'bl'
  const countdownSeconds = wakeAt ? Math.max(0, Math.ceil((wakeAt - Date.now()) / 1000)) : 0

  // Single-slot priority above/below the orb so pills NEVER collide or shift the orb.
  const floatingPill: { text: string; tone: 'default' | 'error' | 'sleep' } | null = isDragging
    ? null
    : toast
      ? { text: toast.text, tone: 'default' }
      : errorBannerVisible && error
        ? { text: errorLabel(error, lang), tone: 'error' }
        : state === 'sleeping'
          ? { text: formatCountdown(countdownSeconds, lang), tone: 'sleep' }
          : hovered && !isSessionLive
            ? { text: stateLabel(state, canResume, lang), tone: 'default' }
            : null

  const showHint = state === 'idle' && !isDragging && !hovered && !floatingPill

  return (
    <div
      ref={anchorRef}
      style={{
        ...cornerAnchorStyle(corner),
        ['--orb-amp' as string]: '0'
      }}
    >
      {/* Floating single-slot bubble (toast / error / sleep countdown / tooltip) — strictly absolute, zero orb shift */}
      {floatingPill && (
        <div
          role={floatingPill.tone === 'error' ? 'alert' : 'status'}
          style={{
            position: 'absolute',
            ...(isTop ? { top: 'calc(100% + 12px)' } : { bottom: 'calc(100% + 12px)' }),
            ...(isLeft ? { left: 0 } : { right: 0 }),
            background:
              floatingPill.tone === 'error'
                ? 'rgba(135, 36, 44, 0.94)'
                : floatingPill.tone === 'sleep'
                  ? 'rgba(18, 38, 52, 0.92)'
                  : 'hsl(var(--popover) / 0.94)',
            color:
              floatingPill.tone === 'default'
                ? 'hsl(var(--popover-foreground))'
                : 'rgba(255,255,255,0.95)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border:
              floatingPill.tone === 'default'
                ? '1px solid hsl(var(--border) / 0.85)'
                : '1px solid rgba(255,255,255,0.16)',
            padding: '0.38rem 0.75rem',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 500,
            lineHeight: 1.3,
            whiteSpace: 'nowrap',
            maxWidth: 'min(260px, calc(100vw - 2.5rem))',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            boxShadow: '0 8px 24px rgba(10, 22, 38, 0.2)',
            pointerEvents: 'none',
            animation: isTop
              ? 'aksaraBubbleDown 220ms cubic-bezier(.22,1,.36,1) both'
              : 'aksaraBubbleUp 220ms cubic-bezier(.22,1,.36,1) both'
          }}
        >
          {floatingPill.text}
        </div>
      )}

      {/* Proactive idle hint — strictly absolute, floats above on bottom corners / below on top corners */}
      <AksaraHint lang={lang} active={showHint} corner={corner} />

      {/* Active session horizontal control dock — expands inward beside the orb */}
      {isSessionLive && !isDragging && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            transform: 'translateY(-50%)',
            ...(isLeft ? { left: 'calc(100% + 10px)' } : { right: 'calc(100% + 10px)' }),
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: '0.45rem',
            background: 'hsl(var(--popover) / 0.92)',
            color: 'hsl(var(--popover-foreground))',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
            border: '1px solid hsl(var(--border) / 0.9)',
            borderRadius: 999,
            padding: '0.32rem 0.42rem 0.32rem 0.72rem',
            boxShadow: '0 8px 26px rgba(10, 22, 38, 0.18)',
            whiteSpace: 'nowrap',
            animation: 'aksaraDockIn 240ms cubic-bezier(.22,1,.36,1) both'
          }}
        >
          <span
            aria-hidden='true'
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: theme.dot,
              boxShadow: `0 0 8px ${theme.dot}`,
              flexShrink: 0
            }}
          />
          <span style={{ fontSize: 12, fontWeight: 500, letterSpacing: '0.01em' }}>
            {stateLabel(state, canResume, lang)}
          </span>
          {state !== 'connecting' && (
            <button
              type='button'
              onClick={pause}
              aria-label={lang === 'id' ? 'Jeda Aksara' : 'Pause Aksara'}
              title={lang === 'id' ? 'Jeda' : 'Pause'}
              className='aksara-dock-btn'
            >
              <svg width='12' height='12' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>
                <rect x='6' y='5' width='4' height='14' rx='1.2' />
                <rect x='14' y='5' width='4' height='14' rx='1.2' />
              </svg>
            </button>
          )}
          <button
            type='button'
            onClick={end}
            aria-label={lang === 'id' ? 'Akhiri sesi Aksara' : 'End Aksara session'}
            title={lang === 'id' ? 'Akhiri sesi' : 'End session'}
            className='aksara-dock-btn aksara-dock-end'
          >
            <svg
              width='12'
              height='12'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='2.4'
              strokeLinecap='round'
              aria-hidden='true'
            >
              <path d='M6 6l12 12M18 6L6 18' />
            </svg>
          </button>
        </div>
      )}

      {/* Living Orb Button — pinned strictly inside 56×56 anchor */}
      <button
        ref={orbBtnRef}
        type='button'
        className='aksara-orb-btn'
        aria-label={`Aksara — ${stateLabel(state, canResume, lang)}`}
        aria-pressed={isSessionLive}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        style={{
          pointerEvents: 'auto',
          position: 'relative',
          width: ORB_SIZE,
          height: ORB_SIZE,
          borderRadius: '50%',
          border: '1px solid rgba(255,255,255,0.24)',
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: isDragging
            ? 'grabbing'
            : state === 'sleeping' || state === 'connecting'
              ? 'default'
              : 'pointer',
          touchAction: 'none',
          background: theme.core,
          boxShadow: isDragging
            ? `0 14px 32px ${theme.glow}, 0 0 0 3px ${theme.ring}, inset 0 1px 2px rgba(255,255,255,0.35)`
            : `0 8px 24px ${theme.glow}, 0 0 0 calc(2px + var(--orb-amp) * 6px) ${theme.ring}, inset 0 1px 2px rgba(255,255,255,0.3)`,
          transform: isDragging
            ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(1.06)`
            : state === 'sleeping'
              ? 'scale(0.92)'
              : 'scale(calc(1 + var(--orb-amp) * 0.1))',
          transition: isDragging
            ? 'box-shadow 180ms ease-out'
            : 'transform 260ms cubic-bezier(.22,1,.36,1), box-shadow 320ms ease-out, background 500ms ease-out',
          overflow: 'hidden',
          willChange: 'transform',
          outline: 'none'
        }}
      >
        {/* Rotating aurora layer */}
        <span
          aria-hidden='true'
          className='aksara-aurora'
          style={{
            position: 'absolute',
            inset: '-30%',
            background: theme.aurora,
            filter: 'blur(7px)',
            animation: `aksaraSpin ${theme.spinDuration} linear infinite`,
            pointerEvents: 'none'
          }}
        />
        {/* Specular glass crescent */}
        <span
          aria-hidden='true'
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            background:
              'radial-gradient(circle at 30% 24%, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.08) 36%, transparent 62%)',
            pointerEvents: 'none'
          }}
        />
        {/* Center state glyph */}
        <span
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            filter: 'drop-shadow(0 1px 4px rgba(0,0,0,0.32))',
            pointerEvents: 'none'
          }}
        >
          <OrbGlyph state={state} />
        </span>
      </button>

      <style>{`
        .aksara-orb-btn:focus-visible {
          outline: 2px solid hsl(var(--primary));
          outline-offset: 3px;
        }
        .aksara-dock-btn {
          width: 24px;
          height: 24px;
          border-radius: 999px;
          border: 1px solid hsl(var(--border));
          background: hsl(var(--secondary) / 0.85);
          color: hsl(var(--foreground));
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 150ms ease, transform 150ms ease, color 150ms ease;
          padding: 0;
        }
        .aksara-dock-btn:hover {
          background: hsl(var(--accent));
          transform: scale(1.06);
        }
        .aksara-dock-end:hover {
          background: rgba(190, 56, 66, 0.16);
          color: #d14752;
        }
        .aksara-bars {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          height: 18px;
        }
        .aksara-bar {
          width: 3px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.95);
          transition: height 75ms linear;
        }
        .aksara-bar-1 { height: calc(6px + var(--orb-amp) * 10px); }
        .aksara-bar-2 { height: calc(10px + var(--orb-amp) * 10px); }
        .aksara-bar-3 { height: calc(6px + var(--orb-amp) * 8px); }
        .aksara-dots {
          display: inline-flex;
          gap: 3.5px;
          align-items: center;
        }
        .aksara-dots span {
          width: 4.5px;
          height: 4.5px;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.92);
          animation: aksaraDotBounce 1.1s ease-in-out infinite;
        }
        .aksara-dots span:nth-child(2) { animation-delay: 0.18s; }
        .aksara-dots span:nth-child(3) { animation-delay: 0.36s; }
        .aksara-spin { animation: aksaraSpin 900ms linear infinite; }
        .aksara-listen-ring {
          transform-origin: center;
          animation: aksaraListenPulse 2s ease-in-out infinite;
        }
        @keyframes aksaraSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes aksaraListenPulse {
          0%, 100% { opacity: 0.4; transform: scale(0.92); }
          50% { opacity: 0.9; transform: scale(1.08); }
        }
        @keyframes aksaraDotBounce {
          0%, 80%, 100% { transform: translateY(0); opacity: 0.55; }
          40% { transform: translateY(-3px); opacity: 1; }
        }
        @keyframes aksaraBubbleUp {
          from { opacity: 0; transform: translateY(6px) scale(0.95); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes aksaraBubbleDown {
          from { opacity: 0; transform: translateY(-6px) scale(0.95); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes aksaraDockIn {
          from { opacity: 0; transform: translateY(-50%) scale(0.94); }
          to { opacity: 1; transform: translateY(-50%) scale(1); }
        }
        @media (prefers-reduced-motion: reduce) {
          .aksara-aurora, .aksara-spin, .aksara-listen-ring, .aksara-dots span {
            animation: none !important;
          }
          .aksara-orb-btn {
            transition: none !important;
          }
        }
      `}</style>
    </div>
  )
}
