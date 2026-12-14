import { useState } from 'react'
import {
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  MapPin,
  XCircle,
  Zap,
} from 'lucide-react'
import { FAMILY_CODES, getFamilyLabel, getStationArea, getStationName } from '../../lib/searchOptions.js'
import { INELIGIBILITY_TEXT } from '../../lib/formFields.js'

export function buildDirectionsUrl(coordinates) {
  if (!coordinates || typeof coordinates.lat !== 'number' || typeof coordinates.lng !== 'number') {
    return '#'
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${coordinates.lat},${coordinates.lng}`
}

function OpeningBadge({ status }) {
  if (status === 'OPEN') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-swap-200 bg-swap-50 px-2 py-0.5 text-[11px] font-medium text-swap-700">
        Đang mở
      </span>
    )
  }
  if (status === 'MAINTENANCE') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-warn-200 bg-warn-50 px-2 py-0.5 text-[11px] font-medium text-warn-700">
        Đang bảo trì
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
      Đóng cửa
    </span>
  )
}

function ServicePills({ services }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {services.includes('SWAPPING') && (
        <span className="inline-flex items-center gap-1 rounded bg-swap-50 px-1.5 py-0.5 text-[11px] font-medium text-swap-700">
          <BatteryCharging aria-hidden="true" className="size-3" />
          <span>Đổi pin</span>
        </span>
      )}
      {services.includes('CHARGING') && (
        <span className="inline-flex items-center gap-1 rounded bg-charge-50 px-1.5 py-0.5 text-[11px] font-medium text-charge-700">
          <Zap aria-hidden="true" className="size-3" />
          <span>Sạc điện</span>
        </span>
      )}
    </div>
  )
}

export function StationSearchChatCard({ data, onPrepareDraft, onDetail, disabled = false }) {
  const [expanded, setExpanded] = useState(false)
  if (!data || !data.query) return null

  const { query, total, stations = [] } = data
  const isChargingQuery = query.service_type === 'CHARGING'
  const visibleStations = expanded ? stations : stations.slice(0, 4)
  const hiddenCount = Math.max(0, stations.length - visibleStations.length)

  return (
    <div
      data-testid="station-search-chat-card"
      className="vg-rise overflow-hidden rounded-xl border border-slate-200 bg-white"
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs ${
          isChargingQuery
            ? 'border-charge-200 bg-charge-50/70 text-charge-700'
            : 'border-swap-200 bg-swap-50/70 text-swap-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
          {isChargingQuery ? (
            <Zap aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <BatteryCharging aria-hidden="true" className="size-4 shrink-0" />
          )}
          <span>
            {isChargingQuery ? 'KẾT QUẢ TRẠM SẠC (CHỈ TRA CỨU)' : 'KẾT QUẢ TRẠM ĐỔI PIN'}
          </span>
          <span>·</span>
          <span className="num">{getFamilyLabel(query.family_code)}</span>
          {query.radius_km !== null && (
            <>
              <span>·</span>
              <span className="num">&le; {query.radius_km} km</span>
            </>
          )}
        </div>
        <span className="num rounded bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700">
          {total} trạm
        </span>
      </div>

      {isChargingQuery && (
        <div className="flex items-start gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-charge-600" />
          <span>
            Dịch vụ sạc chỉ dùng để xem số cổng sạc hiện có và mở chỉ
            đường Google Maps. Không hỗ trợ đặt giữ cổng sạc.
          </span>
        </div>
      )}

      {stations.length === 0 ? (
        <div className="p-4 text-xs text-slate-700" data-testid="station-empty-result">
          <p className="font-medium text-slate-900">
            Không có trạm {isChargingQuery ? 'sạc' : 'đổi pin'} {getFamilyLabel(query.family_code)} nào khớp điều
            kiện lọc hiện tại.
          </p>
          <p className="mt-1 text-slate-600">
            Bạn có thể thay đổi điều kiện rồi tìm lại.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100" aria-label="Danh sách trạm từ máy chủ">
          {visibleStations.map((station) => {
            const batteries = station.available_batteries_by_family[query.family_code] ?? '—'
            const ports = station.available_charging_ports_by_family[query.family_code] ?? '—'
            const canBook = !isChargingQuery && station.booking_eligible === true
            const reasonText = station.ineligibility_reason
              ? INELIGIBILITY_TEXT[station.ineligibility_reason]
              : null

            return (
              <li
                key={station.station_id}
                data-testid={`chat-station-row-${station.station_id}`}
                className="p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="num rounded bg-slate-900 px-1.5 py-0.5 text-xs font-semibold text-white">
                        {station.station_id}
                      </span>
                      <h4 className="text-sm font-semibold text-slate-900">{getStationName(station)}</h4>
                      <OpeningBadge status={station.opening_status} />
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                      <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-slate-400" />
                      <span>{getStationArea(station)}</span>
                      {station.distance_display && (
                        <>
                          <span>·</span>
                          <strong className="num font-semibold text-slate-800">
                            {station.distance_display}
                          </strong>
                          <span>đường thẳng</span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="text-xs">
                    <ServicePills services={station.services} />
                    <p>Loại pin · {station.supported_families.map(getFamilyLabel).join(', ')}</p>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                  {isChargingQuery ? (
                    <span className="text-slate-700">
                      Cổng sạc <strong className="num">{getFamilyLabel(query.family_code)}</strong>:{' '}
                      <strong className="num font-semibold text-charge-700">{ports} cổng</strong>
                      <span className="block">{station.booking_eligible ? 'Đủ điều kiện đổi pin' : reasonText}</span>
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-700">
                        Pin đổi <strong className="num">{getFamilyLabel(query.family_code)}</strong>:{' '}
                        <strong
                          className={`num font-semibold ${
                            batteries > 0 ? 'text-swap-700' : 'text-warn-700'
                          }`}
                        >
                          {batteries} pin khả dụng
                        </strong>
                      </span>
                      {canBook ? (
                        <span className="inline-flex items-center gap-1 rounded bg-swap-50 px-2 py-0.5 text-[11px] font-medium text-swap-700">
                          <CheckCircle2 aria-hidden="true" className="size-3" />
                          <span>Đủ điều kiện đặt 1 pin</span>
                        </span>
                      ) : (
                        reasonText && (
                          <span className="inline-flex items-center gap-1 rounded bg-warn-50 px-2 py-0.5 text-[11px] font-medium text-warn-700">
                            <XCircle aria-hidden="true" className="size-3" />
                            <span>{reasonText}</span>
                          </span>
                        )
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={disabled}
                      onClick={() => onDetail(station.station_id, query.family_code)}
                      className="rounded-md border bg-white px-3 py-2">
                      Xem chi tiết
                    </button>
                    <a
                      href={buildDirectionsUrl(station.coordinates)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <span>Chỉ đường (Maps)</span>
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>

                    {!isChargingQuery &&
                      (canBook ? (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onPrepareDraft?.(station.station_id, query.family_code)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-md bg-swap-600 px-3 py-1 text-xs font-semibold text-white hover:bg-swap-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span>Tạo bản nháp 1 pin</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          className="inline-flex min-h-9 cursor-not-allowed items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500"
                        >
                          <span>Không thể đặt pin</span>
                        </button>
                      ))}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {stations.length > 4 && (
        <div className="border-t border-slate-100 bg-slate-50 px-3.5 py-2 text-center">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
          >
            {expanded ? (
              <>
                <ChevronUp aria-hidden="true" className="size-3.5" />
                <span>Thu gọn danh sách</span>
              </>
            ) : (
              <>
                <ChevronDown aria-hidden="true" className="size-3.5" />
                <span>Xem thêm {hiddenCount} trạm khác</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  )
}

export function StationDetailChatCard({ data, onPrepareDraft, disabled = false }) {
  if (!data?.station) return null
  const { station, query } = data
  const selectedFamily = query?.family_code ?? null
  const canBook = station.booking_eligible === true
  const reasonText = station.ineligibility_reason
    ? INELIGIBILITY_TEXT[station.ineligibility_reason]
    : null

  return (
    <div
      data-testid={`station-detail-chat-card-${station.station_id}`}
      className="vg-rise overflow-hidden rounded-xl border border-slate-200 bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="num rounded bg-slate-900 px-1.5 py-0.5 text-xs font-semibold text-white">
            {station.station_id}
          </span>
          <h4 className="text-sm font-semibold text-slate-900">{getStationName(station)}</h4>
          <OpeningBadge status={station.opening_status} />
        </div>
        <span className="num text-[11px] text-slate-600">Chi tiết trạm</span>
      </div>

      <div className="space-y-3 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
          <span className="flex items-center gap-1">
            <MapPin aria-hidden="true" className="size-3.5 text-slate-400" />
            <span>{getStationArea(station)}</span>
            {station.distance_display && (
              <>
                <span>·</span>
                <strong className="num text-slate-800">{station.distance_display}</strong>
                <span>đường thẳng</span>
              </>
            )}
          </span>
          <ServicePills services={station.services} />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {FAMILY_CODES.map((fam) => {
            const supported = station.supported_families.includes(fam)
            const bat = station.available_batteries_by_family?.[fam]
            const ports = station.available_charging_ports_by_family?.[fam]
            return (
              <div
                key={fam}
                className={`rounded-lg border p-2.5 ${
                  selectedFamily === fam
                    ? 'border-slate-400 bg-slate-50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <strong className="num font-semibold text-slate-900">{getFamilyLabel(fam)}</strong>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      supported ? 'bg-swap-50 text-swap-700' : 'bg-stop-50 text-stop-700'
                    }`}
                  >
                    {supported ? 'Có hỗ trợ' : 'Không hỗ trợ'}
                  </span>
                </div>
                <p className="mt-1 text-slate-600">
                  Pin đổi:{' '}
                  <strong className="num text-slate-900">
                    {station.services.includes('SWAPPING') && supported && bat != null ? `${bat} pin` : '—'}
                  </strong>
                  {' · '}
                  Cổng sạc:{' '}
                  <strong className="num text-slate-900">
                    {station.services.includes('CHARGING') && supported && ports != null
                      ? `${ports} cổng`
                      : '—'}
                  </strong>
                </p>
              </div>
            )
          })}
        </div>

        {selectedFamily && !canBook && reasonText && (
          <p className="flex items-center gap-1.5 rounded-md border border-warn-200 bg-warn-50 px-2.5 py-1.5 font-medium text-warn-700">
            <XCircle aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              Với {getFamilyLabel(selectedFamily)}: {reasonText}.
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <a
            href={buildDirectionsUrl(station.coordinates)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            <span>Chỉ đường (Maps)</span>
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>

          {canBook && selectedFamily && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPrepareDraft?.(station.station_id, selectedFamily)}
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-swap-600 px-3 py-1.5 font-semibold text-white hover:bg-swap-700 disabled:opacity-50"
            >
              <span>Tạo bản nháp 1 pin ({getFamilyLabel(selectedFamily)})</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
