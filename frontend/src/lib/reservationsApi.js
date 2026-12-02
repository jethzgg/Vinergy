/**
 * HTTP client for Vinergy Sprint 2 reservation endpoints (api_contracts.md §3, §6).
 *
 * Uses credentials: 'include' for the HttpOnly `vinergy_sid` session cookie and
 * sends `X-CSRF-Token` on every state-changing request.
 */

const apiBase = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(/\/+$/, '')

let csrfToken = null

export function setCsrfToken(token) {
  csrfToken = typeof token === 'string' && token.length > 0 ? token : null
}

export function getCsrfToken() {
  return csrfToken
}

/** Generate standard lowercase UUID v4 for Idempotency-Key (§6.2). */
export function makeIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toLowerCase()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function isDraft(draft) {
  return (
    draft &&
    typeof draft.draft_id === 'string' &&
    typeof draft.station?.station_id === 'string' &&
    typeof draft.station?.name === 'string' &&
    typeof draft.family_code === 'string' &&
    draft.quantity === 1 &&
    typeof draft.expires_at === 'string'
  )
}

function isReservation(reservation) {
  return (
    reservation &&
    typeof reservation.reservation_id === 'string' &&