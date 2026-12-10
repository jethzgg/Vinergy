import { useEffect, useRef, useState } from 'react'
import { Wifi, WifiOff } from 'lucide-react'

const readOnlineStatus = () =>
  typeof navigator === 'undefined' ? true : navigator.onLine !== false

export default function OfflineBanner() {
  const [isOnline, setIsOnline] = useState(readOnlineStatus)
  const [reconnected, setReconnected] = useState(false)
  const wasOffline = useRef(!readOnlineStatus())

  useEffect(() => {
    let hideTimer = null

    const handleOffline = () => {
      if (hideTimer) clearTimeout(hideTimer)
      wasOffline.current = true
      setReconnected(false)
      setIsOnline(false)
    }

    const handleOnline = () => {
      setIsOnline(true)
      if (wasOffline.current) {
        wasOffline.current = false
        setReconnected(true)
        hideTimer = window.setTimeout(() => setReconnected(false), 4000)
      }
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)

    return () => {
      if (hideTimer) clearTimeout(hideTimer)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [])

  if (!isOnline) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="offline-banner"
        className="vg-expand flex flex-wrap items-center justify-between gap-2 border-t border-warn-200 bg-warn-50 px-4 py-2 text-xs text-warn-700"
      >
        <div className="flex items-start gap-2">
          <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>
            <span className="font-semibold">Bạn đang ngoại tuyến</span> — Mất kết nối mạng.
            Tìm trạm, bản đồ và đặt giữ pin cần internet để cập nhật dữ liệu mới nhất.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded border border-warn-600/30 bg-white px-2.5 py-1 text-xs font-medium text-warn-700 hover:bg-warn-50"
        >
          Thử lại
        </button>
      </div>
    )
  }

  if (reconnected) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="online-restored-banner"
        className="vg-expand flex items-center gap-2 border-t border-swap-200 bg-swap-50 px-4 py-2 text-xs text-swap-700"
      >
        <Wifi aria-hidden="true" className="size-4 shrink-0" />
        <p>
          <span className="font-semibold">Đã kết nối lại mạng</span> — Bạn có thể tiếp tục tìm trạm
          và đặt giữ pin.
        </p>
      </div>
    )
  }

  return null
}
