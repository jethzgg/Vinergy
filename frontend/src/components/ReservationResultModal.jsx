import { useEffect, useId, useRef, useState } from 'react'
import {
  BatteryCharging,
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  Navigation,
  X,
} from 'lucide-react'

function formatUtc(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toISOString().replace('T', ' ').replace('.000Z', ' UTC').replace('Z', ' UTC')
}

function formatRemaining(expiresAt, nowMs) {
  const diffSec = Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000))
  const m = String(Math.floor(diffSec / 60)).padStart(2, '0')
  const s = String(diffSec % 60).padStart(2, '0')
  return { diffSec, text: `${m}:${s}` }
}

export default function ReservationResultModal({
  reservation,
  idempotentReplayed = false,
  locationHeader = null,
  onClose,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const panelRef = useRef(null)
  const closeRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const previous = document.activeElement
    closeRef.current?.focus()
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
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
  }, [onClose])

  if (!reservation) return null

  const remaining = formatRemaining(reservation.expires_at, nowMs)
  const directions = reservation.station?.coordinates
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
        `${reservation.station.coordinates.lat},${reservation.station.coordinates.lng}`,
      )}`
    : null

  return (
    <div
      className="vg-backdrop fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/50 p-3"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="vg-rise max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-swap-50 text-swap-600">
              <CheckCircle2 aria-hidden="true" className="size-5" />
            </span>
            <div>
              <h2 id={titleId} className="text-base font-semibold text-slate-900">
                Đơn đặt pin đã được tạo
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế.
              </p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng kết quả đơn đặt pin"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        {idempotentReplayed && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 flex items-start gap-2 rounded-md border border-charge-200 bg-charge-50 px-3 py-2 text-xs text-charge-700"
          >
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <p>
              Đã đối soát thành công bằng <span className="num font-semibold">Idempotency-Key</span>{' '}
              cũ (<span className="num">Idempotent-Replayed: true</span>) — trả về đúng đơn gốc,
              không giữ thêm pin.
            </p>
          </div>
        )}

        <div className="mt-4 rounded-lg border border-swap-200 bg-swap-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-swap-700">Mã đơn từ máy chủ (UUID)</p>
              <p className="num mt-0.5 break-all text-sm font-semibold text-slate-900">
                {reservation.reservation_id}
              </p>
            </div>
            <span className="num inline-flex items-center gap-1 rounded border border-swap-200 bg-white px-2 py-0.5 text-xs font-semibold text-swap-700">
              {reservation.status}
            </span>
          </div>
          {reservation.status === 'ACTIVE' && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-swap-700">
              <Clock aria-hidden="true" className="size-3.5" />
              {remaining.diffSec > 0 ? (
                <>
                  Còn lại: <span className="num font-semibold">{remaining.text}</span>
                </>
              ) : (
                <span>Đã tới mốc hết hạn theo đồng hồ trình duyệt</span>
              )}
            </p>
          )}
        </div>

        <dl className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-3.5 text-xs sm:grid-cols-2">
          <div>
            <dt className="flex items-center gap-1 text-slate-500">
              <MapPin aria-hidden="true" className="size-3.5" />
              Trạm đổi pin
            </dt>
            <dd className="mt-1 font-semibold text-slate-900">
              <span className="num">{reservation.station.station_id}</span> ·{' '}
              {reservation.station.name}
            </dd>
            <dd className="text-slate-600">{reservation.station.area_label}</dd>
          </div>

          <div>
            <dt className="flex items-center gap-1 text-slate-500">
              <BatteryCharging aria-hidden="true" className="size-3.5" />
              Nhóm pin &amp; Số lượng
            </dt>
            <dd className="num mt-1 font-semibold text-slate-900">
              {reservation.family_code} · {reservation.quantity} pin
            </dd>
            <dd className="text-slate-600">Tồn kho trạm đã giảm đúng 1</dd>
          </div>

          <div>
            <dt className="text-slate-500">Thời điểm tạo (máy chủ)</dt>
            <dd className="num mt-1 font-medium text-slate-900">{formatUtc(reservation.created_at)}</dd>
          </div>

          <div>
            <dt className="text-slate-500">Hết hạn giữ pin (expires_at)</dt>
            <dd className="num mt-1 font-medium text-slate-900">{formatUtc(reservation.expires_at)}</dd>
          </div>
        </dl>

        {locationHeader && (
          <p className="mt-2 text-[11px] text-slate-500">
            Tài nguyên đơn: <span className="num">{locationHeader}</span>
          </p>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {directions && (
            <a
              href={directions}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50"
            >
              <Navigation aria-hidden="true" className="size-4" />
              Chỉ đường tới trạm
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  )
}
