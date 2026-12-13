import { useEffect, useState } from 'react'
import { formatUtc } from '../../lib/formatUtc.js'
import { OrderStatusBadge } from '../OrderStatusBadge.jsx'
import { buildDirectionsUrl } from './StationChatCards.jsx'
import { getFamilyLabel, getStationName } from '../../lib/searchOptions.js'

export default function DraftConfirmChatCard({ draft, transaction, active, stale, busy, onConfirm, onPrepare, onOrders, onRefresh }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const deadline = transaction?.retryAt ?? (active && !transaction && draft.status === 'OPEN' ? Date.parse(draft.expires_at) : null)
    if (!deadline) return
    const delay = deadline - Date.now()
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, delay + 1))
    return () => clearTimeout(timer)
  }, [active, draft, transaction])
  const expired = draft.status === 'EXPIRED' || Date.parse(draft.expires_at) <= Math.max(now, Date.now())
  const phase = transaction?.phase ?? (!active ? 'superseded' :
    draft.status === 'USED' ? 'rejected' : expired ? 'expired' : 'ready')
  const order = transaction?.order
  return (
    <article className="chat-card" aria-label="Bản nháp đặt pin">
      <h3>Bản nháp đặt pin</h3>
      <p>{draft.station.station_id}{draft.station.name && ' · ' + getStationName(draft.station)}</p>
      <p>{getFamilyLabel(draft.family_code)} · {draft.quantity} pin{draft.hold_minutes && ` · Giữ ${draft.hold_minutes} phút sau xác nhận`}</p>
      {draft.expires_at && <p>Hạn bản nháp · {formatUtc(draft.expires_at)}</p>}
      <p className="num">draft_id · {draft.draft_id}</p>
      {phase === 'confirmed' ? <div role="status">
        <h3>Đã xác nhận đơn · {order.reservation_id}</h3>
        <OrderStatusBadge status={order.status} showCode />
        <p>Hạn giữ · {formatUtc(order.expires_at)}</p>
        {transaction.replayed && <p>Đã đối soát bằng khóa ban đầu.</p>}
        <a href={buildDirectionsUrl(order.station.coordinates)} target="_blank" rel="noopener noreferrer">Chỉ đường</a>
        <a href={'#orders/' + order.reservation_id} onClick={onOrders}>Xem đơn của tôi</a>
      </div> : <>
        <p>Bản nháp chưa giữ tồn kho.</p>
        {phase === 'ready' && <button disabled={busy} onClick={onConfirm}>Xác nhận đặt 1 pin</button>}
        {phase === 'submitting' && <p role="status">Đang gửi xác nhận…</p>}
        {phase === 'superseded' && (stale ? <div>
          <p>Mất kết nối. Hãy tạo bản nháp mới để cập nhật tồn kho.</p>
          <button disabled={busy} onClick={onPrepare}>Tạo bản nháp mới</button>
        </div> : <p>Đã thay đổi lựa chọn. Bản nháp cũ đã bị thay thế.</p>)}
        {['unknown', 'csrf'].includes(phase) && <div role="alert">
          <h3>{phase === 'csrf' ? 'Cần làm mới phiên đăng nhập' : 'Chưa rõ kết quả'}</h3><p>{transaction.message}</p>
          <button disabled={busy || transaction.retryAt > Math.max(now, Date.now())} onClick={onConfirm}>Đối soát bằng khóa cũ</button>
        </div>}
        {transaction?.csrf && <button disabled={busy} onClick={onRefresh}>Làm mới phiên</button>}
        {(phase === 'expired' || phase === 'rejected') && <div role="alert">
          <p>{transaction?.message || (expired ? 'Bản nháp đã hết hạn.' : 'Bản nháp đã được sử dụng.')}</p>
          <button disabled={busy} onClick={onPrepare}>Tạo bản nháp mới</button>
        </div>}
        {['unknown', 'csrf', 'rejected'].includes(phase) && <a href="#orders" onClick={onOrders}>Kiểm tra Đơn của tôi</a>}
      </>}
    </article>
  )
}
