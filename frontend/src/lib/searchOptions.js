import { origins, battery_families, stations as seedStations } from '../../../data/seed_stations_v0.json'

export const FAMILIES = battery_families
export const FAMILY_CODES = FAMILIES.map((family) => family.family_code)

const FAMILY_BY_CODE = Object.fromEntries(FAMILIES.map((f) => [f.family_code, f]))
const STATION_BY_ID = Object.fromEntries(seedStations.map((s) => [s.station_id, s]))

export function getFamilyLabel(code) {
  const meta = FAMILY_BY_CODE[code]
  return meta?.short_label || meta?.label || code || ''
}

export function getFamilyFullLabel(code) {
  const meta = FAMILY_BY_CODE[code]
  return meta?.label || code || ''
}

export function getStationName(station) {
  if (!station) return ''
  if (station.name && !/\bDemo Station\b/i.test(station.name)) return station.name
  return STATION_BY_ID[station.station_id]?.name || station.name || ''
}

export function getStationArea(station) {
  if (!station) return ''
  if (station.area_label && !/\bdemo area\b/i.test(station.area_label)) return station.area_label
  return STATION_BY_ID[station.station_id]?.area_label || station.area_label || ''
}

export const ACCOUNTS = [
  { id: 'USER-A', email: 'minh.nguyen@vinergy.vn', name: 'Nguyễn Minh' },
  { id: 'USER-B', email: 'linh.tran@vinergy.vn', name: 'Trần Linh' },
]

const ACCOUNT_BY_ID = Object.fromEntries(ACCOUNTS.map((a) => [a.id, a]))

export function getAccount(userId) {
  return ACCOUNT_BY_ID[userId] || null
}

export function getUserEmail(userId) {
  return ACCOUNT_BY_ID[userId]?.email || userId || ''
}

export const SAMPLE_ORIGINS = [
  { id: 'LOC-01', label: 'LOC-01 · Hai Bà Trưng', ...origins['LOC-01'] },
  { id: 'LOC-02', label: 'LOC-02 · Hoàn Kiếm', ...origins['LOC-02'] },
  { id: 'LOC-03', label: 'LOC-03 · ngoại thành', ...origins['LOC-03'] },
]

export const DEFAULT_FORM = {
  lat: origins['LOC-01'].lat.toFixed(4),
  lng: origins['LOC-01'].lng.toFixed(4),
  service_type: 'SWAPPING',
  family_code: 'FAM_A',
  radius_km: '2',
  only_open: true,
}