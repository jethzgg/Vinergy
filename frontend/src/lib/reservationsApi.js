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