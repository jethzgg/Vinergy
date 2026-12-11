import { useEffect, useRef, useState } from 'react'
import { Wifi, WifiOff } from 'lucide-react'

export default function OfflineBanner({ online }) {
  const [reconnected, setReconnected] = useState(false)
  const wasOffline = useRef(!online)

  useEffect(() => {
    if (!online) {
      wasOffline.current = true
      setReconnected(false)
      return
    }
    if (!wasOffline.current) return
    wasOffline.current = false
    setReconnected(true)
    const timer = window.setTimeout(() => setReconnected(false), 4000)
    return () => window.clearTimeout(timer)
  }, [online])

  if (!online) {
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
          <span className="font-semibold">Đã kết nối lại mạng</span> — Dữ liệu trạm sẽ được tải lại.
        </p>
      </div>
    )
  }

  return null
}
