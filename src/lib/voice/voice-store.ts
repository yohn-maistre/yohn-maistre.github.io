/*
 * voice-store.ts — module-level singleton that owns the GeminiLiveClient,
 * the WebSocket, and the agent state machine. Both the bento-tile
 * <VoiceAgent> on home and the corner <AksaraCorner> everywhere else
 * subscribe to this store via `useVoiceStore()`.
 */

import {
  GeminiLiveClient,
  type AgentError,
  type AgentState
} from './gemini-live-client'
import {
  playConnectChime,
  playDisconnectChime,
  playErrorChime
} from './chimes'
import { checkQuota, quotaCopy, recordSessionStart } from './quota'

type Listener = () => void

export interface VoiceToast {
  id: number
  text: string
}

interface Snapshot {
  state: AgentState
  error: AgentError | null
  track: MediaStreamTrack | undefined
  wakeAt: number | null
  isActive: boolean
  canResume: boolean
  toast: VoiceToast | null
}

let _client: GeminiLiveClient | null = null
let _state: AgentState = 'idle'
let _prevState: AgentState = 'idle'
let _error: AgentError | null = null
let _track: MediaStreamTrack | undefined
let _wakeAt: number | null = null
let _toast: VoiceToast | null = null
let _toastSeq = 0
let _toastTimer = 0

// Persist latest Gemini Live resumption handle across unexpected socket drops (valid 2h).
const RESUME_TTL_MS = 110 * 60_000
let _resumeHandle: string | undefined
let _resumeHandleAt = 0

function validResumeHandle(): string | undefined {
  if (!_resumeHandle) return undefined
  if (Date.now() - _resumeHandleAt > RESUME_TTL_MS) {
    _resumeHandle = undefined
    _resumeHandleAt = 0
    return undefined
  }
  return _resumeHandle
}

/**
 * Cached snapshot — referential stability is required by useSyncExternalStore.
 */
let _snapshot: Snapshot = {
  state: _state,
  error: _error,
  track: _track,
  wakeAt: _wakeAt,
  isActive: false,
  canResume: false,
  toast: null
}

const ERROR_BURST_WINDOW_MS = 60_000
let _recentErrors: Array<{ kind: string; at: number }> = []
const _listeners = new Set<Listener>()

function rebuildSnapshot(): void {
  const resumable = Boolean(_client?.isResumable || validResumeHandle())
  _snapshot = {
    state: _state,
    error: _error,
    track: _track,
    wakeAt: _wakeAt,
    isActive: _client !== null,
    canResume: _state === 'idle' && resumable,
    toast: _toast
  }
}

function emit(): void {
  rebuildSnapshot()
  for (const fn of _listeners) fn()
}

function showToast(text: string, durationMs = 4200): void {
  if (_toastTimer) window.clearTimeout(_toastTimer)
  _toast = { id: ++_toastSeq, text }
  emit()
  if (typeof window !== 'undefined') {
    _toastTimer = window.setTimeout(() => {
      _toast = null
      _toastTimer = 0
      emit()
    }, durationMs)
  }
}

let _wakeInterval = 0
function stopWakeWatcher(): void {
  if (_wakeInterval) {
    window.clearInterval(_wakeInterval)
    _wakeInterval = 0
  }
}

function ensureWakeWatcher(): void {
  if (_wakeInterval || typeof window === 'undefined') return
  _wakeInterval = window.setInterval(() => {
    if (_state !== 'sleeping' || !_wakeAt) {
      stopWakeWatcher()
      return
    }
    if (Date.now() >= _wakeAt) {
      _wakeAt = null
      _error = null
      stopWakeWatcher()
      setState('idle')
      return
    }
    emit()
  }, 1000)
}

function setState(s: AgentState): void {
  if (s === _state) return
  _prevState = _state
  _state = s

  if (_prevState === 'idle' && s === 'listening') playConnectChime()
  if (
    (_prevState === 'listening' || _prevState === 'speaking' || _prevState === 'thinking') &&
    s === 'idle'
  ) {
    playDisconnectChime()
  }
  if (s === 'sleeping' || s === 'error') playErrorChime()
  if (s !== 'sleeping') stopWakeWatcher()

  if (s === 'idle' && _client && !_client.isResumable) {
    _client = null
    _track = undefined
  }
  emit()
}

export const voiceStore = {
  getSnapshot: () => _snapshot,

  subscribe(fn: Listener): () => void {
    _listeners.add(fn)
    return () => {
      _listeners.delete(fn)
    }
  },

  dismissToast(): void {
    if (_toastTimer) {
      window.clearTimeout(_toastTimer)
      _toastTimer = 0
    }
    if (_toast) {
      _toast = null
      emit()
    }
  },

  async start(opts: { lang: 'en' | 'id'; pathname: string }): Promise<void> {
    if (_client && _client.isResumable && _state === 'idle') {
      _client.resume()
      return
    }
    if (_client && !_client.isResumable) {
      _client.disconnect()
      _client = null
      _track = undefined
    }
    if (_client) return
    if (_state === 'sleeping') return
    if (!import.meta.env.PUBLIC_TOKEN_ENDPOINT) {
      _error = { kind: 'auth', message: 'Token endpoint not configured.' }
      setState('error')
      return
    }

    const q = checkQuota()
    if (!q.ok) {
      _error = {
        kind: 'rate-limit',
        message: quotaCopy(q, opts.lang),
        retryAfter: q.retryAfter
      }
      _wakeAt = Date.now() + (q.retryAfter ?? 60) * 1000
      ensureWakeWatcher()
      setState('sleeping')
      return
    }
    recordSessionStart()
    _error = null

    const client = new GeminiLiveClient({
      onState: setState,
      onPlaybackTrack: (t) => {
        _track = t
        emit()
      },
      onResumeHandle: (h) => {
        _resumeHandle = h
        _resumeHandleAt = Date.now()
      },
      initialResumeHandle: validResumeHandle(),
      toast: (msg) => showToast(msg),
      onError: (e) => {
        console.error('[voice-store]', e.kind, e.message, 'retryAfter=', e.retryAfter)
        _error = e
        const cutoff = Date.now() - ERROR_BURST_WINDOW_MS
        _recentErrors = _recentErrors.filter((r) => r.at >= cutoff)
        _recentErrors.push({ kind: e.kind, at: Date.now() })
        const sameKindBurst = _recentErrors.filter((r) => r.kind === e.kind).length
        const baseDelay = (e.retryAfter ?? 60) * 1000
        const burstMultiplier = Math.min(2 ** Math.max(0, sameKindBurst - 1), 32)
        const sleepFor = Math.min(baseDelay * burstMultiplier, 10 * 60_000)
        if (e.kind === 'rate-limit' || e.kind === 'quota') {
          _wakeAt = Date.now() + sleepFor
          ensureWakeWatcher()
        }
        emit()
      },
      lang: opts.lang,
      pathname: opts.pathname
    })
    _client = client
    try {
      await client.connect()
    } catch (e) {
      console.warn('[voice-store] connect failed:', e)
      _client = null
      emit()
    }
  },

  /** Pause the session (mic muted + VAD flushed) for fast same-visit resume. */
  stop(): void {
    if (_client?.isResumable) {
      _client.pause()
    } else {
      _client?.disconnect()
      _client = null
      _track = undefined
    }
    emit()
  },

  /** Explicitly end the conversation and clear its resumption handle. */
  endSession(): void {
    _resumeHandle = undefined
    _resumeHandleAt = 0
    _client?.disconnect()
    _client = null
    _track = undefined
    _error = null
    setState('idle')
    emit()
  },

  /** Hard close — used on page unload. */
  destroy(): void {
    stopWakeWatcher()
    _client?.disconnect()
    _client = null
    _track = undefined
    emit()
  },

  updateContext(next: { lang?: 'en' | 'id'; pathname?: string }): void {
    _client?.updateContext(next)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => voiceStore.destroy())
}

export type { Snapshot }
