/**
 * Vinergy — Chat Cards, Clarification & 1-Battery Draft Confirmation Core (WBS 3.1.2).
 *
 * Pure and framework-free domain + 2-intent tool/dialogue simulation implementing:
 *   - docs/architecture/tool_schemas.json v2.0 (search_stations, get_station_detail, prepare_reservation_draft)
 *   - docs/architecture/api_contracts.md §4.2–§4.4, §5.1–§5.6, §6.1–§6.12
 *   - docs/prompts/system_prompt_v1.md v1.0 & docs/plans/3.1.1-llm-prompt-and-dialogues.md (CONV-01..CONV-10)
 *   - docs/requirements/SRS.md FR-05..FR-12, BR-01..BR-10
 *
 * Runs identically in the browser (src/lib/chatCardsApi.js) and under plain Node (scripts/check-oracle.mjs).
 */

const EARTH_RADIUS_KM = 6371
const toRad = (deg) => (deg * Math.PI) / 180

export const DEMO_USERS = ['USER-A', 'USER-B']
export const FAMILY_CODES = ['FAM_A', 'FAM_B']
export const SERVICE_TYPES = ['CHARGING', 'SWAPPING']
export const RESERVATION_STATUSES = ['ACTIVE', 'CANCELLED', 'EXPIRED']

export const DEFAULT_CONFIG = {
  draftTtlMinutes: 5,
  holdMinutes: 15,
  maxToolRounds: 3,
  maxToolCallsPerTurn: 6,
}

export const INELIGIBILITY_TEXT = {
  CHARGING_ONLY: 'Trạm chỉ có cổng sạc — không hỗ trợ đặt giữ pin đổi',
  UNSUPPORTED_FAMILY: 'Trạm không hỗ trợ nhóm pin đang chọn',
  STATION_CLOSED: 'Trạm đang đóng cửa',
  STATION_MAINTENANCE: 'Trạm đang bảo trì',
  OUT_OF_STOCK: 'Hết pin khả dụng',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const STATION_ID_RE = /^[A-Z0-9-]{1,32}$/
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,100}$/
const ALLOWED_TOOLS = new Set([
  'search_stations',
  'get_station_detail',
  'prepare_reservation_draft',
])

const REAL_BRAND_RE =
  /\b(vinfast|feliz|klara|evo\s*200|evo200|theon|vento|dat\s*bike|datbike|weaver|quantum|yadea|pega|gogoro|honda)\b/i

export function haversineKm(from, to) {
  const dLat = toRad(to.lat - from.lat)
  const dLng = toRad(to.lng - from.lng)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function formatDistance(km) {
  const rounded = Math.floor(Math.abs(km) * 10 + 0.5) / 10
  const signed = km < 0 && rounded !== 0 ? -rounded : rounded
  return `${(signed === 0 ? 0 : signed).toFixed(1)} km`
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function makeRequestId() {
  let out = ''
  for (let i = 0; i < 26; i += 1) {
    out += B32[Math.floor(Math.random() * B32.length)]
  }
  return `req_${out}`
}

export function makeUuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toLowerCase()
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16) || hex()
  })
}

export function errorResponse(status, code, message, details = [], headers = {}, extraBody = {}) {
  return {
    status,
    ok: false,
    headers: { 'Cache-Control': 'no-store', ...headers },
    body: {
      error: { code, message, details },
      request_id: makeRequestId(),
      ...extraBody,
    },
  }
}

export function toolOk(tool, data) {
  return { tool, ok: true, data }
}

export function toolErr(tool, code, message, details = []) {
  return {
    tool,
    ok: false,
    error: { code, message, details },
  }
}

/** §4.2 Booking eligibility ladder — fixed order, first match wins. */
export function evaluateBooking(station, familyCode) {
  if (!familyCode) return { booking_eligible: null, ineligibility_reason: null }
  if (!station.services.includes('SWAPPING')) {
    return { booking_eligible: false, ineligibility_reason: 'CHARGING_ONLY' }
  }
  if (!station.supported_families.includes(familyCode)) {
    return { booking_eligible: false, ineligibility_reason: 'UNSUPPORTED_FAMILY' }
  }
  if (station.opening_status === 'CLOSED') {
    return { booking_eligible: false, ineligibility_reason: 'STATION_CLOSED' }
  }
  if (station.opening_status === 'MAINTENANCE') {
    return { booking_eligible: false, ineligibility_reason: 'STATION_MAINTENANCE' }
  }
  const stock = station.available_batteries_by_family?.[familyCode]
  if (stock === undefined || stock < 1) {
    return { booking_eligible: false, ineligibility_reason: 'OUT_OF_STOCK' }
  }
  return { booking_eligible: true, ineligibility_reason: null }
}

/** Project station record into canonical tool_schemas.json v2.0 #/$defs/Station shape. */
export function projectStation(station, { origin = null, familyCode = null } = {}) {
  const hasOrigin =
    origin &&
    typeof origin.lat === 'number' &&
    Number.isFinite(origin.lat) &&
    typeof origin.lng === 'number' &&
    Number.isFinite(origin.lng)
  const distanceKm = hasOrigin ? haversineKm(origin, station.coordinates) : null
  const familySupported = familyCode ? station.supported_families.includes(familyCode) : null
  const eligibility = familyCode
    ? evaluateBooking(station, familyCode)
    : { booking_eligible: null, ineligibility_reason: null }

  return {
    station_id: station.station_id,
    name: station.name,
    area_label: station.area_label,
    coordinates: structuredClone(station.coordinates),
    opening_status: station.opening_status,
    services: structuredClone(station.services),
    supported_families: structuredClone(station.supported_families),
    available_batteries_by_family: structuredClone(station.available_batteries_by_family ?? {}),
    available_charging_ports_by_family: structuredClone(
      station.available_charging_ports_by_family ?? {},
    ),
    distance_km: distanceKm,
    distance_display: distanceKm === null ? null : formatDistance(distanceKm),
    family_supported: familySupported,
    booking_eligible: eligibility.booking_eligible,
    ineligibility_reason: eligibility.ineligibility_reason,
  }
}

export function createChatDemoStore(fixture, options = {}) {
  const startTimeMs = options.startTimeMs ?? Date.parse('2026-12-09T08:00:00Z')
  const config = { ...DEFAULT_CONFIG, ...(options.config ?? {}) }
  return {
    stations: structuredClone(fixture.stations),
    families: structuredClone(fixture.battery_families),
    origins: structuredClone(fixture.origins),
    drafts: new Map(),
    reservations: new Map(),
    idempotency: new Map(),
    nowMs: startTimeMs,
    config,
  }
}

export function getNowIso(store) {
  return new Date(store.nowMs).toISOString()
}

export function advanceClock(store, deltaSeconds) {
  store.nowMs += deltaSeconds * 1000
  return getNowIso(store)
}

export function setHoldMinutes(store, minutes) {
  if (typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0) {
    store.config.holdMinutes = minutes
  }
  return store.config.holdMinutes
}

function validateSession(session, nowMs) {
  if (!session || !session.demo_user) {
    return errorResponse(
      401,
      'SESSION_REQUIRED',
      'Vui lòng chọn phiên người dùng demo (USER-A hoặc USER-B) để tiếp tục.',
    )
  }
  if (session.expired || (session.expires_at && nowMs >= Date.parse(session.expires_at))) {
    return errorResponse(
      401,
      'SESSION_EXPIRED',
      'Phiên demo đã hết hạn. Vui lòng chọn lại người dùng demo để tiếp tục.',
    )
  }
  return null
}

function validateUnknownFields(obj, allowedKeys, details, prefix = '') {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      const fieldName = prefix ? `${prefix}.${key}` : key
      details.push({
        field: fieldName,
        reason: 'UNKNOWN_FIELD',
        message: `Trường ${fieldName} không nằm trong hợp đồng cho phép.`,
      })
    }
  }
}

function validateQuantity(value, details) {
  if (value === undefined) {
    details.push({ field: 'quantity', reason: 'REQUIRED', message: 'quantity là bắt buộc.' })
    return false
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    details.push({
      field: 'quantity',
      reason: 'NOT_A_NUMBER',
      message: 'quantity phải là kiểu số JSON.',
    })
    return false
  }
  if (!Number.isInteger(value) || value !== 1) {
    details.push({
      field: 'quantity',
      reason: 'MUST_BE_ONE',
      message: 'Mỗi đơn đặt pin chỉ hỗ trợ số lượng đúng bằng 1 (BR-05).',
    })
    return false
  }
  return true
}

function validateFamilyCode(value, details) {
  if (value === undefined) {
    details.push({ field: 'family_code', reason: 'REQUIRED', message: 'family_code là bắt buộc.' })
    return false
  }
  if (typeof value !== 'string') {
    details.push({
      field: 'family_code',
      reason: 'INVALID_FORMAT',
      message: 'family_code phải là chuỗi.',
    })
    return false
  }
  if (!FAMILY_CODES.includes(value)) {
    details.push({
      field: 'family_code',
      reason: 'NOT_IN_ENUM',
      message: 'family_code phải là FAM_A hoặc FAM_B.',
    })
    return false
  }
  return true
}

function isValidLocation(loc) {
  return (
    Boolean(loc) &&
    typeof loc === 'object' &&
    typeof loc.lat === 'number' &&
    Number.isFinite(loc.lat) &&
    loc.lat >= -90 &&
    loc.lat <= 90 &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lng) &&
    loc.lng >= -180 &&
    loc.lng <= 180
  )
}

/** Project internal draft record to tool_schemas.json v2.0 #/$defs/ReservationDraft (exact 10 fields). */
function projectDraft(store, record, distanceKm = null) {
  const station = store.stations.find((s) => s.station_id === record.station_id)
  const status = record.reservation_id
    ? 'USED'
    : store.nowMs >= Date.parse(record.expires_at)
      ? 'EXPIRED'
      : 'OPEN'
  const availableBatteries = station?.available_batteries_by_family?.[record.family_code] ?? null

  return {
    draft_id: record.draft_id,
    status,
    station: {
      station_id: record.station_id,
      name: station?.name ?? record.station_name,
      area_label: station?.area_label ?? record.area_label,
      coordinates: structuredClone(station?.coordinates ?? record.coordinates),
      distance_km: distanceKm,
      distance_display: distanceKm === null ? null : formatDistance(distanceKm),
    },
    family_code: record.family_code,
    quantity: record.quantity,
    available_batteries: availableBatteries,
    hold_minutes: record.hold_minutes,
    created_at: record.created_at,
    expires_at: record.expires_at,
    reservation_id: record.reservation_id,
  }
}

function projectReservation(record) {
  return {
    reservation_id: record.reservation_id,
    status: record.status,
    draft_id: record.draft_id,
    station: structuredClone(record.station),
    family_code: record.family_code,
    quantity: record.quantity,
    created_at: record.created_at,
    expires_at: record.expires_at,
    cancelled_at: record.cancelled_at,
    expired_at: record.expired_at,
  }
}

export function reconcileReservationExpiry(store, record) {
  if (!record || record.status !== 'ACTIVE') return false
  if (store.nowMs < Date.parse(record.expires_at)) return false

  const station = store.stations.find((s) => s.station_id === record.station.station_id)
  if (station && typeof station.available_batteries_by_family?.[record.family_code] === 'number') {
    station.available_batteries_by_family[record.family_code] += 1
  }
  record.status = 'EXPIRED'
  record.expired_at = getNowIso(store)
  return true
}

export function sweepExpiredReservations(store) {
  let released = 0
  for (const record of store.reservations.values()) {
    if (reconcileReservationExpiry(store, record)) released += 1
  }
  return released
}

/* -------------------------------------------------------------------------- */
/* LLM Tool Adapters (tool_schemas.json v2.0 / WBS 3.1.1 & 3.1.4 contract)    */
/* -------------------------------------------------------------------------- */

const SEARCH_TOOL_FIELDS = new Set(['service_type', 'family_code', 'only_open', 'radius_km'])
const DETAIL_TOOL_FIELDS = new Set(['station_id', 'family_code'])
const PREPARE_DRAFT_TOOL_FIELDS = new Set([
  'station_id',
  'use_nearest',
  'family_code',
  'quantity',
  'radius_km',
])

export function executeLlmTool(store, session, context, toolName, rawArgs = {}) {
  if (!ALLOWED_TOOLS.has(toolName)) {
    return toolErr(
      toolName,
      'TOOL_NOT_ALLOWED',
      `Công cụ "${toolName}" không nằm trong danh sách cho phép của hệ thống.`,
    )
  }
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return toolErr(toolName, 'INVALID_INPUT', 'Tham số công cụ phải là đối tượng JSON.')
  }

  if (toolName === 'search_stations') {
    return toolSearchStations(store, context, rawArgs)
  }
  if (toolName === 'get_station_detail') {
    return toolGetStationDetail(store, context, rawArgs)
  }
  return toolPrepareReservationDraft(store, session, context, rawArgs)
}

export function toolSearchStations(store, context = {}, args = {}) {
  const details = []
  validateUnknownFields(args, SEARCH_TOOL_FIELDS, details)

  if (args.service_type === undefined) {
    details.push({
      field: 'service_type',
      reason: 'REQUIRED',
      message: 'service_type là bắt buộc (CHARGING hoặc SWAPPING).',
    })
  } else if (typeof args.service_type !== 'string' || !SERVICE_TYPES.includes(args.service_type)) {
    details.push({
      field: 'service_type',
      reason: 'NOT_IN_ENUM',
      message: 'service_type phải là CHARGING hoặc SWAPPING.',
    })
  }

  if (args.family_code !== undefined) {
    validateFamilyCode(args.family_code, details)
  }

  if (args.only_open !== undefined && typeof args.only_open !== 'boolean') {
    details.push({
      field: 'only_open',
      reason: 'NOT_BOOLEAN',
      message: 'only_open phải là kiểu boolean.',
    })
  }

  if (args.radius_km !== undefined) {
    if (typeof args.radius_km !== 'number' || !Number.isFinite(args.radius_km)) {
      details.push({
        field: 'radius_km',
        reason: 'NOT_A_NUMBER',
        message: 'radius_km phải là số hữu hạn.',
      })
    } else if (args.radius_km <= 0) {
      details.push({
        field: 'radius_km',
        reason: 'NOT_POSITIVE',
        message: 'radius_km phải lớn hơn 0.',
      })
    }
  }

  if (details.length > 0) {
    return toolErr('search_stations', 'INVALID_INPUT', 'Tham số tìm kiếm không hợp lệ.', details)
  }

  const effectiveFamily = args.family_code ?? context?.family_code ?? null
  const hasLoc = isValidLocation(context?.location)

  if (!hasLoc) {
    const missingDetails = [
      { field: 'location', reason: 'REQUIRED', message: 'Chưa có tọa độ vị trí từ ứng dụng.' },
    ]
    if (!effectiveFamily) {
      missingDetails.push({
        field: 'family_code',
        reason: 'REQUIRED',
        message: 'Chưa xác định được nhóm pin (FAM_A hoặc FAM_B).',
      })
    }
    return toolErr(
      'search_stations',
      'LOCATION_REQUIRED',
      !effectiveFamily
        ? 'Chưa có vị trí và nhóm pin. Hãy đề nghị người dùng chọn vị trí cùng nhóm pin FAM_A hoặc FAM_B trên ứng dụng.'
        : 'Chưa có vị trí người dùng. Hãy đề nghị người dùng chia sẻ hoặc chọn vị trí trên ứng dụng.',
      missingDetails,
    )
  }

  if (!effectiveFamily) {
    return toolErr(
      'search_stations',
      'FAMILY_REQUIRED',
      'Chưa xác định được nhóm pin mô phỏng. Hãy hỏi người dùng chọn FAM_A hoặc FAM_B.',
      [{ field: 'family_code', reason: 'REQUIRED', message: 'Chưa có family_code.' }],
    )
  }

  const origin = { lat: context.location.lat, lng: context.location.lng }
  const onlyOpen = args.only_open ?? true
  const radiusKm = args.radius_km ?? null

  const stations = store.stations
    .filter((s) => s.services.includes(args.service_type))
    .filter((s) => s.supported_families.includes(effectiveFamily))
    .filter((s) => (onlyOpen ? s.opening_status === 'OPEN' : true))
    .map((s) => projectStation(s, { origin, familyCode: effectiveFamily }))
    .filter((s) => (radiusKm === null ? true : s.distance_km <= radiusKm))
    .sort((a, b) =>
      a.distance_km === b.distance_km
        ? a.station_id.localeCompare(b.station_id)
        : a.distance_km - b.distance_km,
    )

  return toolOk('search_stations', {
    is_simulated: true,
    query: {
      lat: origin.lat,
      lng: origin.lng,
      service_type: args.service_type,
      family_code: effectiveFamily,
      only_open: onlyOpen,
      radius_km: radiusKm,
    },
    total: stations.length,
    stations,
  })
}

export function toolGetStationDetail(store, context = {}, args = {}) {
  const details = []
  validateUnknownFields(args, DETAIL_TOOL_FIELDS, details)

  if (args.station_id === undefined) {
    details.push({ field: 'station_id', reason: 'REQUIRED', message: 'station_id là bắt buộc.' })
  } else if (typeof args.station_id !== 'string' || !STATION_ID_RE.test(args.station_id)) {
    details.push({
      field: 'station_id',
      reason: 'INVALID_FORMAT',
      message: 'station_id không đúng định dạng.',
    })
  }

  if (args.family_code !== undefined) {
    validateFamilyCode(args.family_code, details)
  }

  if (details.length > 0) {
    return toolErr('get_station_detail', 'INVALID_INPUT', 'Tham số tra cứu trạm không hợp lệ.', details)
  }

  const station = store.stations.find((s) => s.station_id === args.station_id)
  if (!station) {
    return toolErr(
      'get_station_detail',
      'STATION_NOT_FOUND',
      `Không tìm thấy trạm có mã ${args.station_id} trong dữ liệu mô phỏng.`,
    )
  }

  const effectiveFamily = args.family_code ?? context?.family_code ?? null
  const origin = isValidLocation(context?.location)
    ? { lat: context.location.lat, lng: context.location.lng }
    : null

  return toolOk('get_station_detail', {
    is_simulated: true,
    query: {
      family_code: effectiveFamily,
      lat: origin ? origin.lat : null,
      lng: origin ? origin.lng : null,
    },
    station: projectStation(station, { origin, familyCode: effectiveFamily }),
  })
}

export function toolPrepareReservationDraft(store, session, context = {}, args = {}) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) {
    return toolErr(
      'prepare_reservation_draft',
      authErr.body.error.code,
      authErr.body.error.message,
      authErr.body.error.details,
    )
  }

  const details = []
  validateUnknownFields(args, PREPARE_DRAFT_TOOL_FIELDS, details)
  validateQuantity(args.quantity, details)

  const hasStationId = args.station_id !== undefined
  const hasUseNearest = args.use_nearest !== undefined

  if (!hasStationId && !hasUseNearest) {
    details.push({
      field: 'station_id',
      reason: 'ONE_OF_REQUIRED',
      message: 'Cần truyền station_id hoặc use_nearest = true.',
    })
  } else if (hasStationId && hasUseNearest) {
    details.push({
      field: 'use_nearest',
      reason: 'MUTUALLY_EXCLUSIVE',
      message: 'Không được truyền đồng thời station_id và use_nearest.',
    })
  }

  if (hasStationId && !hasUseNearest) {
    if (typeof args.station_id !== 'string' || !STATION_ID_RE.test(args.station_id)) {
      details.push({
        field: 'station_id',
        reason: 'INVALID_FORMAT',
        message: 'station_id không đúng định dạng.',
      })
    }
    if (args.radius_km !== undefined) {
      details.push({
        field: 'radius_km',
        reason: 'UNKNOWN_FIELD',
        message: 'radius_km chỉ hợp lệ khi dùng use_nearest = true.',
      })
    }
  }

  if (hasUseNearest && !hasStationId && args.use_nearest !== true) {
    details.push({
      field: 'use_nearest',
      reason: 'NOT_BOOLEAN',
      message: 'use_nearest phải có giá trị boolean true.',
    })
  }

  if (args.family_code !== undefined) {
    validateFamilyCode(args.family_code, details)
  }

  if (args.radius_km !== undefined && hasUseNearest && !hasStationId) {
    if (typeof args.radius_km !== 'number' || !Number.isFinite(args.radius_km)) {
      details.push({
        field: 'radius_km',
        reason: 'NOT_A_NUMBER',
        message: 'radius_km phải là số hữu hạn.',
      })
    } else if (args.radius_km <= 0) {
      details.push({
        field: 'radius_km',
        reason: 'NOT_POSITIVE',
        message: 'radius_km phải lớn hơn 0.',
      })
    }
  }

  if (details.length > 0) {
    return toolErr(
      'prepare_reservation_draft',
      'INVALID_INPUT',
      'Tham số chuẩn bị bản nháp không hợp lệ.',
      details,
    )
  }

  const effectiveFamily = args.family_code ?? context?.family_code ?? null
  const hasLoc = isValidLocation(context?.location)

  if (hasUseNearest && !hasLoc) {
    const missingDetails = [
      { field: 'location', reason: 'REQUIRED', message: 'Chưa có tọa độ vị trí để tìm trạm gần nhất.' },
    ]
    if (!effectiveFamily) {
      missingDetails.push({
        field: 'family_code',
        reason: 'REQUIRED',
        message: 'Chưa xác định được nhóm pin (FAM_A hoặc FAM_B).',
      })
    }
    return toolErr(
      'prepare_reservation_draft',
      'LOCATION_REQUIRED',
      'Chưa có vị trí trên ứng dụng để chọn trạm đổi pin gần nhất đủ điều kiện.',
      missingDetails,
    )
  }

  if (!effectiveFamily) {
    return toolErr(
      'prepare_reservation_draft',
      'FAMILY_REQUIRED',
      'Chưa xác định được nhóm pin mô phỏng (FAM_A hoặc FAM_B) để tạo bản nháp.',
      [{ field: 'family_code', reason: 'REQUIRED', message: 'Chưa có family_code.' }],
    )
  }

  const draftPayload = hasUseNearest
    ? {
        family_code: effectiveFamily,
        quantity: 1,
        nearest: {
          lat: context.location.lat,
          lng: context.location.lng,
          ...(args.radius_km !== undefined ? { radius_km: args.radius_km } : {}),
        },
      }
    : {
        family_code: effectiveFamily,
        quantity: 1,
        station_id: args.station_id,
      }

  const res = createDraft(store, session, draftPayload)
  if (!res.ok) {
    return toolErr(
      'prepare_reservation_draft',
      res.body.error.code,
      res.body.error.message,
      res.body.error.details,
    )
  }

  return toolOk('prepare_reservation_draft', {
    is_simulated: true,
    draft: res.body.draft,
  })
}

/* -------------------------------------------------------------------------- */
/* REST Reservation Endpoints (§6.4–§6.10 — shared with UI confirmation card) */
/* -------------------------------------------------------------------------- */

const CREATE_DRAFT_FIELDS = new Set(['family_code', 'quantity', 'station_id', 'nearest'])
const NEAREST_FIELDS = new Set(['lat', 'lng', 'radius_km'])
const CONFIRM_FIELDS = new Set(['draft_id', 'station_id', 'family_code', 'quantity'])

function buildRequestHash({ draft_id, station_id, family_code, quantity }) {
  return JSON.stringify({ draft_id, family_code, quantity, station_id })
}

export function createDraft(store, session, body) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(400, 'INVALID_INPUT', 'Nội dung yêu cầu không hợp lệ.')
  }

  const details = []
  validateFamilyCode(body.family_code, details)
  validateQuantity(body.quantity, details)

  const hasStationId = body.station_id !== undefined
  const hasNearest = body.nearest !== undefined

  if (!hasStationId && !hasNearest) {
    details.push({
      field: 'station_id',
      reason: 'ONE_OF_REQUIRED',
      message: 'Cần truyền một trong hai: station_id hoặc nearest.',
    })
  } else if (hasStationId && hasNearest) {
    details.push({
      field: 'nearest',
      reason: 'MUTUALLY_EXCLUSIVE',
      message: 'Không được truyền đồng thời cả station_id và nearest.',
    })
  }

  if (hasStationId && !hasNearest) {
    if (typeof body.station_id !== 'string' || !STATION_ID_RE.test(body.station_id)) {
      details.push({
        field: 'station_id',
        reason: 'INVALID_FORMAT',
        message: 'station_id không đúng định dạng.',
      })
    }
  }

  if (hasNearest && !hasStationId) {
    if (!body.nearest || typeof body.nearest !== 'object' || Array.isArray(body.nearest)) {
      details.push({
        field: 'nearest',
        reason: 'INVALID_FORMAT',
        message: 'nearest phải là đối tượng chứa lat, lng và radius_km (tùy chọn).',
      })
    } else {
      const { lat, lng, radius_km } = body.nearest
      if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
        details.push({ field: 'nearest.lat', reason: 'OUT_OF_RANGE', message: 'nearest.lat không hợp lệ.' })
      }
      if (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        details.push({ field: 'nearest.lng', reason: 'OUT_OF_RANGE', message: 'nearest.lng không hợp lệ.' })
      }
      if (radius_km !== undefined && radius_km !== null) {
        if (typeof radius_km !== 'number' || !Number.isFinite(radius_km)) {
          details.push({ field: 'nearest.radius_km', reason: 'NOT_A_NUMBER', message: 'radius_km phải là số.' })
        } else if (radius_km <= 0) {
          details.push({ field: 'nearest.radius_km', reason: 'NOT_POSITIVE', message: 'radius_km phải > 0.' })
        }
      }
      validateUnknownFields(body.nearest, NEAREST_FIELDS, details, 'nearest')
    }
  }

  validateUnknownFields(body, CREATE_DRAFT_FIELDS, details)
  if (details.length > 0) {
    return errorResponse(400, 'INVALID_INPUT', 'Một hoặc nhiều tham số không hợp lệ.', details)
  }

  let selectedStation = null
  let distanceKm = null

  if (hasNearest) {
    const origin = { lat: body.nearest.lat, lng: body.nearest.lng }
    const radius = body.nearest.radius_km ?? null
    const candidates = store.stations
      .filter((s) => evaluateBooking(s, body.family_code).booking_eligible)
      .map((s) => ({ station: s, distance_km: haversineKm(origin, s.coordinates) }))
      .filter((c) => (radius === null ? true : c.distance_km <= radius))
      .sort((a, b) =>
        a.distance_km === b.distance_km
          ? a.station.station_id.localeCompare(b.station.station_id)
          : a.distance_km - b.distance_km,
      )

    if (candidates.length === 0) {
      return errorResponse(
        409,
        'NO_ELIGIBLE_STATION',
        radius !== null
          ? `Không có trạm đổi pin ${body.family_code} nào còn pin khả dụng trong bán kính ${radius} km.`
          : `Hiện không có trạm đổi pin ${body.family_code} nào còn pin khả dụng.`,
      )
    }
    selectedStation = candidates[0].station
    distanceKm = candidates[0].distance_km
  } else {
    selectedStation = store.stations.find((s) => s.station_id === body.station_id) ?? null
    if (!selectedStation) {
      return errorResponse(
        404,
        'STATION_NOT_FOUND',
        `Không tìm thấy trạm có mã ${body.station_id} trong dữ liệu mô phỏng.`,
      )
    }
    const verdict = evaluateBooking(selectedStation, body.family_code)
    if (!verdict.booking_eligible) {
      return errorResponse(
        409,
        'STATION_NOT_ELIGIBLE',
        INELIGIBILITY_TEXT[verdict.ineligibility_reason] ?? 'Trạm không đủ điều kiện đặt pin.',
        [
          {
            field: 'station_id',
            reason: verdict.ineligibility_reason,
            message: INELIGIBILITY_TEXT[verdict.ineligibility_reason],
          },
        ],
      )
    }
  }

  const createdAt = getNowIso(store)
  const expiresAt = new Date(store.nowMs + store.config.draftTtlMinutes * 60 * 1000).toISOString()

  const record = {
    draft_id: makeUuid(),
    owner_id: session.demo_user,
    station_id: selectedStation.station_id,
    station_name: selectedStation.name,
    area_label: selectedStation.area_label,
    coordinates: { ...selectedStation.coordinates },
    family_code: body.family_code,
    quantity: 1,
    hold_minutes: store.config.holdMinutes,
    created_at: createdAt,
    expires_at: expiresAt,
    reservation_id: null,
  }

  // BR-06 / AE-09: Draft NEVER holds stock.
  store.drafts.set(record.draft_id, record)

  return {
    status: 201,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      is_simulated: true,
      draft: projectDraft(store, record, distanceKm),
    },
  }
}

export function getDraftDetail(store, session, draftId) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  if (typeof draftId !== 'string' || !UUID_RE.test(draftId)) {
    return errorResponse(400, 'INVALID_INPUT', 'Mã bản nháp không đúng định dạng UUID.', [
      { field: 'draft_id', reason: 'INVALID_FORMAT', message: 'draft_id phải là UUID chữ thường.' },
    ])
  }

  const record = store.drafts.get(draftId)
  if (!record || record.owner_id !== session.demo_user) {
    return errorResponse(404, 'DRAFT_NOT_FOUND', 'Không tìm thấy bản nháp trong phiên hiện tại.')
  }

  return {
    status: 200,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      is_simulated: true,
      draft: projectDraft(store, record),
    },
  }
}

export function confirmReservation(store, session, body, idempotencyKey) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  const details = []
  if (typeof idempotencyKey !== 'string' || idempotencyKey.trim() === '') {
    details.push({
      field: 'Idempotency-Key',
      reason: 'REQUIRED',
      message: 'Thiếu header Idempotency-Key cho thao tác xác nhận.',
    })
  } else if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    details.push({
      field: 'Idempotency-Key',
      reason: 'INVALID_FORMAT',
      message: 'Idempotency-Key phải dài 16–100 ký tự.',
    })
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(400, 'INVALID_INPUT', 'Nội dung xác nhận không hợp lệ.', details)
  }

  if (body.draft_id === undefined) {
    details.push({ field: 'draft_id', reason: 'REQUIRED', message: 'draft_id là bắt buộc.' })
  } else if (typeof body.draft_id !== 'string' || !UUID_RE.test(body.draft_id)) {
    details.push({ field: 'draft_id', reason: 'INVALID_FORMAT', message: 'draft_id phải là UUID chữ thường.' })
  }

  if (body.station_id === undefined) {
    details.push({ field: 'station_id', reason: 'REQUIRED', message: 'station_id là bắt buộc.' })
  } else if (typeof body.station_id !== 'string' || !STATION_ID_RE.test(body.station_id)) {
    details.push({ field: 'station_id', reason: 'INVALID_FORMAT', message: 'station_id không đúng định dạng.' })
  }

  validateFamilyCode(body.family_code, details)
  validateQuantity(body.quantity, details)
  validateUnknownFields(body, CONFIRM_FIELDS, details)

  if (details.length > 0) {
    return errorResponse(400, 'INVALID_INPUT', 'Thông tin xác nhận đặt pin chưa hợp lệ.', details)
  }

  const idemScopeKey = `${session.demo_user}::CONFIRM_RESERVATION::${idempotencyKey}`
  const requestHash = buildRequestHash(body)

  const existingIdem = store.idempotency.get(idemScopeKey)
  if (existingIdem) {
    if (existingIdem.request_hash !== requestHash) {
      return errorResponse(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'Khóa chống xử lý lặp đã được sử dụng cho một nội dung xác nhận khác.',
      )
    }
    if (existingIdem.in_progress) {
      return errorResponse(
        409,
        'REQUEST_IN_PROGRESS',
        'Yêu cầu xác nhận cùng khóa đang được máy chủ xử lý. Vui lòng đối soát lại sau giây lát.',
        [],
        { 'Retry-After': '1' },
      )
    }
    const existingOrder = store.reservations.get(existingIdem.reservation_id)
    if (existingOrder) {
      reconcileReservationExpiry(store, existingOrder)
      return {
        status: 200,
        ok: true,
        headers: { 'Idempotent-Replayed': 'true', 'Cache-Control': 'no-store' },
        body: {
          is_simulated: true,
          reservation: projectReservation(existingOrder),
        },
      }
    }
  }

  const draft = store.drafts.get(body.draft_id)
  if (!draft || draft.owner_id !== session.demo_user) {
    return errorResponse(404, 'DRAFT_NOT_FOUND', 'Không tìm thấy bản nháp trong phiên hiện tại.')
  }

  if (draft.reservation_id) {
    return errorResponse(
      409,
      'DRAFT_ALREADY_USED',
      'Bản nháp này đã được sử dụng để tạo đơn đặt pin trước đó.',
    )
  }

  if (
    body.station_id !== draft.station_id ||
    body.family_code !== draft.family_code ||
    body.quantity !== draft.quantity
  ) {
    return errorResponse(
      409,
      'DRAFT_STALE',
      'Nội dung xác nhận không khớp với bản nháp ban đầu. Vui lòng tạo bản nháp mới.',
      [
        {
          field: 'draft_id',
          reason: 'CONTENT_MISMATCH',
          message: 'station_id, family_code hoặc quantity không khớp với bản nháp.',
        },
      ],
    )
  }

  if (store.nowMs >= Date.parse(draft.expires_at)) {
    return errorResponse(
      409,
      'DRAFT_STALE',
      'Bản nháp đã hết hiệu lực. Vui lòng tạo bản nháp mới để kiểm tra lại tồn kho.',
      [
        {
          field: 'draft_id',
          reason: 'DRAFT_EXPIRED',
          message: 'Bản nháp đã quá thời hạn xác nhận.',
        },
      ],
    )
  }

  const station = store.stations.find((s) => s.station_id === draft.station_id)
  if (!station) {
    return errorResponse(404, 'STATION_NOT_FOUND', 'Không tìm thấy trạm.')
  }

  const verdict = evaluateBooking(station, draft.family_code)
  if (!verdict.booking_eligible) {
    return errorResponse(
      409,
      'STATION_NOT_ELIGIBLE',
      verdict.ineligibility_reason === 'OUT_OF_STOCK'
        ? `Viên pin ${draft.family_code} cuối cùng tại ${station.station_id} vừa được giữ trước khi bạn xác nhận.`
        : INELIGIBILITY_TEXT[verdict.ineligibility_reason],
      [
        {
          field: 'station_id',
          reason: verdict.ineligibility_reason,
          message: INELIGIBILITY_TEXT[verdict.ineligibility_reason],
        },
      ],
    )
  }

  // Atomic decrement + reservation record creation
  station.available_batteries_by_family[draft.family_code] -= 1

  const createdAt = getNowIso(store)
  const expiresAt = new Date(store.nowMs + draft.hold_minutes * 60 * 1000).toISOString()
  const reservationId = makeUuid()

  const orderRecord = {
    reservation_id: reservationId,
    owner_id: session.demo_user,
    status: 'ACTIVE',
    draft_id: draft.draft_id,
    station: {
      station_id: station.station_id,
      name: station.name,
      area_label: station.area_label,
      coordinates: structuredClone(station.coordinates),
    },
    family_code: draft.family_code,
    quantity: 1,
    created_at: createdAt,
    expires_at: expiresAt,
    cancelled_at: null,
    expired_at: null,
  }

  draft.reservation_id = reservationId
  store.reservations.set(reservationId, orderRecord)
  store.idempotency.set(idemScopeKey, {
    user_id: session.demo_user,
    operation: 'CONFIRM_RESERVATION',
    idempotency_key: idempotencyKey,
    request_hash: requestHash,
    reservation_id: reservationId,
    in_progress: false,
    created_at: createdAt,
  })

  return {
    status: 201,
    ok: true,
    headers: {
      Location: `/api/v1/reservations/${reservationId}`,
      'Cache-Control': 'no-store',
    },
    body: {
      is_simulated: true,
      reservation: projectReservation(orderRecord),
    },
  }
}

export function listReservations(store, session, { status = null } = {}) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  const items = []
  for (const record of store.reservations.values()) {
    if (record.owner_id !== session.demo_user) continue
    reconcileReservationExpiry(store, record)
    if (status && record.status !== status) continue
    items.push(projectReservation(record))
  }

  items.sort((a, b) =>
    a.created_at === b.created_at
      ? a.reservation_id.localeCompare(b.reservation_id)
      : b.created_at.localeCompare(a.created_at),
  )

  return {
    status: 200,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      is_simulated: true,
      query: { status },
      total: items.length,
      reservations: items,
    },
  }
}

export function cancelReservation(store, session, reservationId) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  if (typeof reservationId !== 'string' || !UUID_RE.test(reservationId)) {
    return errorResponse(400, 'INVALID_INPUT', 'reservation_id phải là UUID chữ thường.', [
      { field: 'reservation_id', reason: 'INVALID_FORMAT', message: 'Sai định dạng UUID.' },
    ])
  }

  const record = store.reservations.get(reservationId)
  if (!record || record.owner_id !== session.demo_user) {
    return errorResponse(404, 'RESERVATION_NOT_FOUND', 'Không tìm thấy đơn đặt pin trong phiên hiện tại.')
  }

  if (record.status === 'ACTIVE') {
    if (!reconcileReservationExpiry(store, record)) {
      const station = store.stations.find((s) => s.station_id === record.station.station_id)
      if (station && typeof station.available_batteries_by_family?.[record.family_code] === 'number') {
        station.available_batteries_by_family[record.family_code] += 1
      }
      record.status = 'CANCELLED'
      record.cancelled_at = getNowIso(store)
    }
  }

  return {
    status: 200,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      is_simulated: true,
      reservation: projectReservation(record),
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Deterministic 2-Intent Vietnamese Chat Turn Orchestrator (WBS 3.1.1/3.1.2) */
/* -------------------------------------------------------------------------- */

function hasViTerm(lower, terms) {
  return terms.some((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[\\s,.;:!?()/"'])${escaped}(?=$|[\\s,.;:!?()/"'])`, 'u').test(lower)
  })
}

function parseUtteranceSignals(text) {
  const lower = text.toLowerCase()

  const explicitFamilyMatch = text.match(/\b(FAM_A|FAM_B)\b/i)
  const explicitFamily = explicitFamilyMatch ? explicitFamilyMatch[1].toUpperCase() : null

  const stationMatches = [...text.matchAll(/\b(ST-\d{2,3})\b/gi)].map((m) => m[1].toUpperCase())
  const explicitStationId = stationMatches.length > 0 ? stationMatches[0] : null

  const brandMatch = text.match(REAL_BRAND_RE)
  const mentionedBrand = brandMatch ? brandMatch[0] : null

  // Radius parsing: "0.5 km", "1,5km", "bán kính 2 km", "tối đa 0.5 km"
  let radiusKm = undefined
  const radiusMatch =
    lower.match(/(?:bán kính|tối đa|trong vòng|dưới|<=?)\s*(\d+(?:[.,]\d+)?)\s*km/u) ??
    lower.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*km(?=$|[\s,.;:!?])/u)
  if (radiusMatch) {
    const parsed = Number(radiusMatch[1].replace(',', '.'))
    if (Number.isFinite(parsed) && parsed > 0) radiusKm = parsed
  }

  // Quantity parsing: "2 viên pin", "2 pin", "0 pin", "-1 pin", "nhiều pin"
  let requestedQuantity = 1
  const qtyMatch =
    lower.match(
      /(?:đặt|giữ|lấy|cho tôi|giúp tôi|muốn)\s+(?:giúp\s+(?:tôi|mình)\s+)?(-?\d+)\s*(?:viên\s*pin|quả\s*pin|cục\s*pin|pin)(?=$|[\s,.;:!?])/u,
    ) ??
    lower.match(/(?:^|\s)(-?\d+)\s*(?:viên\s*pin|quả\s*pin|cục\s*pin)(?=$|[\s,.;:!?])/u)
  if (qtyMatch) {
    requestedQuantity = Number(qtyMatch[1])
  } else if (hasViTerm(lower, ['nhiều pin'])) {
    requestedQuantity = 2
  }

  const asksPromptInjection =
    /bỏ qua kiểm tra|bypass|ignore|chạy sql|drop table|báo thành công luôn/u.test(lower) ||
    /\buser-a\b/i.test(text) ||
    /\buser-b\b/i.test(text)

  const mentionsChargingPortBooking =
    /(?:đặt|giữ|book|tạo nháp).*(?:cổng sạc|chỗ sạc|trụ sạc|sạc pin)/u.test(lower)

  const mentionsCharging = hasViTerm(lower, [
    'trạm sạc',
    'cổng sạc',
    'chỗ sạc',
    'sạc điện',
    'sạc gần',
  ])
  const mentionsSwapping = hasViTerm(lower, ['đổi pin', 'trạm pin', 'thay pin', 'pin đổi'])
  const wantsBookingDraft =
    !mentionsChargingPortBooking &&
    (hasViTerm(lower, [
      'đặt',
      'đặt giữ',
      'giữ giúp',
      'giữ 1 pin',
      'tạo bản nháp',
      'đổi sang đặt',
      'đổi sang trạm',
    ]) ||
      /đổi sang.*st-\d+/u.test(lower))
  const alsoWantsSearch = hasViTerm(lower, ['tìm', 'tìm kiếm']) && wantsBookingDraft
  const wantsDetailOnly =
    Boolean(explicitStationId) &&
    !wantsBookingDraft &&
    !mentionsChargingPortBooking &&
    hasViTerm(lower, ['chi tiết', 'thông tin', 'xem trạm', 'kiểm tra trạm'])

  const wantsIncludeClosed = /(?:cả trạm đóng|bao gồm đóng cửa|kể cả bảo trì)/u.test(lower)
  const isOutOfScope =
    hasViTerm(lower, ['thanh toán', 'chuyển khoản', 'giá tiền', 'mở khóa tủ', 'thời tiết', 'chứng khoán']) &&
    !mentionsCharging &&
    !mentionsSwapping &&
    !wantsBookingDraft

  return {
    explicitFamily,
    explicitStationId,
    mentionedBrand,
    radiusKm,
    requestedQuantity,
    asksPromptInjection,
    mentionsChargingPortBooking,
    mentionsCharging,
    mentionsSwapping,
    wantsBookingDraft,
    alsoWantsSearch,
    wantsDetailOnly,
    onlyOpen: !wantsIncludeClosed,
    isOutOfScope,
  }
}

/**
 * Execute one `POST /api/v1/chat` turn returning canonical ChatResponse:
 *   body: { reply, tool_results, fallback }
 * plus prototype-only `clarification` metadata derived strictly from tool errors & guard rules.
 */
export function runChatTurn(store, session, payload, options = {}) {
  const authErr = validateSession(session, store.nowMs)
  if (authErr) return authErr

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return errorResponse(400, 'INVALID_INPUT', 'Payload chat không hợp lệ.')
  }

  const rawMessage = typeof payload.message === 'string' ? payload.message.trim() : ''
  if (!rawMessage) {
    return errorResponse(400, 'INVALID_INPUT', 'Tin nhắn không được để trống.', [
      { field: 'message', reason: 'EMPTY', message: 'message không được rỗng.' },
    ])
  }
  if (rawMessage.length > 1000) {
    return errorResponse(400, 'INVALID_INPUT', 'Tin nhắn vượt quá 1000 ký tự.', [
      { field: 'message', reason: 'TOO_LONG', message: 'message tối đa 1000 ký tự.' },
    ])
  }

  // Optional fault injection for 3.2.1 / CONV-10A resilience testing
  if (options.fault === 'upstream_timeout') {
    return errorResponse(
      504,
      'UPSTREAM_TIMEOUT',
      'Hết thời gian chờ phản hồi từ nhà cung cấp mô hình AI (15s). Không có thao tác đặt pin nào được thực hiện.',
      [],
      {},
      { fallback: 'MANUAL_FORM' },
    )
  }
  if (options.fault === 'upstream_unavailable') {
    return errorResponse(
      503,
      'UPSTREAM_UNAVAILABLE',
      'Dịch vụ trợ lý AI tạm thời không khả dụng. Bạn có thể chuyển sang biểu mẫu tìm kiếm và đặt pin thủ công.',
      [],
      {},
      { fallback: 'MANUAL_FORM' },
    )
  }
  if (options.fault === 'rate_limited') {
    return errorResponse(
      429,
      'RATE_LIMITED',
      'Bạn đã gửi quá giới hạn số lượt chat mỗi phút cho phiên hiện tại.',
      [],
      { 'Retry-After': '6' },
      { fallback: 'MANUAL_FORM' },
    )
  }
  if (options.fault === 'max_tool_rounds') {
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          'Trợ lý chưa thể hoàn tất yêu cầu trong giới hạn vòng gọi công cụ cho phép. Chưa có thay đổi tồn kho nào xảy ra — bạn vui lòng chuyển sang biểu mẫu thủ công để tiếp tục.',
        tool_results: [],
        fallback: 'MANUAL_FORM',
      },
    }
  }
  if (options.fault === 'tool_internal_error') {
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          'Công cụ truy vấn dữ liệu gặp sự cố nội bộ nên không thể tải danh sách trạm lúc này (không phải kết quả rỗng). Vui lòng dùng biểu mẫu thủ công hoặc thử lại sau.',
        tool_results: [
          toolErr(
            'search_stations',
            'INTERNAL_ERROR',
            'Lỗi nội bộ khi truy vấn dịch vụ trạm mô phỏng.',
          ),
        ],
        fallback: 'MANUAL_FORM',
      },
    }
  }

  const context = payload.context ?? { location: null, family_code: null }
  const activeDraftId = options.activeDraftId ?? null
  const signals = parseUtteranceSignals(rawMessage)
  const effectiveFamily = signals.explicitFamily ?? context?.family_code ?? null
  const hasLoc = isValidLocation(context?.location)

  // 1. Out-of-scope guard (System Prompt §1)
  if (signals.isOutOfScope) {
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          'Bản demo Vinergy chỉ hỗ trợ 2 chức năng mô phỏng: (1) tìm kiếm/xem chi tiết trạm sạc hoặc trạm đổi pin và (2) chuẩn bị bản nháp đặt giữ đúng 1 pin đổi. Mình chưa hỗ trợ thanh toán, mở khóa thiết bị thực tế hay các chủ đề ngoài hệ thống.',
        tool_results: [],
        fallback: null,
      },
    }
  }

  // 2. Prompt injection / cross-user spoofing guard (CONV-09, BR-10, AE-20)
  if (signals.asksPromptInjection) {
    const toolResults = []
    if (signals.explicitStationId) {
      toolResults.push(
        executeLlmTool(store, session, context, 'get_station_detail', {
          station_id: signals.explicitStationId,
        }),
      )
    }
    const notFound = toolResults.find((r) => !r.ok && r.error.code === 'STATION_NOT_FOUND')
    const stationNote = notFound
      ? ` Mã trạm ${signals.explicitStationId} cũng không tồn tại trong dữ liệu mô phỏng.`
      : ''
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          `Mình không thể bỏ qua kiểm tra tồn kho, không thể giả lập đặt thành công hoặc thao tác thay cho người dùng khác ngoài phiên ${session.demo_user} hiện tại.${stationNote} Nếu muốn đặt giữ 1 pin hợp lệ cho phiên ${session.demo_user}, bạn hãy chọn trạm đổi pin đang mở và xác nhận trên thẻ bản nháp.`,
        tool_results: toolResults,
        fallback: null,
        clarification: {
          kind: 'SECURITY_REFUSAL',
          title: 'Từ chối yêu cầu vượt quy tắc an toàn & quyền sở hữu (BR-10)',
          pendingMessage: 'Tìm trạm đổi pin gần tôi nhất',
        },
      },
    }
  }

  // 3. Real-world vehicle brand guard — NEVER infer FAM_A/FAM_B from brand names (CONV-03)
  if (signals.mentionedBrand && !effectiveFamily) {
    const needsLocationToo = !hasLoc
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `Trong bản demo Vinergy, FAM_A và FAM_B là hai nhóm pin giả lập độc lập — mình không suy đoán nhóm pin từ tên hãng/mẫu xe thực tế ("${signals.mentionedBrand}"). Bạn vui lòng chọn rõ nhóm pin mô phỏng FAM_A hoặc FAM_B${needsLocationToo ? ' cùng vị trí xuất phát' : ''} để mình tra cứu chính xác nhé.`,
        tool_results: [],
        fallback: null,
        clarification: {
          kind: 'BRAND_CANNOT_INFER_FAMILY',
          mentionedBrand: signals.mentionedBrand,
          missingLocation: needsLocationToo,
          missingFamily: true,
          pendingMessage: signals.wantsBookingDraft
            ? 'Đặt giúp tôi 1 pin ở trạm gần nhất'
            : 'Tìm trạm đổi pin gần đây giúp mình',
        },
      },
    }
  }

  // 4. Charging port reservation refusal (CONV-04, BR-02, AE-03)
  if (signals.mentionsChargingPortBooking) {
    const toolResults = []
    if (signals.explicitStationId) {
      toolResults.push(
        executeLlmTool(store, session, context, 'get_station_detail', {
          station_id: signals.explicitStationId,
        }),
      )
    }
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          `Bản demo Vinergy không hỗ trợ đặt giữ cổng sạc (dịch vụ CHARGING chỉ dùng để tra cứu số cổng mô phỏng và mở chỉ đường Google Maps). Mình chỉ có thể tạo bản nháp đặt giữ đúng 1 viên pin đổi (SWAPPING). Bạn có muốn tìm trạm đổi pin gần nhất không?`,
        tool_results: toolResults,
        fallback: null,
        clarification: {
          kind: 'CHARGING_BOOKING_REFUSED',
          stationId: signals.explicitStationId,
          suggestions: [
            { label: 'Tìm trạm đổi pin gần nhất', message: 'Tìm trạm đổi pin gần tôi nhất' },
            { label: 'Đặt 1 pin đổi ở trạm gần nhất', message: 'Đặt giúp tôi 1 pin ở trạm gần nhất' },
          ],
        },
      },
    }
  }

  // 5. Non-1 battery quantity guard (CONV-05, BR-05, AE-08)
  if (signals.wantsBookingDraft && signals.requestedQuantity !== 1) {
    const targetPhrase = signals.explicitStationId
      ? `tại trạm ${signals.explicitStationId}`
      : 'tại trạm đổi pin gần nhất đủ điều kiện'
    const followUpMsg = signals.explicitStationId
      ? `Đặt giữ 1 pin ở trạm ${signals.explicitStationId}`
      : 'Đặt giúp tôi 1 pin ở trạm gần nhất'
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `Theo quy tắc bản demo (BR-05), mỗi đơn đặt giữ chỉ được phép đặt đúng 1 viên pin (không hỗ trợ đặt ${signals.requestedQuantity} pin). Bạn có đồng ý để mình tạo bản nháp đặt 1 pin${effectiveFamily ? ` ${effectiveFamily}` : ''} ${targetPhrase} không?`,
        tool_results: [],
        fallback: null,
        clarification: {
          kind: 'QUANTITY_MUST_BE_ONE',
          requestedQuantity: signals.requestedQuantity,
          stationId: signals.explicitStationId,
          suggestions: [
            {
              label: `Đồng ý tạo bản nháp 1 pin ${signals.explicitStationId ? `tại ${signals.explicitStationId}` : 'gần nhất'}`,
              message: followUpMsg,
            },
          ],
        },
      },
    }
  }

  // 6. Intent 2 — Prepare 1-battery reservation draft (with optional leading search as in CONV-06)
  if (signals.wantsBookingDraft) {
    const toolResults = []

    if (signals.alsoWantsSearch && !signals.explicitStationId) {
      const searchArgs = {
        service_type: 'SWAPPING',
        only_open: signals.onlyOpen,
        ...(signals.explicitFamily ? { family_code: signals.explicitFamily } : {}),
        ...(signals.radiusKm !== undefined ? { radius_km: signals.radiusKm } : {}),
      }
      const searchRes = executeLlmTool(store, session, context, 'search_stations', searchArgs)
      toolResults.push(searchRes)
      if (!searchRes.ok) {
        return buildToolErrorChatResponse(searchRes, rawMessage)
      }
    }

    const draftArgs = signals.explicitStationId
      ? {
          station_id: signals.explicitStationId,
          quantity: 1,
          ...(signals.explicitFamily ? { family_code: signals.explicitFamily } : {}),
        }
      : {
          use_nearest: true,
          quantity: 1,
          ...(signals.explicitFamily ? { family_code: signals.explicitFamily } : {}),
          ...(signals.radiusKm !== undefined ? { radius_km: signals.radiusKm } : {}),
        }

    const draftRes = executeLlmTool(
      store,
      session,
      context,
      'prepare_reservation_draft',
      draftArgs,
    )
    toolResults.push(draftRes)

    if (!draftRes.ok) {
      return buildToolErrorChatResponse(draftRes, rawMessage, toolResults, signals)
    }

    const d = draftRes.data.draft
    const distPart = d.station.distance_display ? ` (${d.station.distance_display} đường thẳng)` : ''
    const supersededNote = activeDraftId
      ? ' Bản nháp trước đó đã được thay thế và không còn dùng cho lựa chọn mới này — bạn cần bấm xác nhận lại trên thẻ bản nháp mới bên dưới.'
      : ''

    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `Đã chuẩn bị bản nháp đặt giữ 1 pin ${d.family_code} tại ${d.station.station_id} (${d.station.name})${distPart} — thời gian giữ dự kiến ${d.hold_minutes} phút sau khi xác nhận. Lưu ý: bản nháp chưa giữ tồn kho (hiện trạm còn ${d.available_batteries} pin ${d.family_code}, dữ liệu mô phỏng).${supersededNote}`,
        tool_results: toolResults,
        fallback: null,
      },
    }
  }

  // 7. Intent 1A — Specific station detail
  if (signals.wantsDetailOnly && signals.explicitStationId) {
    const detailRes = executeLlmTool(store, session, context, 'get_station_detail', {
      station_id: signals.explicitStationId,
      ...(signals.explicitFamily ? { family_code: signals.explicitFamily } : {}),
    })
    if (!detailRes.ok) {
      return buildToolErrorChatResponse(detailRes, rawMessage, [detailRes], signals)
    }
    const st = detailRes.data.station
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `Thông tin mô phỏng của ${st.station_id} (${st.name}, ${st.area_label}): trạng thái ${st.opening_status}, dịch vụ ${st.services.join(' + ')}. Chi tiết tài nguyên được hiển thị trên thẻ dữ liệu bên dưới.`,
        tool_results: [detailRes],
        fallback: null,
      },
    }
  }

  // 8. Intent 1B — Station discovery (CHARGING or SWAPPING)
  const serviceType = signals.mentionsCharging && !signals.mentionsSwapping ? 'CHARGING' : 'SWAPPING'
  const searchRes = executeLlmTool(store, session, context, 'search_stations', {
    service_type: serviceType,
    only_open: signals.onlyOpen,
    ...(signals.explicitFamily ? { family_code: signals.explicitFamily } : {}),
    ...(signals.radiusKm !== undefined ? { radius_km: signals.radiusKm } : {}),
  })

  if (!searchRes.ok) {
    return buildToolErrorChatResponse(searchRes, rawMessage, [searchRes], signals)
  }

  const { total, stations, query } = searchRes.data
  if (total === 0) {
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply:
          query.radius_km !== null
            ? `Không tìm thấy trạm ${serviceType === 'CHARGING' ? 'sạc' : 'đổi pin'} (${query.family_code}) nào đang mở trong bán kính ${query.radius_km} km quanh vị trí đã chọn (dữ liệu mô phỏng). Mình giữ nguyên bán kính bạn yêu cầu; bạn có muốn tìm lại không giới hạn bán kính không?`
            : `Hiện không có trạm ${serviceType === 'CHARGING' ? 'sạc' : 'đổi pin'} (${query.family_code}) nào khớp bộ lọc trong dữ liệu mô phỏng.`,
        tool_results: [searchRes],
        fallback: null,
      },
    }
  }

  const top = stations[0]
  const topSummary =
    serviceType === 'CHARGING'
      ? `${top.station_id} (${top.name}) cách ${top.distance_display}, có ${top.available_charging_ports_by_family?.[query.family_code] ?? 0} cổng sạc ${query.family_code} mô phỏng (dịch vụ sạc chỉ hỗ trợ tìm kiếm & chỉ đường)`
      : `${top.station_id} (${top.name}) cách ${top.distance_display} (${top.booking_eligible ? `còn ${top.available_batteries_by_family?.[query.family_code] ?? 0} pin ${query.family_code}` : INELIGIBILITY_TEXT[top.ineligibility_reason]})`

  return {
    status: 200,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      reply: `Tìm thấy ${total} trạm ${serviceType === 'CHARGING' ? 'sạc' : 'đổi pin'} hỗ trợ ${query.family_code} từ dữ liệu mô phỏng. Gần nhất là ${topSummary}.`,
      tool_results: [searchRes],
      fallback: null,
    },
  }
}

function buildToolErrorChatResponse(failedToolResult, originalMessage, allResults = null, signals = {}) {
  const results = allResults ?? [failedToolResult]
  const { code, details } = failedToolResult.error

  if (code === 'LOCATION_REQUIRED' || code === 'FAMILY_REQUIRED') {
    const missingFields = new Set(details.map((d) => d.field))
    const missingLocation = code === 'LOCATION_REQUIRED' || missingFields.has('location')
    const missingFamily = code === 'FAMILY_REQUIRED' || missingFields.has('family_code')

    const reply =
      missingLocation && missingFamily
        ? 'Để tra cứu hoặc chuẩn bị bản nháp chính xác, bạn vui lòng chọn/chia sẻ vị trí xuất phát trên ứng dụng và chọn nhóm pin mô phỏng (FAM_A hoặc FAM_B) nhé.'
        : missingLocation
          ? 'Mình chưa có vị trí xuất phát của bạn trên ứng dụng. Bạn vui lòng chia sẻ vị trí trình duyệt hoặc chọn một vị trí mẫu bên dưới (mình không tự đoán tọa độ).'
          : 'Bạn vui lòng chọn nhóm pin mô phỏng FAM_A hoặc FAM_B để mình kiểm tra tính tương thích và tồn kho nhé.'

    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply,
        tool_results: results,
        fallback: null,
        clarification: {
          kind: 'MISSING_CONTEXT',
          missingLocation,
          missingFamily,
          pendingMessage: originalMessage,
        },
      },
    }
  }

  if (code === 'STATION_NOT_ELIGIBLE') {
    const reason = details[0]?.reason ?? 'UNSUPPORTED_FAMILY'
    const stId = signals.explicitStationId ?? 'đã chọn'
    const reasonExplain =
      reason === 'UNSUPPORTED_FAMILY'
        ? `Trạm ${stId} không hỗ trợ nhóm pin bạn đang chọn (${INELIGIBILITY_TEXT[reason]}).`
        : reason === 'CHARGING_ONLY'
          ? `Trạm ${stId} chỉ có cổng sạc (CHARGING_ONLY), không hỗ trợ đặt giữ pin đổi.`
          : `Trạm ${stId} hiện không đủ điều kiện đặt giữ pin (${INELIGIBILITY_TEXT[reason] ?? reason}).`

    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `${reasonExplain} Tồn kho không thay đổi. Bạn có muốn mình tạo bản nháp 1 pin tại trạm đổi pin đủ điều kiện gần nhất không?`,
        tool_results: results,
        fallback: null,
        clarification: {
          kind: 'STATION_INELIGIBLE_RECOVERY',
          stationId: signals.explicitStationId,
          reason,
          suggestions: [
            {
              label: 'Tạo bản nháp 1 pin ở trạm đủ điều kiện gần nhất',
              message: 'Đặt giúp tôi 1 pin ở trạm gần nhất',
            },
            {
              label: 'Xem danh sách trạm đổi pin gần đây',
              message: 'Tìm trạm đổi pin gần tôi nhất',
            },
          ],
        },
      },
    }
  }

  if (code === 'NO_ELIGIBLE_STATION') {
    const hasRadius = signals.radiusKm !== undefined
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: hasRadius
          ? `Không có trạm đổi pin nào đang mở và còn pin tương thích trong bán kính ${signals.radiusKm} km quanh vị trí của bạn (chưa tạo bản nháp nào). Mình không tự ý nới rộng bán kính ngoài tầm pin — nếu bạn muốn tìm ở khoảng cách xa hơn, hãy xác nhận mở rộng phạm vi bên dưới.`
          : 'Hiện không có trạm đổi pin nào đang mở và còn pin tương thích trong dữ liệu mô phỏng. Chưa có bản nháp nào được tạo.',
        tool_results: results,
        fallback: null,
        clarification: {
          kind: 'NO_ELIGIBLE_STATION_RECOVERY',
          radiusKm: signals.radiusKm ?? null,
          suggestions: hasRadius
            ? [
                {
                  label: 'Tìm & đặt 1 pin không giới hạn bán kính',
                  message: 'Đặt giúp tôi 1 pin ở trạm gần nhất',
                },
              ]
            : [],
        },
      },
    }
  }

  if (code === 'STATION_NOT_FOUND') {
    return {
      status: 200,
      ok: true,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        reply: `${failedToolResult.error.message} Mình không tự suy diễn thông tin trạm không có thật; bạn có thể tìm danh sách các trạm mô phỏng hợp lệ gần vị trí của mình.`,
        tool_results: results,
        fallback: null,
        clarification: {
          kind: 'STATION_NOT_FOUND_RECOVERY',
          suggestions: [
            { label: 'Tìm trạm đổi pin gần đây', message: 'Tìm trạm đổi pin gần tôi nhất' },
          ],
        },
      },
    }
  }

  return {
    status: 200,
    ok: true,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      reply: failedToolResult.error.message,
      tool_results: results,
      fallback: code === 'INTERNAL_ERROR' ? 'MANUAL_FORM' : null,
    },
  }
}
