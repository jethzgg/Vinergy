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
    ['ACTIVE', 'CANCELLED', 'EXPIRED'].includes(reservation.status) &&
    typeof reservation.station?.station_id === 'string' &&
    typeof reservation.station?.name === 'string' &&
    typeof reservation.family_code === 'string' &&
    reservation.quantity === 1 &&
    typeof reservation.expires_at === 'string'
  )
}

async function jsonRequest(path, { method = 'GET', body, headers = {}, signal, isConfirmWrite = false } = {}) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  const timeout = setTimeout(cancel, 15000)

  const reqHeaders = { ...headers }
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json'
  }
  if (method !== 'GET' && path !== '/demo-session' && csrfToken) {
    reqHeaders['X-CSRF-Token'] = csrfToken
  }

  try {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      credentials: 'include',
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    const parsed =
      response.status === 204
        ? null
        : await response.json().catch((err) => {
            if (controller.signal.aborted) throw err
            return null
          })

    const responseHeaders = {
      requestId: response.headers.get('X-Request-Id'),
      location: response.headers.get('Location'),
      idempotentReplayed: response.headers.get('Idempotent-Replayed') === 'true',
      retryAfter: response.headers.get('Retry-After'),
    }

    if (!response.ok) {
      const error = parsed?.error ?? {
        code: response.status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR',
        message: `Dịch vụ trả lỗi HTTP ${response.status}.`,
        details: [],
      }
      return { ok: false, status: response.status, headers: responseHeaders, body: { error } }
    }

    return { ok: true, status: response.status, headers: responseHeaders, body: parsed }
  } catch (error) {
    if (signal?.aborted) throw error
    const wrapped = new Error(
      controller.signal.aborted
        ? isConfirmWrite
          ? 'Quá thời gian chờ phản hồi từ máy chủ sau khi gửi xác nhận.'
          : 'Hết thời gian chờ dịch vụ đặt pin.'
        : isConfirmWrite
          ? 'Mất kết nối mạng khi gửi xác nhận đặt pin.'
          : 'Không kết nối được dịch vụ đặt pin. Hãy kiểm tra mạng và thử lại.',
    )
    wrapped.isNetworkUnknown = isConfirmWrite
    throw wrapped
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

/* -------------------------------------------------------------------------- */
/* Demo session (§3)                                                          */
/* -------------------------------------------------------------------------- */

export async function getDemoSession(options = {}) {
  const res = await jsonRequest('/demo-session', { method: 'GET', signal: options.signal })
  if (res.ok && res.body?.csrf_token) {
    setCsrfToken(res.body.csrf_token)
  }
  return res
}

export async function createDemoSession(demoUser, options = {}) {
  const res = await jsonRequest('/demo-session', {
    method: 'POST',
    body: { demo_user: demoUser },
    signal: options.signal,
  })
  if (res.ok && res.body?.csrf_token) {
    setCsrfToken(res.body.csrf_token)
  }
  return res
}

/* -------------------------------------------------------------------------- */
/* Reservation drafts & confirmation (§6.4, §6.5, §6.7)                       */
/* -------------------------------------------------------------------------- */

export async function createReservationDraft(payload, options = {}) {
  const res = await jsonRequest('/reservation-drafts', {
    method: 'POST',
    body: payload,
    signal: options.signal,
  })
  if (res.ok && !isDraft(res.body?.draft)) {
    throw new Error('Phản hồi bản nháp đặt pin từ máy chủ không hợp lệ.')
  }
  return res
}

export async function getReservationDraft(draftId, options = {}) {
  const res = await jsonRequest(`/reservation-drafts/${encodeURIComponent(draftId)}`, {
    method: 'GET',
    signal: options.signal,
  })
  if (res.ok && !isDraft(res.body?.draft)) {
    throw new Error('Phản hồi bản nháp đặt pin từ máy chủ không hợp lệ.')
  }
  return res
}

export async function confirmReservation(payload, idempotencyKey, options = {}) {
  const res = await jsonRequest('/reservations', {
    method: 'POST',
    body: payload,
    headers: { 'Idempotency-Key': idempotencyKey },
    signal: options.signal,
    isConfirmWrite: true,
  })
  if (res.ok && !isReservation(res.body?.reservation)) {
    throw new Error('Phản hồi đơn đặt pin từ máy chủ không hợp lệ.')
  }
  return res
}
