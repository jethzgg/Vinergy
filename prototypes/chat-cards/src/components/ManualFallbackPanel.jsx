import { useEffect, useState } from 'react'
import { ArrowLeft, BatteryCharging, Search } from 'lucide-react'
import { FAMILY_CODES, LOCATION_PRESETS } from '../lib/chatConstants.js'
import { StationSearchChatCard } from './StationChatCards.jsx'
import DraftConfirmChatCard from './DraftConfirmChatCard.jsx'

export default function ManualFallbackPanel({
  locationPresetId,
  onChangeLocationPreset,
  familyCode,
  onChangeFamilyCode,
  session,
  serverNowMs,
  stationsSnapshot,
  onManualSearch,
  onManualCreateDraft,
  onConfirmReservation,
  onRestoreSession,
  onOpenOrder,
  onOpenOrdersList,
  onBackToChat,
}) {
  const [serviceType, setServiceType] = useState('SWAPPING')
  const [radiusText, setRadiusText] = useState('')
  const [searchData, setSearchData] = useState(null)
  const [formError, setFormError] = useState(null)
  const [manualDraft, setManualDraft] = useState(null)
  const [busy, setBusy] = useState(false)

  const selectedPreset = LOCATION_PRESETS.find((p) => p.id === locationPresetId)

  useEffect(() => {
    setFormError(null)
  }, [locationPresetId, familyCode, serviceType])

  async function handleSearchSubmit(e) {
    e.preventDefault()
    setFormError(null)

    if (!selectedPreset?.location) {
      setFormError('Vui lòng chọn vị trí xuất phát trước khi tìm kiếm.')
      return
    }
    if (!familyCode) {
      setFormError('Vui lòng chọn nhóm pin (FAM_A hoặc FAM_B).')
      return
    }

    let parsedRadius = undefined
    if (radiusText.trim() !== '') {
      const r = Number(radiusText.trim().replace(',', '.'))
      if (!Number.isFinite(r) || r <= 0) {
        setFormError('Bán kính (radius_km) phải là số dương lớn hơn 0.')
        return
      }
      parsedRadius = r
    }

    setBusy(true)
    try {
      const res = await onManualSearch({
        location: selectedPreset.location,
        service_type: serviceType,
        family_code: familyCode,
        only_open: true,
        radius_km: parsedRadius,
      })
      if (res.ok) {
        setSearchData(res.data)
      } else {
        setFormError(res.error?.message ?? 'Không thể tìm trạm.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handlePrepareDraft(stationId, fam = familyCode) {
    setFormError(null)
    setBusy(true)
    try {
      const res = await onManualCreateDraft({
        family_code: fam,
        quantity: 1,
        station_id: stationId,
      })
      if (res.ok) {
        setManualDraft(res.body.draft)
      } else {
        setFormError(res.body?.error?.message ?? 'Không thể tạo bản nháp đặt pin.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handlePrepareNearest() {
    setFormError(null)
    if (!selectedPreset?.location || !familyCode) {
      setFormError('Vui lòng chọn đủ vị trí và nhóm pin để đặt trạm gần nhất.')
      return
    }
    setBusy(true)
    try {
      const res = await onManualCreateDraft({
        family_code: familyCode,
        quantity: 1,
        nearest: selectedPreset.location,
      })
      if (res.ok) {
        setManualDraft(res.body.draft)
      } else {
        setFormError(res.body?.error?.message ?? 'Không có trạm đổi pin phù hợp.')
      }
    } finally {
      setBusy(false)
    }
  }

  const liveDraftStock = manualDraft
    ? stationsSnapshot.find((s) => s.station_id === manualDraft.station.station_id)
        ?.available_batteries_by_family?.[manualDraft.family_code]
    : null

  return (
    <section
      data-testid="manual-fallback-panel"
      aria-label="Biểu mẫu tìm kiếm và đặt pin thủ công"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Biểu mẫu Tìm trạm &amp; Đặt 1 Pin Thủ công (MANUAL_FORM Fallback)
          </h2>
          <p className="text-xs text-slate-600">
            Dùng chung dữ liệu và giao dịch đặt pin với trợ lý hội thoại — giữ nguyên vị trí &amp;
            nhóm pin bạn đã chọn.
          </p>
        </div>

        <button
          type="button"
          onClick={onBackToChat}
          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          <span>Quay lại Trợ lý Chat</span>
        </button>
      </div>

      <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
        <div>
          <label htmlFor="manual-loc" className="block font-medium text-slate-700">
            Vị trí xuất phát
          </label>
          <select
            id="manual-loc"
            value={locationPresetId}
            onChange={(e) => onChangeLocationPreset(e.target.value)}
            className="mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
          >
            {LOCATION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="manual-fam" className="block font-medium text-slate-700">
            Nhóm pin mô phỏng
          </label>
          <select
            id="manual-fam"
            value={familyCode ?? ''}
            onChange={(e) => onChangeFamilyCode(e.target.value || null)}
            className="mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
          >
            <option value="">-- Chưa chọn nhóm pin --</option>
            {FAMILY_CODES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="manual-service" className="block font-medium text-slate-700">
            Loại dịch vụ
          </label>
          <select
            id="manual-service"
            value={serviceType}
            onChange={(e) => setServiceType(e.target.value)}
            className="mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
          >
            <option value="SWAPPING">Đổi pin (SWAPPING)</option>
            <option value="CHARGING">Trạm sạc — chỉ tra cứu (CHARGING)</option>
          </select>
        </div>

        <div>
          <label htmlFor="manual-radius" className="block font-medium text-slate-700">
            Bán kính tối đa (km, tùy chọn)
          </label>
          <input
            id="manual-radius"
            type="text"
            inputMode="decimal"
            placeholder="Không giới hạn"
            value={radiusText}
            onChange={(e) => setRadiusText(e.target.value)}
            className="num mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Search aria-hidden="true" className="size-4" />
            <span>Tìm kiếm trạm</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handlePrepareNearest}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-swap-600 px-4 py-2 font-semibold text-white hover:bg-swap-700 disabled:opacity-50"
          >
            <BatteryCharging aria-hidden="true" className="size-4" />
            <span>Đặt 1 pin ở trạm gần nhất đủ điều kiện</span>
          </button>
        </div>
      </form>

      {formError && (
        <div
          role="alert"
          className="rounded-lg border border-stop-200 bg-stop-50 px-3 py-2 text-xs font-medium text-stop-700"
        >
          {formError}
        </div>
      )}

      {manualDraft && (
        <DraftConfirmChatCard
          key={manualDraft.draft_id}
          draft={manualDraft}
          serverNowMs={serverNowMs}
          liveStationStock={liveDraftStock}
          isSuperseded={false}
          sessionUser={session?.demo_user ?? null}
          onConfirmReservation={onConfirmReservation}
          onPrepareDraftAtStation={handlePrepareDraft}
          onPrepareNearestDraft={handlePrepareNearest}
          onChangeChoicePrompt={() => setManualDraft(null)}
          onRestoreSession={onRestoreSession}
          onOpenOrder={onOpenOrder}
          onOpenOrdersList={onOpenOrdersList}
        />
      )}

      {searchData && (
        <StationSearchChatCard
          data={searchData}
          onPrepareDraft={handlePrepareDraft}
          disabled={busy}
        />
      )}
    </section>
  )
}
