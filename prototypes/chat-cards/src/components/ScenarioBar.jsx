import { RotateCcw, Sparkles, WifiOff, ZapOff } from 'lucide-react'
import { REVIEW_SCENARIOS } from '../lib/chatCardsApi.js'

export default function ScenarioBar({
  activeScenarioId,
  onSelectScenario,
  confirmFault,
  onToggleConfirmFault,
  chatFault,
  onToggleChatFault,
  onDrainSt01LastBattery,
  onResetCurrent,
}) {
  const currentScenario = REVIEW_SCENARIOS.find((s) => s.id === activeScenarioId)

  return (
    <section
      aria-label="Thanh chuyển kịch bản review WBS 3.1.2"
      className="border-b border-dashed border-slate-300 bg-slate-100/90 px-4 py-2.5"
    >
      <div className="mx-auto max-w-7xl space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Sparkles aria-hidden="true" className="size-3.5 text-swap-600" />
            <span>Thanh kiểm thử kịch bản (Review Harness — CONV-01..CONV-10):</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              aria-pressed={confirmFault === 'lost_response_after_commit'}
              onClick={() =>
                onToggleConfirmFault(
                  confirmFault === 'lost_response_after_commit'
                    ? null
                    : 'lost_response_after_commit',
                )
              }
              className={`inline-flex min-h-8 items-center gap-1 rounded border px-2.5 py-1 font-medium transition ${
                confirmFault === 'lost_response_after_commit'
                  ? 'border-warn-600 bg-warn-50 text-warn-700'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <WifiOff aria-hidden="true" className="size-3.5" />
              <span>
                {confirmFault === 'lost_response_after_commit'
                  ? 'Đang bật: Mất phản hồi lúc xác nhận'
                  : 'Mô phỏng mất phản hồi xác nhận'}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={chatFault === 'upstream_timeout'}
              onClick={() =>
                onToggleChatFault(chatFault === 'upstream_timeout' ? null : 'upstream_timeout')
              }
              className={`inline-flex min-h-8 items-center gap-1 rounded border px-2.5 py-1 font-medium transition ${
                chatFault === 'upstream_timeout'
                  ? 'border-stop-600 bg-stop-50 text-stop-700'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ZapOff aria-hidden="true" className="size-3.5" />
              <span>
                {chatFault === 'upstream_timeout'
                  ? 'Đang bật: Lỗi LLM 504 Timeout'
                  : 'Mô phỏng lỗi LLM 504'}
              </span>
            </button>

            <button
              type="button"
              onClick={onDrainSt01LastBattery}
              className="inline-flex min-h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
              title="Đặt tồn kho FAM_A của ST-01 về 0 ngay trước khi người dùng bấm xác nhận (AE-13)"
            >
              <span>Rút cạn pin ST-01 (AE-13)</span>
            </button>

            <button
              type="button"
              onClick={onResetCurrent}
              className="inline-flex min-h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              <span>Đặt lại kịch bản</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="10 hội thoại mẫu 3.1.1">
          {REVIEW_SCENARIOS.map((scenario) => {
            const active = scenario.id === activeScenarioId
            return (
              <button
                key={scenario.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectScenario(scenario.id)}
                className={`min-h-8 rounded-md border px-2.5 py-1 text-left text-xs font-medium transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                {scenario.shortTitle}
              </button>
            )
          })}
        </div>

        {currentScenario && (
          <p className="text-xs text-slate-600">
            <strong className="num font-semibold text-slate-800">{currentScenario.aeRef}:</strong>{' '}
            {currentScenario.description}
          </p>
        )}
      </div>
    </section>
  )
}
