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