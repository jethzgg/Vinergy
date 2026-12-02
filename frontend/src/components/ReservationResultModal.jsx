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