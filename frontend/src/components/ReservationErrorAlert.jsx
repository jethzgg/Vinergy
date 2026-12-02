import { AlertTriangle, RefreshCw, RotateCcw, Search, ShieldAlert, WifiOff } from 'lucide-react'

const ERROR_HEADINGS = {
  STATION_NOT_ELIGIBLE: 'Trạm không còn đủ điều kiện đặt pin',
  NO_ELIGIBLE_STATION: 'Không tìm thấy trạm đổi pin khả dụng',
  DRAFT_STALE: 'Bản nháp đã hết hiệu lực hoặc thay đổi',
  DRAFT_ALREADY_USED: 'Bản nháp này đã được sử dụng',
  IDEMPOTENCY_KEY_REUSED: 'Xung đột khóa chống xử lý lặp',
  REQUEST_IN_PROGRESS: 'Yêu cầu xác nhận đang được xử lý',
  SESSION_EXPIRED: 'Phiên demo đã hết hạn',
  SESSION_REQUIRED: 'Cần chọn người dùng demo để đặt pin',
  CSRF_INVALID: 'Mã bảo vệ phiên không hợp lệ',
  DRAFT_NOT_FOUND: 'Không tìm thấy bản nháp trong phiên hiện tại',
  INVALID_INPUT: 'Thông tin đặt pin chưa hợp lệ',
  INTERNAL_ERROR: 'Dịch vụ đặt pin đang gặp sự cố',
  UNKNOWN_OUTCOME: 'Chưa rõ kết quả xác nhận (mất phản hồi)',
}

export default function ReservationErrorAlert({
  error,
  retryAfter,
  busy = false,
  onRetrySameKey,
  onCreateFreshDraft,
  onFindNearest,
  onSelectDemoUser,
  onRefreshSession,
  onRetry,
}) {
  if (!error) return null

  const code = error.code ?? 'INTERNAL_ERROR'
  const reason = error.details?.[0]?.reason ?? null
  const isUnknown = code === 'UNKNOWN_OUTCOME' || code === 'REQUEST_IN_PROGRESS'
  const isAuth = code === 'SESSION_EXPIRED' || code === 'SESSION_REQUIRED'
  const isCsrf = code === 'CSRF_INVALID'
  const isStock = code === 'STATION_NOT_ELIGIBLE' || code === 'NO_ELIGIBLE_STATION'
  const isDraft =
    code === 'DRAFT_STALE' ||
    code === 'DRAFT_ALREADY_USED' ||
    code === 'DRAFT_NOT_FOUND' ||
    code === 'IDEMPOTENCY_KEY_REUSED'