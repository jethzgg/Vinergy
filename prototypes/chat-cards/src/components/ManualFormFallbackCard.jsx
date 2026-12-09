import { AlertOctagon, ClipboardList, RefreshCw } from 'lucide-react'

export default function ManualFormFallbackCard({
  errorCode,
  message,
  requestId,
  retryAfter,
  onRetryMessage,
  onOpenManualForm,
  disabled = false,
}) {
  return (
    <div
      role="alert"
      data-testid="manual-form-fallback-card"
      className="vg-rise overflow-hidden rounded-xl border border-stop-200 bg-stop-50/80 p-3.5 text-xs text-slate-800"
    >
      <div className="flex items-start gap-2.5">
        <AlertOctagon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-stop-600" />
        <div className="flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h4 className="font-semibold text-stop-700">
              Trợ lý AI tạm gián đoạn ({errorCode ?? 'MANUAL_FORM_FALLBACK'})
            </h4>
            {requestId && (
              <span className="num rounded bg-white/90 px-1.5 py-0.5 text-[11px] text-slate-600">
                {requestId}
              </span>
            )}
          </div>

          <p className="text-slate-800">{message}</p>

          <ul className="list-inside list-disc space-y-0.5 text-[11px] text-slate-600">
            <li>Không tự động suy diễn thành danh sách trạm rỗng hay đặt pin thành công (AE-21).</li>
            <li>Tồn kho mô phỏng không thay đổi; bạn có thể tiếp tục ngay trên biểu mẫu thủ công.</li>
            {retryAfter && (
              <li className="num">Khuyến nghị chờ khoảng {retryAfter} giây trước khi gửi lại.</li>
            )}
          </ul>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenManualForm}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
            >
              <ClipboardList aria-hidden="true" className="size-3.5" />
              <span>Chuyển sang biểu mẫu thủ công</span>
            </button>

            {onRetryMessage && (
              <button
                type="button"
                disabled={disabled}
                onClick={onRetryMessage}
                className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>Thử gửi lại</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
