import { jsonRequest } from './reservationsApi.js'
import { isStationDetail } from './stationsApi.js'
import { FAMILY_CODES } from './searchOptions.js'
import { SERVICE_TYPES, validateSearchField } from './formFields.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const stationId = /^[A-Z0-9-]{1,32}$/
const nonempty = value => typeof value === 'string' && Boolean(value.trim())
const timestamp = value => nonempty(value) && Number.isFinite(Date.parse(value))
const coordinate = (value, max) => Number.isFinite(value) && Math.abs(value) <= max
const coordinates = point => coordinate(point?.lat, 90) && coordinate(point?.lng, 180)

// Keep just the original write in this tab across navigation, reauthentication and reload.
// Recovery never restores an open draft or submits automatically.
export function pendingConfirmations() {
  const attempts = new Map()
  const storageKey = user => 'vinergy.chat.pending.' + user
  return {
    get(user) {
      if (!user || attempts.has(user)) return attempts.get(user)
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey(user)))
        const p = saved?.payload
        if (!uuid.test(saved?.key) || !uuid.test(p?.draft_id) || !stationId.test(p.station_id ?? '') ||
            !FAMILY_CODES.includes(p.family_code) || p.quantity !== 1 || Object.keys(p).length !== 4) return
        const draft = { draft_id: p.draft_id, station: { station_id: p.station_id }, family_code: p.family_code, quantity: 1 }
        attempts.set(user, { draft, payload: Object.freeze(p), key: saved.key })
        return attempts.get(user)
      } catch { return undefined }
    },
    set(user, attempt) {
      attempts.set(user, attempt)
      try { sessionStorage.setItem(storageKey(user), JSON.stringify({ payload: attempt.payload, key: attempt.key })) }
      catch { /* In-memory recovery remains available when browser storage is disabled. */ }
    },
    delete(user) {
      attempts.delete(user)
      try { sessionStorage.removeItem(storageKey(user)) } catch { /* Browser storage unavailable. */ }
    },
  }
}

export function contextFromForm(form) {
  const valid = !validateSearchField('lat', form.lat.trim()) && !validateSearchField('lng', form.lng.trim())
  return {
    location: valid ? { lat: Number(form.lat), lng: Number(form.lng) } : null,
    family_code: FAMILY_CODES.includes(form.family_code) ? form.family_code : null,
  }
}

export function bookingClarification(message) {
  const text = message.toLowerCase()
  // Quick replies append an explicit correction so the original radius and station survive.
  if (text.endsWith('\ntôi đổi số lượng thành đúng 1 pin.')) return null
  if (text.endsWith('\ntôi muốn chuyển sang tìm trạm đổi pin.') || text.endsWith('\ntôi chỉ muốn tìm trạm sạc và xem chỉ đường.')) return null
  if (/(?:đặt|giữ|book).*(?:cổng sạc|chỗ sạc|trụ sạc)/u.test(text)) return 'charging'
  const amount = text.match(/(?:đặt|giữ).*?(-?\d+(?:[.,]\d+)?)\s*(?:viên\s*)?pin/u)
  if (amount && Number(amount[1].replace(',', '.')) !== 1) return 'quantity'
  return null
}

function stationValid(station, family) {
  if (!nonempty(station?.station_id) || !stationId.test(station.station_id) ||
      !isStationDetail(station, station.station_id)) return false
  if (station.booking_eligible !== true) return true
  return station.services.includes('SWAPPING') && station.opening_status === 'OPEN' &&
    station.supported_families.includes(family) && station.available_batteries_by_family[family] > 0 &&
    station.family_supported === true && station.ineligibility_reason === null
}

function draftValid(draft) {
  return uuid.test(draft?.draft_id) && ['OPEN', 'USED', 'EXPIRED'].includes(draft.status) &&
    stationId.test(draft.station?.station_id ?? '') && nonempty(draft.station.name) &&
    nonempty(draft.station.area_label) && coordinates(draft.station.coordinates) &&
    FAMILY_CODES.includes(draft.family_code) && draft.quantity === 1 &&
    Number.isInteger(draft.hold_minutes) && draft.hold_minutes > 0 &&
    (draft.available_batteries === null || (Number.isInteger(draft.available_batteries) && draft.available_batteries >= 0)) &&
    timestamp(draft.created_at) && timestamp(draft.expires_at) &&
    (draft.status === 'USED' ? uuid.test(draft.reservation_id) : draft.reservation_id === null)
}

function validTool(result) {
  const knownTool = ['search_stations', 'get_station_detail', 'prepare_reservation_draft'].includes(result?.tool)
  const rejectedUnknownTool = result?.tool === 'unknown_tool' && result.ok === false && result.error?.code === 'TOOL_NOT_ALLOWED'
  if (!knownTool && !rejectedUnknownTool) return false
  if (result.ok === false) {
    const err = result.error
    return nonempty(err?.code) && nonempty(err.message) && Array.isArray(err.details) &&
      err.details.every(d => nonempty(d?.field) && nonempty(d.reason) && nonempty(d.message))
  }
  const data = result.data
  if (result.ok !== true || data?.is_simulated !== true) return false
  if (result.tool === 'prepare_reservation_draft') return draftValid(data.draft)
  const query = data.query
  if (!query) return false
  if (result.tool === 'get_station_detail') {
    return (query.family_code === null || FAMILY_CODES.includes(query.family_code)) && stationValid(data.station, query.family_code)
  }
  return coordinates(query) && SERVICE_TYPES.includes(query.service_type) && FAMILY_CODES.includes(query.family_code) &&
    (query.radius_km === null || (Number.isFinite(query.radius_km) && query.radius_km > 0)) &&
    Array.isArray(data.stations) && data.stations.length === data.total &&
    typeof query.only_open === 'boolean' && data.stations.every(s => stationValid(s, query.family_code) &&
      s.family_supported === true && s.supported_families.includes(query.family_code) && s.services.includes(query.service_type) &&
      Number.isFinite(s.distance_km) && s.distance_km >= 0 && nonempty(s.distance_display))
}

export async function sendChat(message, context, signal) {
  // The backend owns the per-provider timeouts; users can still stop waiting.
  const res = await jsonRequest('/chat', {
    method: 'POST', body: { message, context }, signal, timeoutMs: null,
  })
  if (res.ok) {
    const body = res.body
    if (res.status !== 200 || !nonempty(body?.reply) || ![null, 'MANUAL_FORM'].includes(body.fallback) ||
        !Array.isArray(body.tool_results) || !body.tool_results.every(validTool)) {
      throw new Error('Phản hồi của trợ lý không hợp lệ.')
    }
  }
  return res
}

export function confirmedOrder(response, payload) {
  const order = response.body?.reservation
  const replay = response.status === 200 && response.headers.idempotentReplayed
  if (!(replay || response.status === 201) || response.body?.is_simulated !== true ||
      !uuid.test(order?.reservation_id) || order.draft_id !== payload.draft_id ||
      order.station?.station_id !== payload.station_id || order.family_code !== payload.family_code ||
      order.quantity !== 1 || !(replay ? ['ACTIVE', 'EXPIRED', 'CANCELLED'] : ['ACTIVE']).includes(order.status) ||
      !timestamp(order.created_at) || !timestamp(order.expires_at) || Date.parse(order.expires_at) <= Date.parse(order.created_at) ||
      !coordinates(order.station.coordinates) || !nonempty(order.station.name) || !nonempty(order.station.area_label) ||
      (order.status === 'CANCELLED' ? !timestamp(order.cancelled_at) : order.cancelled_at !== null) ||
      (order.status === 'EXPIRED' ? !timestamp(order.expired_at) : order.expired_at !== null)) {
    throw new Error('Chưa xác minh được đơn khớp với yêu cầu đã gửi.')
  }
  return order
}

export function describeError(error) {
  return [error?.message, ...(Array.isArray(error?.details) ? error.details.map(d => d?.message) : [])]
    .filter(nonempty).join(' ')
}
