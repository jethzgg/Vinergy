import { ExternalLink, Trash2 } from 'lucide-react'
import { OrderStatusBadge } from './OrderStatusBadge.jsx'
import { formatUtc } from '../lib/formatUtc.js'
import { getFamilyLabel, getStationArea, getStationName } from '../lib/searchOptions.js'

const noticeStyles = {
  info: 'border-charge-200 bg-charge-50 text-slate-900',
  warn: 'border-warn-200 bg-warn-50 text-warn-700',
  error: 'border-stop-200 bg-stop-50 text-stop-700',
}

export function OrderDetailPanel({ id, order, loading, error, notice, onRefresh, onCancel, onRefreshSession, headingRef }) {
  return (
    <section aria-labelledby="order-detail-title" className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
      <h2 id="order-detail-title" ref={headingRef} tabIndex={-1} className="text-base font-semibold">Chi tiết đơn đặt pin</h2>
      {id && <p className="num mt-1 break-all text-sm">{id}</p>}
      {notice && (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`my-3 rounded border p-3 text-sm ${noticeStyles[notice.tone] ?? noticeStyles.info}`}
        >
          {notice.message}
        </p>
      )}
      {(notice?.csrf || error?.status === 403) && <button type="button" onClick={onRefreshSession} className="rounded border px-3 py-2">Làm mới phiên</button>}
      {loading && <p role="status" className="my-3 text-sm">Đang tải chi tiết đơn…</p>}
      {error && <p role="alert" className="my-3 rounded border border-stop-200 bg-stop-50 p-3 text-sm">{error.message}</p>}
      {!id && <p className="mt-4 text-sm text-slate-600">Chọn một đơn trong danh sách để xem chi tiết.</p>}
      {order && <>
        <div className="my-3"><OrderStatusBadge status={order.status} showCode /></div>
        <dl className="grid gap-4 rounded-lg border border-slate-200 p-3 text-sm sm:grid-cols-2">
          <div><dt>Trạm đổi pin</dt><dd className="font-semibold">{order.station.station_id} · {getStationName(order.station)}</dd>
            {order.station.area_label && <dd>{getStationArea(order.station)}</dd>}
            {order.station.coordinates && <dd className="num">{order.station.coordinates.lat}, {order.station.coordinates.lng}</dd>}
          </div>
          <div><dt>Loại pin và số lượng</dt><dd className="font-semibold">{getFamilyLabel(order.family_code)} · {order.quantity} pin</dd></div>
          <div><dt>Thời điểm tạo</dt><dd>{formatUtc(order.created_at)}</dd></div>
          <div><dt>Hạn giữ pin</dt><dd>{formatUtc(order.expires_at)}</dd></div>
          {order.status === 'CANCELLED' && <div><dt>Thời điểm hủy</dt><dd>{formatUtc(order.cancelled_at)}</dd></div>}
          {order.status === 'EXPIRED' && <div><dt>Thời điểm hết hạn</dt><dd>{formatUtc(order.expired_at)}</dd></div>}
        </dl>
      </>}
      {id && <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={loading} onClick={() => onRefresh()} className="rounded border px-3 py-2 text-sm">
          Làm mới chi tiết
        </button>
        {order?.station.coordinates && <a
          href={'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent([order.station.coordinates.lat, order.station.coordinates.lng].join(','))}
          target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded border px-3 py-2 text-sm">
          <ExternalLink aria-hidden="true" size={16} />Chỉ đường tới trạm
        </a>}
        {error && <a href="#orders" className="rounded border px-3 py-2 text-sm">Quay về Đơn của tôi</a>}
        {order?.status === 'ACTIVE' && <button type="button" disabled={loading} onClick={onCancel}
          className="flex items-center gap-2 rounded border border-stop-200 bg-stop-50 px-3 py-2 text-sm font-medium text-stop-700">
          <Trash2 size={16} aria-hidden="true" />Hủy đơn này
        </button>}
      </div>}
    </section>
  )
}
