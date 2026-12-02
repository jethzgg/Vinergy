import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  BatteryCharging,
  Clock,
  Info,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  ShieldCheck,
  X,
} from 'lucide-react'
import { FAMILIES } from '../lib/searchOptions.js'
import { makeIdempotencyKey } from '../lib/reservationsApi.js'
import ReservationErrorAlert from './ReservationErrorAlert.jsx'

function formatUtcTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  const ss = String(d.getUTCSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss} UTC`
}

function formatCountdown(expiresAtIso, nowMs) {
  const diffSec = Math.max(0, Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000))
  const m = String(Math.floor(diffSec / 60)).padStart(2, '0')
  const s = String(diffSec % 60).padStart(2, '0')
  return { diffSec, expired: diffSec <= 0, text: `${m}:${s}` }
}

/** Build exact API v2.2 4-field confirmation payload (§6.7, §6.12 #1). */
function buildConfirmPayload(draft) {
  return {
    draft_id: draft.draft_id,
    station_id: draft.station.station_id,
    family_code: draft.family_code,
    quantity: draft.quantity,
  }
}

export default function ReservationFormModal({
  request,
  sessionUser,
  reservationApi,
  onSelectDemoUser,
  onRefreshSession,
  onFindNearest,
  onOrderCreated,
  onClose,
}) {
  const [phase, setPhase] = useState('creating')
  const [draft, setDraft] = useState(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')
  // §6.12 #2: Frozen { payload, idempotencyKey } from first submit, reused verbatim on retry.
  const [pendingConfirm, setPendingConfirm] = useState(null)
  const [error, setError] = useState(null)
  const [retryAfter, setRetryAfter] = useState(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [draftAttempt, setDraftAttempt] = useState(0)

  const panelRef = useRef(null)
  const closeRef = useRef(null)
  const titleId = useId()
  const descId = useId()

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // Create draft (holds NO stock — BR-06 / AE-09). Never calls POST /reservations automatically.
  useEffect(() => {
    if (!request) return
    let alive = true
    const controller = new AbortController()
    setPhase('creating')
    setDraft(null)
    setPendingConfirm(null)
    setError(null)
    setRetryAfter(null)

    const body = request.nearest
      ? { family_code: request.family_code, quantity: 1, nearest: request.nearest }
      : { family_code: request.family_code, quantity: 1, station_id: request.station_id }

    reservationApi
      .createReservationDraft(body, { signal: controller.signal })
      .then((res) => {
        if (!alive) return
        if (!res.ok) {
          setError(res.body.error)
          setPhase('draftError')
          return
        }
        setDraft(res.body.draft)
        setIdempotencyKey(makeIdempotencyKey())
        setPhase('ready')
      })
      .catch((err) => {
        if (!alive || controller.signal.aborted) return
        setError({ code: 'INTERNAL_ERROR', message: err.message, details: [] })
        setPhase('draftError')
      })

    return () => {
      alive = false
      controller.abort()
    }
  }, [request, draftAttempt, reservationApi])

  // Focus trap & Escape handling (disabled while submitting an atomic write).
  useEffect(() => {
    const previous = document.activeElement
    closeRef.current?.focus()
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && phase !== 'submitting') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const focusables = panelRef.current?.querySelectorAll(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )
      if (!focusables?.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [onClose, phase])

  const submitConfirmation = useCallback(
    async ({ isRetry = false } = {}) => {
      if (!draft) return
      setPhase('submitting')
      setError(null)
      setRetryAfter(null)

      const submission =
        isRetry && pendingConfirm
          ? pendingConfirm
          : { payload: buildConfirmPayload(draft), idempotencyKey }

      if (!pendingConfirm || !isRetry) {
        setPendingConfirm(submission)
      }

      try {
        const res = await reservationApi.confirmReservation(
          submission.payload,
          submission.idempotencyKey,
        )
        if (!res.ok) {
          setError(res.body.error)
          setRetryAfter(res.headers?.retryAfter ?? null)
          setPhase('ready')
          return
        }
        onOrderCreated({
          reservation: res.body.reservation,
          idempotentReplayed: Boolean(res.headers?.idempotentReplayed),
          locationHeader: res.headers?.location ?? null,
        })
      } catch (err) {
        setError({
          code: err.isNetworkUnknown ? 'UNKNOWN_OUTCOME' : 'INTERNAL_ERROR',
          message: err.message,
          details: [],
        })
        setPhase('ready')
      }
    },
    [draft, idempotencyKey, onOrderCreated, pendingConfirm, reservationApi],
  )

  const handleSelectDemoUser = useCallback(
    async (user) => {
      const ok = await onSelectDemoUser(user)
      if (ok && !draft) setDraftAttempt((n) => n + 1)
      if (ok && draft) setError(null)
    },
    [draft, onSelectDemoUser],
  )

  const handleRefreshSession = useCallback(async () => {
    const ok = await onRefreshSession()
    if (ok && !draft) setDraftAttempt((n) => n + 1)
    if (ok && draft) setError(null)
  }, [draft, onRefreshSession])

  if (!request) return null

  const submitting = phase === 'submitting'
  const countdown = draft ? formatCountdown(draft.expires_at, nowMs) : null
  const familyMeta = draft ? FAMILIES.find((f) => f.family_code === draft.family_code) : null
  const hasHoldMinutes =