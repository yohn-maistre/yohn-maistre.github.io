import { useCallback, useEffect } from 'react'

import type { AgentError, AgentState } from '@/lib/voice/gemini-live-client'
import { useVoiceStore } from '@/lib/voice/use-voice-store'
import { voiceStore } from '@/lib/voice/voice-store'

import OrbAnimation from './OrbAnimation'

type OrbState = React.ComponentProps<typeof OrbAnimation>['state']

const stateToOrb: Record<AgentState, OrbState> = {
  idle: 'disconnected',
  connecting: 'connecting',
  listening: 'listening',
  thinking: 'thinking',
  speaking: 'speaking',
  sleeping: 'sleeping',
  error: 'disconnected'
}

interface VoiceAgentProps {
  lang?: 'en' | 'id'
}

function formatCooldownClock(seconds: number): string {
  if (seconds <= 0) return '0:00'
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return `${h}:${m.toString().padStart(2, '0')}:00`
}

function errorCopy(err: AgentError, lang: 'en' | 'id'): string {
  if (err.kind === 'mic-denied') {
    return lang === 'id' ? 'butuh izin mikrofon ya' : 'mic permission needed'
  }
  if (err.kind === 'rate-limit' || err.kind === 'quota') {
    return err.message
  }
  if (err.kind === 'auth') {
    return lang === 'id' ? 'tidak bisa autentikasi' : 'auth failed'
  }
  if (err.kind === 'network') {
    return lang === 'id' ? 'jaringan bermasalah' : 'network hiccup'
  }
  return lang === 'id' ? 'ada yang salah, coba lagi' : 'something went wrong'
}

function statusPillText(state: AgentState, canResume: boolean, lang: 'en' | 'id'): string {
  switch (state) {
    case 'idle':
      if (canResume) return lang === 'id' ? 'Aksara · klik lanjutkan' : 'Aksara · tap to resume'
      return lang === 'id' ? 'Aksara · klik untuk bicara' : 'Aksara · tap to talk'
    case 'connecting':
      return lang === 'id' ? 'Menyambung…' : 'Connecting…'
    case 'listening':
      return lang === 'id' ? 'Mendengarkan' : 'Listening'
    case 'thinking':
      return lang === 'id' ? 'Berpikir…' : 'Thinking…'
    case 'speaking':
      return lang === 'id' ? 'Berbicara' : 'Speaking'
    default:
      return ''
  }
}

export default function VoiceAgent({ lang = 'id' }: VoiceAgentProps) {
  const { state, error, track, wakeAt, canResume, toast } = useVoiceStore()

  useEffect(() => {
    voiceStore.updateContext({ lang })
  }, [lang])

  const start = useCallback(() => {
    void voiceStore.start({
      lang,
      pathname: typeof window !== 'undefined' ? window.location.pathname : '/'
    })
  }, [lang])

  const stop = useCallback(() => {
    voiceStore.stop()
  }, [])

  const end = useCallback(() => {
    voiceStore.endSession()
  }, [])

  const onOrbClick =
    state === 'sleeping'
      ? undefined
      : state === 'idle' || state === 'error'
        ? start
        : state === 'connecting'
          ? undefined
          : stop

  const isLive = state === 'listening' || state === 'thinking' || state === 'speaking'
  const remainingSeconds = wakeAt ? Math.max(0, Math.ceil((wakeAt - Date.now()) / 1000)) : 0
  const pillLabel = statusPillText(state, canResume, lang)

  return (
    <div className='group relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-3xl bg-secondary/25'>
      <div className='relative flex h-full w-full items-center justify-center'>
        <OrbAnimation state={stateToOrb[state]} audioTrack={track} onConnect={onOrbClick} />
      </div>

      {/* Subtle status / control badge on bottom edge */}
      {state !== 'sleeping' && state !== 'error' && pillLabel && (
        <div
          className='pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md transition-opacity duration-200'
          style={{
            background: 'rgba(11, 30, 48, 0.56)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            opacity: isLive || state === 'connecting' ? 1 : undefined
          }}
        >
          <span
            aria-hidden='true'
            className='size-1.5 rounded-full'
            style={{
              background: isLive
                ? '#7ee6f8'
                : state === 'connecting'
                  ? '#e6b892'
                  : 'rgba(255,255,255,0.7)',
              boxShadow: isLive ? '0 0 8px #7ee6f8' : 'none'
            }}
          />
          <span className='whitespace-nowrap'>{pillLabel}</span>
          {isLive && (
            <button
              type='button'
              onClick={(e) => {
                e.stopPropagation()
                end()
              }}
              aria-label={lang === 'id' ? 'Akhiri sesi' : 'End session'}
              className='pointer-events-auto ml-0.5 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] leading-none text-white/90 transition hover:bg-white/25'
            >
              {lang === 'id' ? 'Tutup' : 'End'}
            </button>
          )}
        </div>
      )}

      {/* Tool action toast */}
      {toast && state !== 'sleeping' && (
        <div
          role='status'
          className='pointer-events-none absolute top-3 left-1/2 max-w-[85%] -translate-x-1/2 truncate rounded-full px-3 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md'
          style={{
            background: 'rgba(11, 30, 48, 0.72)',
            border: '1px solid rgba(255, 255, 255, 0.18)'
          }}
        >
          {toast.text}
        </div>
      )}

      {state === 'sleeping' && (
        <div
          className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-3xl backdrop-blur-[2px]'
          style={{
            background:
              'radial-gradient(circle at center, rgba(60, 130, 185, 0.42) 0%, rgba(40, 90, 140, 0.55) 75%)',
            animation: 'aksaraSleepFade 600ms ease-out'
          }}
        >
          <div
            className='text-white/90 text-[10px] font-medium uppercase tracking-[0.18em] mb-1.5'
            style={{ textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}
          >
            {lang === 'id' ? 'istirahat sebentar' : 'cooling down'}
          </div>
          <div
            className='text-white text-[2rem] font-light tabular-nums tracking-wider leading-none'
            style={{
              textShadow: '0 0 14px rgba(140, 200, 240, 0.65), 0 2px 6px rgba(0,0,0,0.45)'
            }}
          >
            {formatCooldownClock(remainingSeconds)}
          </div>
          <div
            className='text-white/75 text-[10px] mt-2 max-w-[80%] text-center leading-snug'
            style={{ textShadow: '0 1px 3px rgba(0,0,0,0.5)' }}
          >
            {remainingSeconds >= 3600
              ? lang === 'id'
                ? 'kuota harian browser ini habis'
                : "this browser's daily cap is spent"
              : lang === 'id'
                ? 'klik lagi saat siap'
                : 'click again when ready'}
          </div>
          <style>{`
            @keyframes aksaraSleepFade {
              from { opacity: 0; }
              to { opacity: 1; }
            }
          `}</style>
        </div>
      )}

      {error && state !== 'sleeping' && (
        <div
          role='alert'
          className='pointer-events-none absolute bottom-3 left-3 right-3 rounded-full bg-black/75 px-3 py-1.5 text-center text-[11px] font-medium text-white backdrop-blur-md'
        >
          {errorCopy(error, lang)}
        </div>
      )}
    </div>
  )
}
