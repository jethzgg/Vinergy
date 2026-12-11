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
import { isDefinitiveConfirmationRejection, makeIdempotencyKey } from '../lib/reservationsApi.js'
import { formatCountdown, useDialogFocusTrap } from '../lib/useDialogFocusTrap.js'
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
  online,
  connectionRevision,
  sessionUser,
  sessionBusy,
  reservationApi,
  onSelectDemoUser,
  onRefreshSession,
  onFindNearest,
  onViewOrders,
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
  const [draftAttempt, setDraftAttempt] = useState(() => ({ connectionRevision }))
  const staleDraft = draftAttempt.connectionRevision !== connectionRevision
  const stockCurrent = online && !staleDraft
  const needsReconciliation = pendingConfirm?.needsReconciliation === true
  const confirmationOwner = needsReconciliation ? pendingConfirm.user : null

  const panelRef = useRef(null)
  const closeRef = useRef(null)
  const titleId = useId()
  const descId = useId()

  useEffect(() => {
    if (!draft) return undefined
    setNowMs(Date.now())
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [draft])

  // Create draft (holds NO stock — BR-06 / AE-09). Never calls POST /reservations automatically.
  useEffect(() => {
    if (!request || !navigator.onLine) return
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

  // Focus trap & Escape handling (mount-only effect; Escape locked while submitting).
  useDialogFocusTrap(panelRef, closeRef, onClose, phase !== 'submitting')

  const refreshDraft = useCallback(() => {
    if (!navigator.onLine || needsReconciliation) return
    setDraft(null)
    setPhase('creating')
    setDraftAttempt({ connectionRevision })
  }, [connectionRevision, needsReconciliation])

  const submitConfirmation = useCallback(
    async ({ isRetry = false } = {}) => {
      if (!navigator.onLine || !online || sessionBusy || !draft) return
      if (!isRetry && (!stockCurrent || needsReconciliation)) return
      if (isRetry && (!pendingConfirm || (confirmationOwner && confirmationOwner !== sessionUser))) return
      setPhase('submitting')
      setError(null)
      setRetryAfter(null)

      const submission = isRetry ? pendingConfirm : { payload: buildConfirmPayload(draft), idempotencyKey, user: sessionUser }
      setPendingConfirm(submission)

      try {
        const res = await reservationApi.confirmReservation(
          submission.payload,
          submission.idempotencyKey,
        )
        if (!res.ok) {
          // A proxy or session error during a replay cannot settle an earlier write.
          const unresolved = res.status >= 500 || res.body.error?.code === 'REQUEST_IN_PROGRESS' ||
            (isRetry && !isDefinitiveConfirmationRejection(res))
          setPendingConfirm({ ...submission, needsReconciliation: unresolved })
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
        setPendingConfirm({ ...submission, needsReconciliation: isRetry || err.isNetworkUnknown === true })
        setError({
          code: err.isNetworkUnknown ? 'UNKNOWN_OUTCOME' : 'INTERNAL_ERROR',
          message: err.message,
          details: [],
        })
        setPhase('ready')
      }
    },
    [confirmationOwner, draft, idempotencyKey, needsReconciliation, onOrderCreated, online, pendingConfirm,
      reservationApi, sessionBusy, sessionUser, stockCurrent],
  )

  const handleSessionRestored = useCallback(() => {
    setError(needsReconciliation ? { code: 'UNKNOWN_OUTCOME', message: 'Phiên demo đã được làm mới. Hãy đối soát yêu cầu đã gửi.' } : null)
  }, [needsReconciliation])

  const handleSelectDemoUser = useCallback(
    async (user) => {
      if (confirmationOwner && user !== confirmationOwner) return
      const ok = await onSelectDemoUser(user)
      if (!ok) return
      if (!needsReconciliation && (!draft || user !== sessionUser)) {
        refreshDraft()
      } else {
        handleSessionRestored()
      }
    },
    [confirmationOwner, draft, handleSessionRestored, needsReconciliation, onSelectDemoUser, refreshDraft, sessionUser],
  )

  const handleRefreshSession = useCallback(async () => {
    const ok = await onRefreshSession()
    if (ok && !draft) refreshDraft()
    if (ok && draft) handleSessionRestored()
  }, [draft, handleSessionRestored, onRefreshSession, refreshDraft])

  if (!request) return null

  const submitting = phase === 'submitting'
  const countdown = draft ? formatCountdown(draft.expires_at, nowMs) : null
  const familyMeta = draft ? FAMILIES.find((f) => f.family_code === draft.family_code) : null
  const hasHoldMinutes =
    draft && typeof draft.hold_minutes === 'number' && Number.isFinite(draft.hold_minutes)
  const confirmationNeedsOwner = confirmationOwner && sessionUser !== confirmationOwner
  const confirmError = error && confirmationNeedsOwner
    ? { code: 'SESSION_REQUIRED', message: `Chọn lại phiên demo ${confirmationOwner} để đối soát yêu cầu đã gửi.` }
    : error

  return (
    <div
      className="vg-backdrop fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/50 p-3"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="vg-rise max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-slate-900">
              Xác nhận đặt 1 pin đổi
            </h2>
            <p id={descId} className="mt-0.5 text-xs text-slate-500">
              Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng biểu mẫu đặt pin"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        {!online && (
          <p role="status" className="mt-4 text-sm text-warn-700">Bạn đang ngoại tuyến. Cần kết nối mạng để cập nhật tồn kho và đặt pin.</p>
        )}

        {online && staleDraft && !submitting && !needsReconciliation && (
          <div className="mt-4 space-y-2 text-sm text-warn-700">
            <p>Dữ liệu tồn kho đã cũ sau khi mất kết nối.</p>
            <button type="button" className="rounded border px-3 py-2" onClick={refreshDraft}>Tạo bản nháp mới</button>
          </div>
        )}

        {stockCurrent && phase === 'creating' && (
          <div className="mt-4 space-y-3" role="status" aria-live="polite" aria-busy="true">
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <Loader2 aria-hidden="true" className="size-4 animate-spin text-swap-600" />
              Đang chuẩn bị bản nháp đặt pin (chưa giữ tồn kho)…
            </p>
            <div className="vg-skeleton h-20 rounded-lg" />
            <div className="grid grid-cols-2 gap-2.5">
              <div className="vg-skeleton h-16 rounded-lg" />
              <div className="vg-skeleton h-16 rounded-lg" />
            </div>
          </div>
        )}

        {stockCurrent && phase === 'draftError' && error && (
          <div className="mt-4 space-y-4">
            <ReservationErrorAlert
              error={error}
              onFindNearest={onFindNearest}
              onSelectDemoUser={handleSelectDemoUser}
              onRefreshSession={handleRefreshSession}
              onRetry={refreshDraft}
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Quay lại
              </button>
            </div>
          </div>
        )}

        {draft && (
          <div className="mt-3 space-y-3">
            {/* BR-06 / AE-09 notice */}
            <div className="flex items-start gap-2 rounded-md border border-charge-200 bg-charge-50 px-3 py-2 text-xs text-charge-700">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <p>
                <strong className="font-semibold">Bản nháp chưa giữ tồn kho.</strong> Chưa có đơn
                nào được tạo cho tới khi bạn nhấn <em>“Xác nhận đặt 1 pin”</em>.
              </p>
            </div>

            {/* Station summary (§6.3 nested draft.station) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  <MapPin aria-hidden="true" className="size-3.5" />
                  Trạm đổi pin
                </span>
                <span className="num rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {draft.status}
                </span>
              </div>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                <span className="num">{draft.station.station_id}</span> · {draft.station.name}
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                {draft.station.area_label}
                {draft.station.distance_display ? (
                  <>
                    {' · '}
                    <span className="num font-medium text-slate-800">
                      {draft.station.distance_display}
                    </span>{' '}
                    đường thẳng
                  </>
                ) : null}
              </p>
              {stockCurrent && <p className="mt-1.5 text-xs text-slate-600">
                Tồn kho hiện tại ({draft.family_code}):{' '}
                <span className="num font-semibold text-swap-700">
                  {draft.available_batteries ?? '—'} pin khả dụng
                </span>
              </p>}
            </div>

            {/* Family & fixed quantity=1 (BR-05) */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                  <BatteryCharging aria-hidden="true" className="size-3.5 text-swap-600" />
                  Nhóm pin tương thích
                </span>
                <p className="num mt-1 text-sm font-semibold text-slate-900">{draft.family_code}</p>
                <p className="text-xs text-slate-500">{familyMeta?.label ?? 'Nhóm pin giả lập'}</p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                  <Lock aria-hidden="true" className="size-3.5 text-slate-500" />
                  Số lượng (BR-05)
                </span>
                <p className="num mt-1 text-sm font-semibold text-slate-900">
                  {draft.quantity} pin{' '}
                  <span className="font-sans text-xs font-normal text-slate-500">(cố định)</span>
                </p>
                <p className="text-xs text-slate-500">Chỉ cho phép đặt đúng 1 pin mỗi đơn</p>
              </div>
            </div>

            {/* Expiry & server hold_minutes (§6.3 — NO hard-coded 15-minute fallback) */}
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <Clock aria-hidden="true" className="size-3.5 text-slate-500" />
                  Thời hạn bản nháp
                </span>
                <span
                  className={`num rounded border px-2 py-0.5 text-xs font-semibold ${
                    countdown?.expired
                      ? 'border-stop-200 bg-stop-50 text-stop-700'
                      : 'border-swap-200 bg-swap-50 text-swap-700'
                  }`}
                >
                  {countdown?.expired ? 'Đã quá hạn' : `Còn ${countdown?.text}`}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-slate-600">
                <span>
                  Hết hạn xác nhận:{' '}
                  <span className="num font-medium text-slate-800">
                    {formatUtcTime(draft.expires_at)}
                  </span>
                </span>
                <span>
                  Thời lượng giữ pin:{' '}
                  {hasHoldMinutes ? (
                    <span className="num font-medium text-slate-800">{draft.hold_minutes} phút</span>
                  ) : (
                    <span className="font-medium text-warn-700">Chưa có thông tin từ máy chủ</span>
                  )}
                </span>
              </div>
            </div>

            {/* Metadata & Idempotency-Key */}
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="truncate">
                  Bản nháp: <span className="num font-medium text-slate-800">{draft.draft_id}</span>
                </span>
                {sessionUser && (
                  <span>
                    Phiên: <span className="num font-medium text-slate-800">{sessionUser}</span>
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <KeyRound aria-hidden="true" className="size-3 shrink-0 text-slate-500" />
                <span className="truncate">
                  Idempotency-Key:{' '}
                  <span className="num font-medium text-slate-800">
                    {pendingConfirm?.idempotencyKey ?? idempotencyKey}
                  </span>
                </span>
              </div>
            </div>

            {confirmError && (
              <ReservationErrorAlert
                error={confirmError}
                retryAfter={retryAfter}
                busy={submitting || !online || sessionBusy}
                needsReconciliation={needsReconciliation}
                confirmationOwner={confirmationOwner}
                onRetrySameKey={confirmationNeedsOwner ? undefined : () => submitConfirmation({ isRetry: true })}
                onCreateFreshDraft={stockCurrent ? refreshDraft : undefined}
                onFindNearest={onFindNearest}
                onViewOrders={onViewOrders}
                onSelectDemoUser={handleSelectDemoUser}
                onRefreshSession={handleRefreshSession}
                onRetry={stockCurrent ? () => submitConfirmation({ isRetry: false }) : undefined}
              />
            )}

            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[42px] rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={submitting || sessionBusy || needsReconciliation || !stockCurrent}
                onClick={() => submitConfirmation({ isRetry: false })}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md bg-swap-600 px-4 py-2 text-sm font-semibold text-white hover:bg-swap-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    Đang xác nhận…
                  </>
                ) : (
                  <>
                    <ShieldCheck aria-hidden="true" className="size-4" />
                    Xác nhận đặt 1 pin
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
