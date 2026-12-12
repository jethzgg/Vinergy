import { FAMILY_CODES } from './searchOptions.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const stationId = /^[A-Z0-9-]{1,32}$/

// Store only the original write in this tab. Restoring it never sends a request.
export function pendingConfirmations(source) {
  const attempts = new Map()
  const storageKey = user => `vinergy.${source}.pending.${user}`
  return {
    get(user) {
      if (!user || attempts.has(user)) return attempts.get(user)
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey(user)))
        const payload = saved?.payload
        if (typeof saved?.key !== 'string' || !uuid.test(saved.key) ||
            typeof payload?.draft_id !== 'string' || !uuid.test(payload.draft_id) ||
            typeof payload.station_id !== 'string' || !stationId.test(payload.station_id) ||
            !FAMILY_CODES.includes(payload.family_code) || payload.quantity !== 1 ||
            Object.keys(payload).length !== 4) return
        const draft = {
          draft_id: payload.draft_id,
          station: { station_id: payload.station_id },
          family_code: payload.family_code,
          quantity: payload.quantity,
        }
        const attempt = { draft, payload: Object.freeze(payload), key: saved.key }
        attempts.set(user, attempt)
        return attempt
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
