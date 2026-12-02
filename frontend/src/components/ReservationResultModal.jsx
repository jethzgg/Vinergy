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