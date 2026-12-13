import { useState } from 'react'
import { ClipboardList, RefreshCw } from 'lucide-react'
import { OrderStatusBadge } from './OrderStatusBadge.jsx'
import { formatUtc } from '../lib/formatUtc.js'
import { getFamilyLabel, getStationName } from '../lib/searchOptions.js'

const filters = { ALL: 'Tất cả', ACTIVE: 'Đang giữ', CANCELLED: 'Đã hủy', EXPIRED: 'Hết hạn' }

export function OrderList({ orders, loading, error, selectedId, onSelect, onRefresh, onRefreshSession }) {
  const [filter, setFilter] = useState('ALL')
  const visible = orders.filter(order => filter === 'ALL' || order.status === filter)
  return (
    <section aria-labelledby="orders-title" className="min-w-0 rounded-lg border border-slate-200 bg-white">
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <h2 id="orders-title" className="flex items-center gap-2 text-base font-semibold">
          <ClipboardList aria-hidden="true" size={18} />Đơn của tôi
        </h2>
        <button type="button" onClick={() => onRefresh()} disabled={loading}
          className="flex items-center gap-2 rounded border px-3 py-2 text-sm disabled:opacity-60">
          <RefreshCw size={15} aria-hidden="true" />Làm mới
        </button>
      </header>
      <div role="group" aria-label="Lọc đơn theo trạng thái" className="flex flex-wrap gap-1 border-b bg-slate-50 px-3 py-2">
        {Object.entries(filters).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={`rounded px-3 py-2 text-xs font-medium ${filter === key ? 'bg-slate-900 text-white' : 'text-slate-700'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="space-y-2 bg-slate-50 p-3 text-sm">
        {loading && <p role="status">{orders.length ? 'Đang cập nhật danh sách đơn…' : 'Đang tải danh sách đơn…'}</p>}
        {error && <p role="alert" className="rounded border border-stop-200 bg-stop-50 p-3">{error.message}
          {error.status === 403 && <button type="button" className="ml-2 underline" onClick={onRefreshSession}>Làm mới phiên</button>}
        </p>}
        {!loading && !error && visible.length === 0 && <p className="p-4 text-center">
          {orders.length ? 'Không có đơn thuộc trạng thái này.' : 'Bạn chưa có đơn đặt pin.'}
          {!orders.length && <a href="#stations" className="mt-2 block font-medium underline">Tìm trạm để tạo bản nháp mới</a>}
        </p>}
        {visible.map(order => (
          <button key={order.reservation_id} type="button" onClick={() => onSelect(order.reservation_id)}
            aria-current={selectedId === order.reservation_id ? 'true' : undefined}
            className={`block w-full rounded-lg border bg-white p-3 text-left hover:border-slate-500 ${selectedId === order.reservation_id ? 'ring-1 ring-slate-900' : 'border-slate-200'}`}>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="num break-all font-semibold">{order.reservation_id}</span>
              <OrderStatusBadge status={order.status} />
            </span>
            <span className="mt-2 block">{order.station.station_id} · {getStationName(order.station)}</span>
            <span className="block">{getFamilyLabel(order.family_code)} · {order.quantity} pin</span>
            <span className="mt-2 block text-xs text-slate-600">Tạo lúc {formatUtc(order.created_at)}</span>
            <span className="block text-xs text-slate-600">Hạn giữ pin {formatUtc(order.expires_at)}</span>
            {order.cancelled_at && <span className="block text-xs">Hủy lúc {formatUtc(order.cancelled_at)}</span>}
            {order.expired_at && <span className="block text-xs">Hết hạn lúc {formatUtc(order.expired_at)}</span>}
          </button>
        ))}
      </div>
    </section>
  )
}
