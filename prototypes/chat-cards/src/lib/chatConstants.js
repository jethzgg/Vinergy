/**
 * Shared domain constants and pure helpers for Chat Cards UI components (WBS 3.1.2 / 3.1.5 handoff).
 * Kept free of mock API / store dependencies so production components can import directly.
 */
import fixture from '../../../../data/seed_stations_v0.json'

export const DEMO_USERS = ['USER-A', 'USER-B']
export const FAMILY_CODES = ['FAM_A', 'FAM_B']
export const FAMILIES = fixture.battery_families

export const INELIGIBILITY_TEXT = {
  CHARGING_ONLY: 'Trạm chỉ có cổng sạc — không hỗ trợ đặt giữ pin đổi',
  UNSUPPORTED_FAMILY: 'Trạm không hỗ trợ nhóm pin đang chọn',
  STATION_CLOSED: 'Trạm đang đóng cửa',
  STATION_MAINTENANCE: 'Trạm đang bảo trì',
  OUT_OF_STOCK: 'Hết pin khả dụng',
}

export const LOCATION_PRESETS = [
  {
    id: 'LOC-01',
    label: 'LOC-01 · Hai Bà Trưng (gần ST-01)',
    shortLabel: 'LOC-01 · Hai Bà Trưng',
    location: { lat: 21.005, lng: 105.8435 },
  },
  {
    id: 'NEAR-ST-02',
    label: 'Tại ST-02 · Trạm chỉ sạc (CONV-01)',
    shortLabel: 'Tại ST-02 (chỉ sạc)',
    location: { lat: 20.9958, lng: 105.8675 },
  },
  {
    id: 'NEAR-ST-05',
    label: 'Tại ST-05 · Hết pin FAM_A (CONV-06 / AE-18)',
    shortLabel: 'Tại ST-05 (hết FAM_A)',
    location: { lat: 21.0032, lng: 105.856 },
  },
  {
    id: 'LOC-02',
    label: 'LOC-02 · Hoàn Kiếm (21.0285, 105.8542)',
    shortLabel: 'LOC-02 · Hoàn Kiếm',
    location: { lat: 21.0285, lng: 105.8542 },
  },
  {
    id: 'LOC-03',
    label: 'LOC-03 · Ngoại thành (AE-05 kết quả rỗng)',
    shortLabel: 'LOC-03 · Ngoại thành',
    location: { lat: 21.2, lng: 105.2 },
  },
  {
    id: 'NONE',
    label: 'Chưa chia sẻ vị trí (null)',
    shortLabel: 'Chưa có vị trí',
    location: null,
  },
]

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
