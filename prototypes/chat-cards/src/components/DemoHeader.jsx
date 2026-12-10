import { AlertTriangle, Bot, Clock, ClipboardList, FastForward, ShieldCheck, UserCheck } from 'lucide-react'
import { DEMO_USERS } from '../lib/chatConstants.js'

function formatUtcClock(isoString) {
  if (!isoString) return '--:--:-- UTC'
  return `${isoString.slice(11, 19)} UTC`
}

export default function DemoHeader({
  activeMode,
  onChangeMode,
  session,
  onSelectSessionUser,
  onExpireSession,
  serverTime,
  holdMinutes,
  onChangeHoldMinutes,
  onAdvanceClock,
  activeOrdersCount,
}) {
  const isExpired = Boolean(session?.expired)
  const currentUserValue = !session?.demo_user
    ? 'NONE'
    : isExpired
      ? 'EXPIRED'
      : session.demo_user

  return (
    <header className="border-b border-slate-200 bg-white">
      {/* Mandatory BR-01 simulated data notice */}
      <div
        role="note"
        className="border-b border-warn-200 bg-warn-50 px-4 py-1.5 text-xs text-warn-700"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              Dữ liệu mô phỏng (BR-01) — thông tin trạm, cổng sạc và việc đặt giữ pin không có hiệu
              lực tại các trạm thực tế.
            </span>
          </p>
          <span className="num text-[11px] text-warn-700">WBS 3.1.2 · Prototype Chat Cards</span>
        </div>
      </div>

      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-lg border border-swap-200 bg-swap-50 text-swap-700">
            <Bot aria-hidden="true" className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-slate-900">
              Vinergy — Trợ lý Hội thoại &amp; Xác nhận Đặt 1 Pin
            </h1>
            <p className="text-xs text-slate-600">
              2 ý định giới hạn · Thẻ dữ liệu từ <code className="num">tool_results</code> · Đổi lựa
              chọn buộc xác nhận lại
            </p>
          </div>
        </div>

        {/* Mode switch: Chat vs Manual Form fallback */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Chế độ tương tác"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'chat'}
              onClick={() => onChangeMode('chat')}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                activeMode === 'chat'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bot aria-hidden="true" className="size-3.5 text-swap-600" />
              <span>Trợ lý Chat</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'manual'}
              onClick={() => onChangeMode('manual')}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                activeMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList aria-hidden="true" className="size-3.5 text-charge-600" />
              <span>Biểu mẫu thủ công</span>
            </button>
          </div>

          <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-swap-600" />
            <span>Đơn ACTIVE:</span>
            <strong className="num font-semibold text-slate-900">{activeOrdersCount}</strong>
          </span>
        </div>
      </div>

      {/* Session, server clock & hold_minutes controls */}
      <div className="border-t border-slate-100 bg-slate-50/80 px-4 py-2">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="demo-session-select" className="flex items-center gap-1 font-medium text-slate-700">
              <UserCheck aria-hidden="true" className="size-3.5 text-slate-500" />
              <span>Phiên demo:</span>
            </label>
            <select
              id="demo-session-select"
              value={currentUserValue}
              onChange={(e) => {
                const val = e.target.value
                if (val === 'EXPIRED') onExpireSession()
                else if (val === 'NONE') onSelectSessionUser(null)
                else onSelectSessionUser(val)
              }}
              className="min-h-8 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
            >
              {DEMO_USERS.map((u) => (
                <option key={u} value={u}>
                  {u} (Hợp lệ)
                </option>
              ))}
              <option value="EXPIRED">Phiên hết hạn (401 SESSION_EXPIRED)</option>
              <option value="NONE">Chưa chọn phiên (401 SESSION_REQUIRED)</option>
            </select>

            <label htmlFor="hold-minutes-select" className="ml-1 font-medium text-slate-700">
              Cấu hình giữ pin:
            </label>
            <select
              id="hold-minutes-select"
              value={holdMinutes}
              onChange={(e) => onChangeHoldMinutes(Number(e.target.value))}
              className="num min-h-8 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
            >
              <option value={10}>10 phút</option>
              <option value={15}>15 phút (mặc định)</option>
              <option value={25}>25 phút</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-slate-700">
              <Clock aria-hidden="true" className="size-3.5 text-slate-500" />
              <span>Giờ server:</span>
              <strong className="num font-semibold text-slate-900" data-testid="server-clock">
                {formatUtcClock(serverTime)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => onAdvanceClock(5 * 60)}
              className="inline-flex min-h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
              title="Tua đồng hồ máy chủ thêm 5 phút để kiểm tra hết hạn bản nháp"
            >
              <FastForward aria-hidden="true" className="size-3" />
              <span className="num">+5p (hạn nháp)</span>
            </button>
            <button
              type="button"
              onClick={() => onAdvanceClock(15 * 60)}
              className="inline-flex min-h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
              title="Tua đồng hồ máy chủ thêm 15 phút để kiểm tra đối soát hết hạn giữ pin"
            >
              <FastForward aria-hidden="true" className="size-3" />
              <span className="num">+15p (hạn giữ)</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  )
}
