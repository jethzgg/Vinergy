import { BatteryCharging, CheckCircle2, Database, Trash2, XCircle } from 'lucide-react'

const WATCHED_STATIONS = ['ST-01', 'ST-02', 'ST-03', 'ST-04', 'ST-05', 'ST-06']

function OrderBadge({ status }) {
  if (status === 'ACTIVE') {
    return (
      <span className="rounded bg-swap-50 px-2 py-0.5 text-[11px] font-semibold text-swap-700">
        ACTIVE (Đang giữ)
      </span>
    )
  }
  if (status === 'CANCELLED') {
    return (
      <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
        CANCELLED (Đã hủy)
      </span>
    )
  }
  return (
    <span className="rounded bg-warn-50 px-2 py-0.5 text-[11px] font-semibold text-warn-700">
      EXPIRED (Hết hạn)
    </span>
  )
}

export default function LiveStockSidebar({
  stations,
  session,
  orders,
  focusedOrderId,
  onSelectOrder,
  onCancelOrder,
  busy = false,
}) {
  const watched = stations.filter((s) => WATCHED_STATIONS.includes(s.station_id))

  return (
    <aside aria-label="Bảng theo dõi tồn kho và đơn đặt pin trực tiếp" className="space-y-4">
      {/* Live Simulated DB Stock Inspector */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Database aria-hidden="true" className="size-3.5 text-swap-600" />
            <span>Tồn kho CSDL mô phỏng (Trực tiếp)</span>
          </div>
          <span className="text-[11px] text-slate-500">Nháp = 0 giữ</span>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          {watched.map((st) => {
            const famA = st.available_batteries_by_family?.FAM_A
            const famB = st.available_batteries_by_family?.FAM_B
            const isChargeOnly = !st.services.includes('SWAPPING')
            return (
              <div
                key={st.station_id}
                data-testid={`live-stock-${st.station_id}`}
                className="flex items-center justify-between gap-2 px-3.5 py-2"
              >
                <div>
                  <span className="num font-semibold text-slate-900">{st.station_id}</span>
                  <span className="ml-1.5 text-[11px] text-slate-500">
                    {isChargeOnly ? '(Chỉ sạc)' : st.opening_status}
                  </span>
                </div>

                {isChargeOnly ? (
                  <span className="text-[11px] text-charge-700">
                    Sạc: {st.available_charging_ports_by_family?.FAM_A ?? 0}A /{' '}
                    {st.available_charging_ports_by_family?.FAM_B ?? 0}B
                  </span>
                ) : (
                  <div className="num flex items-center gap-2 text-[11px]">
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        famA === undefined
                          ? 'bg-slate-100 text-slate-400'
                          : famA > 0
                            ? 'bg-swap-50 text-swap-700'
                            : 'bg-warn-50 text-warn-700'
                      }`}
                    >
                      FAM_A: {famA ?? '—'}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        famB === undefined
                          ? 'bg-slate-100 text-slate-400'
                          : famB > 0
                            ? 'bg-swap-50 text-swap-700'
                            : 'bg-warn-50 text-warn-700'
                      }`}
                    >
                      FAM_B: {famB ?? '—'}
                    </span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Current Session Orders Panel (/#orders/{id} target) */}
      <section
        data-testid="session-orders-panel"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <BatteryCharging aria-hidden="true" className="size-3.5 text-swap-600" />
            <span>Đơn của phiên ({session?.demo_user ?? 'Chưa đăng nhập'})</span>
          </div>
          <span className="num rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-800">
            {orders.length}
          </span>
        </div>

        <div className="p-3.5 text-xs">
          {!session?.demo_user || session.expired ? (
            <p className="flex items-center gap-1.5 text-slate-600">
              <XCircle aria-hidden="true" className="size-3.5 shrink-0 text-stop-600" />
              <span>Chọn phiên hợp lệ (USER-A / USER-B) để xem đơn thuộc quyền sở hữu (AE-14).</span>
            </p>
          ) : orders.length === 0 ? (
            <p className="text-slate-600">
              Chưa có đơn đặt pin nào được xác nhận trong phiên{' '}
              <strong className="num">{session.demo_user}</strong>. (Tạo bản nháp trong chat chưa
              tạo đơn.)
            </p>
          ) : (
            <ul className="space-y-2.5" aria-label="Danh sách đơn của phiên hiện tại">
              {orders.map((order) => {
                const isFocused = focusedOrderId === order.reservation_id
                return (
                  <li
                    key={order.reservation_id}
                    data-testid={`sidebar-order-${order.reservation_id}`}
                    onClick={() => onSelectOrder?.(order.reservation_id)}
                    className={`rounded-lg border p-2.5 transition ${
                      isFocused
                        ? 'border-swap-600 bg-swap-50/40 ring-1 ring-swap-500'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="num font-semibold text-slate-900">
                        {order.station.station_id} · {order.family_code} · {order.quantity} pin
                      </span>
                      <OrderBadge status={order.status} />
                    </div>
                    <p className="num mt-1 break-all text-[11px] text-slate-600">
                      ID: {order.reservation_id}
                    </p>
                    <p className="num mt-0.5 text-[11px] text-slate-500">
                      Hạn giữ: {order.expires_at.slice(11, 19)} UTC
                    </p>

                    {order.status === 'ACTIVE' && (
                      <div className="mt-2 flex items-center justify-between border-t border-slate-200/80 pt-2">
                        <span className="inline-flex items-center gap-1 text-[11px] text-swap-700">
                          <CheckCircle2 aria-hidden="true" className="size-3" />
                          <span>Đang giữ 1 pin</span>
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation()
                            onCancelOrder?.(order.reservation_id)
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded border border-stop-200 bg-stop-50 px-2.5 py-1 text-[11px] font-semibold text-stop-700 hover:bg-stop-200/40 disabled:opacity-50"
                        >
                          <Trash2 aria-hidden="true" className="size-3" />
                          <span>Hủy đơn &amp; hoàn pin</span>
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
    </aside>
  )
}
