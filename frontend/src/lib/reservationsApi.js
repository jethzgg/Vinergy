/**
 * HTTP client for Vinergy Sprint 2 reservation endpoints (api_contracts.md §3, §6).
 *
 * Uses credentials: 'include' for the HttpOnly `vinergy_sid` session cookie and
 * sends `X-CSRF-Token` on every state-changing request.
 */

const apiBase = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(/\/+$/, '')

let csrfToken = null
let csrfRevision = 0

export function setCsrfToken(token) {
  csrfToken = typeof token === 'string' && token.length > 0 ? token : null
  csrfRevision += 1
}

/** Generate standard lowercase UUID v4 for Idempotency-Key (§6.2). */
export function makeIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toLowerCase()
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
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

export async function jsonRequest(path, { method = 'GET', body, headers = {}, signal, isConfirmWrite = false, timeoutMs = 15000, clearCsrfOn401 = true } = {}) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  const timeout = timeoutMs === null ? null : setTimeout(cancel, timeoutMs)

  const requestRevision = csrfRevision
  const reqHeaders = { ...headers }
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json'
  }
  if (method !== 'GET' && !(method === 'POST' && path === '/demo-session') && csrfToken) {
    reqHeaders['X-CSRF-Token'] = csrfToken
  }

  try {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      credentials: 'include',
      cache: 'no-store',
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
      if (response.status === 401 && clearCsrfOn401 && !signal?.aborted && csrfRevision === requestRevision) {
        setCsrfToken(null)
      }
      const error = parsed?.error ?? {
        code: response.status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR',
        message: `Dịch vụ trả lỗi HTTP ${response.status}.`,
        details: [],
      }
      return { ok: false, status: response.status, headers: responseHeaders, body: { error, request_id: parsed?.request_id } }
    }

    return { ok: true, status: response.status, headers: responseHeaders, body: parsed }
  } catch (error) {
    if (signal?.aborted) throw error
    const wrapped = new Error(
      controller.signal.aborted
        ? isConfirmWrite
          ? 'Quá thời gian chờ phản hồi từ máy chủ sau khi gửi xác nhận.'
          : 'Hết thời gian chờ dịch vụ.'
        : isConfirmWrite
          ? 'Mất kết nối mạng khi gửi xác nhận đặt pin.'
          : 'Không kết nối được dịch vụ. Hãy kiểm tra mạng và thử lại.',
    )
    wrapped.isNetworkUnknown = isConfirmWrite
    throw wrapped
  } finally {
    if (timeout !== null) clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

/* -------------------------------------------------------------------------- */
/* Demo session (§3)                                                          */
/* -------------------------------------------------------------------------- */

export async function getDemoSession(options = {}) {
  const res = await jsonRequest('/demo-session', { method: 'GET', signal: options.signal })
  if (!options.signal?.aborted && res.ok && res.body?.csrf_token) {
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
  if (!options.signal?.aborted && res.ok && res.body?.csrf_token) {
    setCsrfToken(res.body.csrf_token)
  }
  return res
}

export async function deleteDemoSession(options = {}) {
  const res = await jsonRequest('/demo-session', {
    method: 'DELETE',
    signal: options.signal,
  })
  if (!options.signal?.aborted && res.ok) {
    setCsrfToken(null)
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

export async function confirmReservation(payload, idempotencyKey, options = {}) {
  const res = await jsonRequest('/reservations', {
    method: 'POST',
    body: payload,
    headers: { 'Idempotency-Key': idempotencyKey },
    signal: options.signal,
    isConfirmWrite: true,
  })
  if (res.ok && !isReservation(res.body?.reservation)) {
    // BR-08 / FR-12: 201/200 with truncated/invalid JSON means the server may have committed;
    // classify as UNKNOWN_OUTCOME so the UI guides same-key reconciliation.
    const err = new Error('Phản hồi đơn đặt pin từ máy chủ bị gián đoạn hoặc không hợp lệ.')
    err.isNetworkUnknown = true
    throw err
  }
  return res
}

export function isDefinitiveConfirmationRejection({ status, body }) {
  const code = body?.error?.code
  return (status === 409 && ['DRAFT_STALE', 'DRAFT_ALREADY_USED', 'IDEMPOTENCY_KEY_REUSED', 'STATION_NOT_ELIGIBLE'].includes(code)) ||
    (status === 404 && code === 'DRAFT_NOT_FOUND') || (status === 400 && code === 'INVALID_INPUT')
}

// Order history endpoints (§6.8–6.10). Ownership comes from the session cookie.
async function orderRequest(path, options) {
  const res = await jsonRequest(path, options)
  if (!res.ok) {
    const code = res.body.error.code
    let message = res.body.error.message
    if (code === 'ROUTE_NOT_FOUND' || res.status === 405) message = 'Dịch vụ quản lý đơn chưa khả dụng.'
    else if (res.status === 404) message = 'Không tìm thấy đơn đặt pin trong phiên hiện tại.'
    else if (res.status === 403) message = 'Yêu cầu bị từ chối. Hãy làm mới phiên đăng nhập.'
    throw Object.assign(new Error(message), { status: res.status, code })
  }
  return res.body
}

function isOrder(order) {
  const stringOrAbsent = value => value == null || typeof value === 'string'
  const coords = order?.station?.coordinates
  return isReservation(order) && typeof order.created_at === 'string'
    && stringOrAbsent(order.station.area_label)
    && (coords == null || (Number.isFinite(coords.lat) && Number.isFinite(coords.lng)))
    && stringOrAbsent(order.cancelled_at) && stringOrAbsent(order.expired_at)
}

export async function listReservations(options = {}) {
  const body = await orderRequest('/reservations', { signal: options.signal })
  if (!Array.isArray(body?.reservations) || body.total !== body.reservations.length || !body.reservations.every(isOrder)) {
    throw new Error('Danh sách đơn từ máy chủ không hợp lệ.')
  }
  return body.reservations
}

async function requestOrder(id, cancel, signal) {
  const path = '/reservations/' + encodeURIComponent(id)
  const body = await orderRequest(cancel ? path + '/cancel' : path, { method: cancel ? 'POST' : 'GET', signal })
  if (!isOrder(body?.reservation) || body.reservation.reservation_id !== id ||
      (cancel && body.reservation.status === 'ACTIVE')) {
    throw new Error('Phản hồi đơn đặt pin không hợp lệ.')
  }
  return body.reservation
}

export function getReservation(id, { signal } = {}) {
  return requestOrder(id, false, signal)
}

export function cancelReservation(id, { signal } = {}) {
  return requestOrder(id, true, signal)
}
