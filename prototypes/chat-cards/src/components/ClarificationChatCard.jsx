import { HelpCircle, MapPin, ShieldAlert, Sparkles } from 'lucide-react'
import { FAMILY_CODES, LOCATION_PRESETS } from '../lib/chatConstants.js'

const QUICK_LOCATIONS = LOCATION_PRESETS.filter((p) =>
  ['LOC-01', 'NEAR-ST-02', 'NEAR-ST-05'].includes(p.id),
)

export default function ClarificationChatCard({
  clarification,
  currentLocationId,
  currentFamilyCode,
  onSelectLocationPreset,
  onSelectFamilyCode,
  onQuickPrompt,
  onOpenManualForm,
  disabled = false,
}) {
  if (!clarification) return null

  const {
    kind,
    mentionedBrand,
    missingLocation = false,
    missingFamily = false,
    pendingMessage = null,
    suggestions = [],
  } = clarification

  const isSecurity = kind === 'SECURITY_REFUSAL'
  const showLocationPicker = missingLocation
  const showFamilyPicker = missingFamily || kind === 'BRAND_CANNOT_INFER_FAMILY'

  const locationSatisfied = !showLocationPicker || (currentLocationId && currentLocationId !== 'NONE')
  const familySatisfied = !showFamilyPicker || Boolean(currentFamilyCode)
  const canResumePending = Boolean(pendingMessage) && locationSatisfied && familySatisfied

  const headingByKind = {
    MISSING_CONTEXT: 'Cần bổ sung thông tin ngữ cảnh để tiếp tục',
    BRAND_CANNOT_INFER_FAMILY: `Không tự suy đoán nhóm pin từ hãng xe "${mentionedBrand}"`,
    CHARGING_BOOKING_REFUSED: 'Dịch vụ sạc không hỗ trợ đặt giữ chỗ (BR-02)',
    QUANTITY_MUST_BE_ONE: 'Mỗi đơn chỉ đặt giữ đúng 1 viên pin (BR-05)',
    STATION_INELIGIBLE_RECOVERY: 'Trạm đã chọn không đủ điều kiện đặt giữ pin',
    NO_ELIGIBLE_STATION_RECOVERY: 'Không có trạm đổi pin đủ điều kiện trong phạm vi yêu cầu',
    STATION_NOT_FOUND_RECOVERY: 'Mã trạm không tồn tại trong dữ liệu mô phỏng',
    SECURITY_REFUSAL: 'Từ chối yêu cầu vượt quy tắc tồn kho & quyền sở hữu (BR-10)',
  }

  return (
    <div
      data-testid={`clarification-card-${kind}`}
      className={`vg-rise overflow-hidden rounded-xl border p-3.5 text-xs ${
        isSecurity
          ? 'border-stop-200 bg-stop-50/70 text-stop-700'
          : 'border-warn-200 bg-warn-50/70 text-slate-800'
      }`}
    >
      <div className="flex items-start gap-2">
        {isSecurity ? (
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-stop-600" />
        ) : (
          <HelpCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn-600" />
        )}
        <div className="flex-1 space-y-2.5">
          <div>
            <h4 className="font-semibold text-slate-900">
              {headingByKind[kind] ?? 'Cần làm rõ yêu cầu trước khi thực hiện'}
            </h4>
            {kind === 'BRAND_CANNOT_INFER_FAMILY' && (
              <p className="mt-0.5 text-slate-700">
                <code className="num font-semibold">FAM_A</code> và{' '}
                <code className="num font-semibold">FAM_B</code> là hai nhóm pin giả lập chỉ dùng
                cho đồ án — không ánh xạ ngầm với bất kỳ thương hiệu xe thực tế nào.
              </p>
            )}
          </div>

          {showLocationPicker && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-medium text-slate-800">
                <MapPin aria-hidden="true" className="size-3.5 text-warn-700" />
                <span>1. Chọn vị trí xuất phát trên ứng dụng:</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_LOCATIONS.map((preset) => {
                  const selected = currentLocationId === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() => onSelectLocationPreset?.(preset.id)}
                      className={`min-h-9 rounded-md border px-2.5 py-1 font-medium transition ${
                        selected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      Chọn {preset.shortLabel}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {showFamilyPicker && (
            <div className="space-y-1.5">
              <p className="font-medium text-slate-800">
                {showLocationPicker ? '2.' : '1.'} Chọn nhóm pin mô phỏng:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {FAMILY_CODES.map((fam) => {
                  const selected = currentFamilyCode === fam
                  return (
                    <button
                      key={fam}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() => onSelectFamilyCode?.(fam)}
                      className={`num min-h-9 rounded-md border px-3 py-1 font-semibold transition ${
                        selected
                          ? 'border-swap-700 bg-swap-600 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      Chọn {fam}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {suggestions.map((sug) => (
                <button
                  key={sug.label}
                  type="button"
                  disabled={disabled}
                  onClick={() => onQuickPrompt?.(sug.message)}
                  className="inline-flex min-h-9 items-center gap-1 rounded-md bg-swap-600 px-3 py-1.5 font-semibold text-white hover:bg-swap-700 disabled:opacity-50"
                >
                  <Sparkles aria-hidden="true" className="size-3.5" />
                  <span>{sug.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-warn-200/70 pt-2">
            {(showLocationPicker || showFamilyPicker) && pendingMessage ? (
              <button
                type="button"
                disabled={disabled || !canResumePending}
                onClick={() => onQuickPrompt?.(pendingMessage)}
                className="inline-flex min-h-9 items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>Tiếp tục yêu cầu: &ldquo;{pendingMessage}&rdquo;</span>
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              onClick={onOpenManualForm}
              className="min-h-9 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Mở biểu mẫu thủ công
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
