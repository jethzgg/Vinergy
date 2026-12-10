import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BatteryCharging,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { FAMILIES, INELIGIBILITY_TEXT, makeUuid } from '../lib/chatConstants.js'
import { buildDirectionsUrl } from './StationChatCards.jsx'

function formatCountdown(remainingMs) {
  if (remainingMs <= 0) return '00:00'
  const totalSeconds = Math.ceil(remainingMs / 1000)
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatUtcTimestamp(iso) {
  if (!iso) return '--:--:-- UTC'
  return `${iso.slice(11, 19)} UTC`
}

const TERMINAL_DRAFT_ERROR_CODES = new Set([
  'DRAFT_ALREADY_USED',
  'DRAFT_STALE',
  'DRAFT_NOT_FOUND',
  'IDEMPOTENCY_KEY_REUSED',
])

export function buildConfirmPayload(draft) {
  return {
    draft_id: draft.draft_id,
    station_id: draft.station.station_id,
    family_code: draft.family_code,
    quantity: 1,
  }
}

export default function DraftConfirmChatCard({
  draft,
  serverNowMs,
  liveStationStock,
  isSuperseded = false,
  sessionUser,
  onConfirmReservation,
  onPrepareDraftAtStation,
  onPrepareNearestDraft,
  onChangeChoicePrompt,
  onRestoreSession,
  onOpenOrder,
  onOpenOrdersList,
}) {
  const [idempotencyKey] = useState(() => makeUuid())
  const frozenAttemptRef = useRef(null)

  const [phase, setPhase] = useState('ready') // ready | submitting | confirmed | unknown | error
  const [confirmedOrder, setConfirmedOrder] = useState(null)
  const [wasReplayed, setWasReplayed] = useState(false)
  const [errorInfo, setErrorInfo] = useState(null)

  const familyMeta = useMemo(
    () => FAMILIES.find((f) => f.family_code === draft.family_code),
    [draft.family_code],
  )

  const remainingMs = Date.parse(draft.expires_at) - serverNowMs
  const isExpiredByClock = remainingMs <= 0
  const displayedStock =
    typeof liveStationStock === 'number' ? liveStationStock : draft.available_batteries

  async function handleConfirmClick() {
    if (phase === 'submitting') return

    // Freeze exact 4-field v2.2 payload + Idempotency-Key on first attempt (§6.12 #1-#2, BR-08)
    if (!frozenAttemptRef.current) {
      frozenAttemptRef.current = {
        key: idempotencyKey,
        payload: buildConfirmPayload(draft),
      }
    }

    const { key, payload } = frozenAttemptRef.current
    setPhase('submitting')
    setErrorInfo(null)

    try {
      const res = await onConfirmReservation(payload, key)

      if (res.ok) {
        setConfirmedOrder(res.body.reservation)
        setWasReplayed(res.headers?.['Idempotent-Replayed'] === 'true')
        setPhase('confirmed')
        return
      }

      const errCode = res.body?.error?.code ?? 'INTERNAL_ERROR'
      const errReason = res.body?.error?.details?.[0]?.reason ?? null
      const retryAfter = res.headers?.['Retry-After'] ?? null

      if (errCode === 'REQUEST_IN_PROGRESS') {
        setErrorInfo({
          code: errCode,
          reason: errReason,
          retryAfter,
          message:
            res.body?.error?.message ??
            'Yêu cầu xác nhận cùng khóa đang được máy chủ xử lý. Vui lòng đối soát lại.',
        })
        setPhase('unknown')
        return
      }

      setErrorInfo({
        code: errCode,
        reason: errReason,
        message: res.body?.error?.message ?? 'Không thể xác nhận bản nháp đặt pin.',
      })
      setPhase('error')
    } catch (err) {
      setErrorInfo({
        code: 'UNKNOWN_OUTCOME',
        reason: 'NETWORK_OR_TIMEOUT',
        message:
          err?.message ??
          'Mất kết nối hoặc quá thời gian chờ phản hồi khi gửi yêu cầu xác nhận.',
      })
      setPhase('unknown')
    }
  }

  // Confirmed order view (renders ONLY after real backend reservation_id is returned)
  if (phase === 'confirmed' && confirmedOrder) {
    const orderHoldRemainingMs = Date.parse(confirmedOrder.expires_at) - serverNowMs
    return (
      <div
        data-testid={`order-confirmed-chat-card-${confirmedOrder.reservation_id}`}
        className="vg-rise overflow-hidden rounded-xl border-2 border-swap-500 bg-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-swap-200 bg-swap-50 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-swap-700">
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
            <span>ĐÃ XÁC NHẬN GIỮ 1 PIN (ĐƠN THẬT TỪ MÁY CHỦ)</span>
          </div>
          <span className="num rounded bg-swap-600 px-2 py-0.5 text-[11px] font-semibold text-white">
            {confirmedOrder.status}
          </span>
        </div>

        <div className="space-y-3 p-3.5 text-xs">
          {wasReplayed && (
            <div
              role="status"
              data-testid="idempotent-replay-banner"
              className="flex items-start gap-2 rounded-lg border border-swap-200 bg-swap-50 px-3 py-2 text-swap-700"
            >
              <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>
                <strong>Đã đối soát thành công (Idempotent-Replayed: true)</strong> — máy chủ trả về
                đúng đơn gốc <code className="num font-semibold">{confirmedOrder.reservation_id}</code>,
                không tạo đơn trùng và không trừ tồn kho lần hai.
              </span>
            </div>
          )}

          <p className="rounded-md border border-warn-200 bg-warn-50 px-2.5 py-1.5 text-[11px] text-warn-700">
            Dữ liệu mô phỏng (BR-01) — đơn giữ pin này chỉ phục vụ trình diễn học thuật, không có
            hiệu lực tại trạm thực tế.
          </p>

          <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
            <div>
              <span className="text-[11px] text-slate-500">Mã đơn đặt giữ (UUID)</span>
              <p className="num mt-0.5 break-all font-semibold text-slate-900">
                {confirmedOrder.reservation_id}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Hạn giữ pin thực tế</span>
              <p className="num mt-0.5 font-semibold text-swap-700">
                Còn {formatCountdown(orderHoldRemainingMs)} (đến{' '}
                {formatUtcTimestamp(confirmedOrder.expires_at)})
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Trạm đổi pin</span>
              <p className="mt-0.5 font-semibold text-slate-900">
                <span className="num">{confirmedOrder.station.station_id}</span> ·{' '}
                {confirmedOrder.station.name}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Nhóm pin &amp; Số lượng</span>
              <p className="mt-0.5 font-semibold text-slate-900">
                <span className="num">{confirmedOrder.family_code}</span> ·{' '}
                <span className="num">{confirmedOrder.quantity} pin</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <a
              href={buildDirectionsUrl(confirmedOrder.station.coordinates)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              <span>Chỉ đường (Maps)</span>
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>

            <a
              href={`#orders/${confirmedOrder.reservation_id}`}
              onClick={(e) => {
                e.preventDefault()
                onOpenOrder?.(confirmedOrder.reservation_id)
              }}
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
            >
              <span>Xem chi tiết / Hủy đơn</span>
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>
        </div>
      </div>
    )
  }

  const isTerminalDraftError =
    phase === 'error' && TERMINAL_DRAFT_ERROR_CODES.has(errorInfo?.code)
  const isUnreconciledSuperseded = isSuperseded && phase === 'unknown'

  const confirmDisabled =
    isSuperseded ||
    phase === 'submitting' ||
    isTerminalDraftError ||
    (isExpiredByClock && phase !== 'unknown')

  return (
    <div
      data-testid={`draft-confirm-chat-card-${draft.station.station_id}`}
      data-superseded={isSuperseded ? 'true' : 'false'}
      className={`vg-rise overflow-hidden rounded-xl border transition ${
        isSuperseded
          ? 'border-dashed border-slate-300 bg-slate-50/90 opacity-85'
          : 'border-swap-500 bg-white'
      }`}
    >
      {/* Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs ${
          isSuperseded
            ? 'border-slate-200 bg-slate-100 text-slate-600'
            : 'border-swap-200 bg-swap-50/80 text-swap-700'
        }`}
      >
        <div className="flex items-center gap-1.5 font-semibold">
          {isSuperseded ? (
            <Lock aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
          ) : (
            <BatteryCharging aria-hidden="true" className="size-4 shrink-0" />
          )}
          <span>
            {isSuperseded
              ? 'BẢN NHÁP CŨ — ĐÃ THAY BẰNG LỰA CHỌN MỚI'
              : 'XÁC NHẬN BẢN NHÁP ĐẶT GIỮ 1 PIN'}
          </span>
        </div>

        <span
          className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
            isSuperseded
              ? 'bg-slate-200 text-slate-700'
              : isExpiredByClock
                ? 'bg-warn-200 text-warn-700'
                : 'bg-amber-100 text-warn-700'
          }`}
        >
          {isSuperseded
            ? 'Đã thay thế'
            : isExpiredByClock
              ? 'Hết hạn nháp'
              : 'Chưa giữ tồn kho'}
        </span>
      </div>

      <div className="space-y-3 p-3.5 text-xs">
        {/* Mandatory BR-01 & BR-06 notices */}
        {isUnreconciledSuperseded ? (
          <div
            role="status"
            data-testid="superseded-unknown-notice"
            className="flex items-start gap-2 rounded-lg border border-warn-300 bg-warn-50 px-3 py-2 text-warn-700"
          >
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn-700" />
            <span>
              <strong>Bản nháp cũ đang chờ đối soát (BR-08):</strong> Dù bạn đã tạo bản nháp mới ở
              lượt sau, lần xác nhận trước trên <code className="num">{draft.station.station_id}</code>{' '}
              chưa rõ kết quả. Nút <strong>&ldquo;Đối soát bằng khóa cũ&rdquo;</strong> vẫn được giữ
              mở bên dưới cho tới khi xác minh xong.
            </span>
          </div>
        ) : isSuperseded ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700"
          >
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-slate-500" />
            <span>
              <strong>Đổi lựa chọn yêu cầu xác nhận lại (D-01):</strong> Bạn đã tạo bản nháp mới ở
              lượt hội thoại sau. Thẻ bản nháp <code className="num">{draft.station.station_id}</code>{' '}
              này đã bị khóa để tránh đặt nhầm — vui lòng xác nhận trên thẻ bản nháp mới nhất.
            </span>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-warn-200 bg-warn-50 px-3 py-2 text-warn-700">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              <strong>Bản nháp chưa giữ tồn kho (BR-06):</strong> Tồn kho chỉ giảm đúng{' '}
              <strong className="num">1 pin</strong> khi bạn bấm{' '}
              <strong>&ldquo;Xác nhận đặt 1 pin&rdquo;</strong>. Dữ liệu mô phỏng (BR-01).
            </span>
          </div>
        )}

        {/* Explicit 4 mandatory confirmation fields: Station, Family, Quantity=1, Expiry/Hold */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Trạm đổi pin
              </span>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">
                <span className="num">{draft.station.station_id}</span> · {draft.station.name}
              </p>
              <p className="mt-0.5 text-slate-600">
                {draft.station.area_label}
                {draft.station.distance_display
                  ? ` · ${draft.station.distance_display} đường thẳng`
                  : ''}
              </p>
            </div>
            <div className="text-right">
              <span className="text-[11px] text-slate-500">Tồn kho hiện tại</span>
              <p className="num font-semibold text-swap-700">
                {displayedStock ?? '—'} pin {draft.family_code}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-200 pt-2.5 sm:grid-cols-3">
            <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
              <span className="text-[11px] text-slate-500">Nhóm pin</span>
              <p className="num mt-0.5 font-semibold text-slate-900">{draft.family_code}</p>
              <p className="text-[11px] text-slate-500">
                {familyMeta?.label ?? 'Nhóm pin mô phỏng'}
              </p>
            </div>

            <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
              <span className="text-[11px] text-slate-500">Số lượng cố định (BR-05)</span>
              <p className="num mt-0.5 font-semibold text-slate-900">{draft.quantity} pin</p>
              <p className="text-[11px] text-slate-500">Chỉ đọc · đúng 1 pin/đơn</p>
            </div>

            <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
              <span className="text-[11px] text-slate-500">Thời gian giữ khi xác nhận</span>
              <p className="num mt-0.5 font-semibold text-swap-700">{draft.hold_minutes} phút</p>
              <p className="num text-[11px] text-slate-500">
                Hạn nháp:{' '}
                <span className={isExpiredByClock ? 'font-semibold text-stop-700' : ''}>
                  {isExpiredByClock ? 'Đã hết hạn (00:00)' : `còn ${formatCountdown(remainingMs)}`}
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Local draft countdown expiry notice */}
        {!isSuperseded && isExpiredByClock && phase === 'ready' && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-200 bg-warn-50 px-3 py-2 text-warn-700"
          >
            <span className="flex items-center gap-1.5 font-medium">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              <span>Bản nháp đã quá 5 phút hiệu lực. Vui lòng tạo bản nháp mới để kiểm tra lại tồn kho.</span>
            </span>
            <button
              type="button"
              onClick={() => onPrepareDraftAtStation?.(draft.station.station_id, draft.family_code)}
              className="min-h-8 rounded-md bg-slate-900 px-2.5 py-1 font-semibold text-white hover:bg-slate-800"
            >
              Tạo bản nháp mới
            </button>
          </div>
        )}

        {/* UNKNOWN_OUTCOME state (AE-11 / AE-21 / CONV-10B) */}
        {phase === 'unknown' && errorInfo && (
          <div
            role="alert"
            data-testid="confirm-unknown-outcome-alert"
            className="space-y-2 rounded-lg border border-warn-600 bg-warn-50 p-3 text-slate-900"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn-700" />
              <div>
                <p className="font-semibold text-warn-700">
                  Chưa rõ kết quả xác nhận (UNKNOWN_OUTCOME) — không tự tạo khóa mới
                </p>
                <p className="mt-0.5 text-slate-700">
                  {errorInfo.message} Yêu cầu có thể đã được máy chủ ghi nhận trước khi mất phản
                  hồi. Hãy đối soát bằng đúng <code className="num">Idempotency-Key</code> hiện tại
                  {errorInfo.retryAfter ? ` (sau ${errorInfo.retryAfter}s)` : ''}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={phase === 'submitting'}
                onClick={handleConfirmClick}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-warn-600 px-3 py-1.5 font-semibold text-white hover:bg-warn-700 disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>Đối soát bằng khóa cũ</span>
              </button>
              <button
                type="button"
                onClick={onOpenOrdersList}
                className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
              >
                Kiểm tra Đơn của tôi
              </button>
            </div>
          </div>
        )}

        {/* Deterministic API rejection (409 OUT_OF_STOCK / DRAFT_STALE / 401 / 403) */}
        {phase === 'error' && errorInfo && (
          <div
            role="alert"
            data-testid={`confirm-error-alert-${errorInfo.code}`}
            className="space-y-2 rounded-lg border border-stop-200 bg-stop-50 p-3 text-stop-700"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-stop-600" />
              <div>
                <p className="font-semibold">
                  Từ chối xác nhận ({errorInfo.code}
                  {errorInfo.reason ? ` · ${errorInfo.reason}` : ''})
                </p>
                <p className="mt-0.5 text-slate-800">
                  {errorInfo.message}{' '}
                  {errorInfo.reason && INELIGIBILITY_TEXT[errorInfo.reason]
                    ? `(${INELIGIBILITY_TEXT[errorInfo.reason]})`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {errorInfo.code === 'STATION_NOT_ELIGIBLE' && (
                <button
                  type="button"
                  onClick={() => onPrepareNearestDraft?.(draft.family_code)}
                  className="min-h-9 rounded-md bg-swap-600 px-3 py-1.5 font-semibold text-white hover:bg-swap-700"
                >
                  Đặt tại trạm gần nhất còn pin
                </button>
              )}

              {(errorInfo.code === 'DRAFT_STALE' ||
                errorInfo.code === 'DRAFT_NOT_FOUND' ||
                errorInfo.code === 'IDEMPOTENCY_KEY_REUSED') && (
                <button
                  type="button"
                  onClick={() =>
                    onPrepareDraftAtStation?.(draft.station.station_id, draft.family_code)
                  }
                  className="min-h-9 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  Tạo bản nháp mới
                </button>
              )}

              {errorInfo.code === 'DRAFT_ALREADY_USED' && (
                <>
                  <button
                    type="button"
                    onClick={onOpenOrdersList}
                    className="min-h-9 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                  >
                    Xem Đơn của tôi
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onPrepareDraftAtStation?.(draft.station.station_id, draft.family_code)
                    }
                    className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Tạo bản nháp mới
                  </button>
                </>
              )}

              {(errorInfo.code === 'SESSION_REQUIRED' || errorInfo.code === 'SESSION_EXPIRED') && (
                <button
                  type="button"
                  onClick={() => onRestoreSession?.('USER-A')}
                  className="min-h-9 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  Khôi phục phiên USER-A
                </button>
              )}
            </div>
          </div>
        )}

        {/* Technical audit metadata + Primary Confirmation CTA */}
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="num space-y-0.5 text-[11px] text-slate-500">
            <p className="break-all">
              draft_id: {draft.draft_id} · Phiên: {sessionUser ?? 'Chưa chọn'}
            </p>
            <p className="break-all">Idempotency-Key: {idempotencyKey}</p>
          </div>

          {!isSuperseded && (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <button
                type="button"
                disabled={phase === 'submitting'}
                onClick={() => onChangeChoicePrompt?.(draft)}
                className="min-h-10 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Đổi trạm khác
              </button>

              <button
                type="button"
                disabled={confirmDisabled}
                aria-disabled={confirmDisabled}
                onClick={handleConfirmClick}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-swap-600 px-4 py-1.5 font-semibold text-white hover:bg-swap-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              >
                {phase === 'submitting' ? (
                  <>
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    <span>Đang xác nhận nguyên tử…</span>
                  </>
                ) : (
                  <span>Xác nhận đặt 1 pin</span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
