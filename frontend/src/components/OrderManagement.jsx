import { useCallback, useEffect, useRef, useState } from 'react'
import { OrderList } from './OrderList.jsx'
import { OrderDetailPanel } from './OrderDetailPanel.jsx'
import { CancelOrderDialog } from './CancelOrderDialog.jsx'
import { getFamilyLabel } from '../lib/searchOptions.js'

// Each resource owns its request. Check the signal even if the transport has already resolved.
function useOrderRead(key, read, onUnauthorized) {
  const request = useRef(null)
  const [state, setState] = useState({})
  const refresh = useCallback(async (keepData = true) => {
    request.current?.abort()
    if (!key) {
      setState({})
      return
    }
    const controller = new AbortController()
    request.current = controller
    setState(previous => ({ key, loading: true, data: keepData && previous.key === key ? previous.data : undefined }))
    try {
      const data = await read({ signal: controller.signal })
      if (controller.signal.aborted) return
      setState({ key, data })
      return data
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.status === 401) onUnauthorized()
      else setState({ key, error })
    }
  }, [key, read, onUnauthorized])

  useEffect(() => {
    refresh()
    return () => request.current?.abort()
  }, [refresh])
  return [state.key === key ? state : { loading: Boolean(key) }, refresh]
}

export default function OrderManagement({ api, selectedId, onSelect, onUnauthorized, onRefreshSession }) {
  const [list, refreshList] = useOrderRead('history', api.listReservations, onUnauthorized)
  const readDetail = useCallback(options => api.getReservation(selectedId, options), [api, selectedId])
  const [detail, refreshDetail] = useOrderRead(selectedId, readDetail, onUnauthorized)
  const [confirmId, setConfirmId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const write = useRef(null)
  const heading = useRef(null)
  const checkedDeadlines = useRef(new Set())
  const refresh = useCallback((keepData = true) => Promise.all([
    refreshList(keepData), refreshDetail(keepData),
  ]), [refreshList, refreshDetail])

  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh
  useEffect(() => () => write.current?.abort(), [])
  useEffect(() => {
    if (selectedId) heading.current?.focus()
    setConfirmId(null)
    setNotice(null)
  }, [selectedId])

  // Re-read at each server-provided deadline once. Clock skew can leave a valid
  // ACTIVE response after that read; manual refresh remains available.
  useEffect(() => {
    if (busy || confirmId) return
    const active = [...(list.data ?? []), detail.data].filter(order => order?.status === 'ACTIVE')
    const due = active.map(order => order.expires_at)
      .filter(time => Number.isFinite(Date.parse(time)) && !checkedDeadlines.current.has(time))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0]
    if (!due) return
    const timer = setTimeout(() => {
      checkedDeadlines.current.add(due)
      refresh()
    }, Math.max(0, Date.parse(due) - Date.now()))
    return () => clearTimeout(timer)
  }, [list.data, detail.data, busy, confirmId, refresh])

  async function confirmCancel(id) {
    if (write.current || id !== selectedId || detail.data?.status !== 'ACTIVE') return
    const controller = new AbortController()
    write.current = controller
    setBusy(true)
    let message
    let csrf = false
    let uncertain = false
    let tone = 'info'
    try {
      const result = await api.cancelReservation(id, { signal: controller.signal })
      tone = result.status === 'CANCELLED' ? 'info' : 'warn'
      message = result.status === 'CANCELLED'
        ? 'Máy chủ xác nhận đơn đã hủy. Pin ' + getFamilyLabel(result.family_code) + ' đã được hoàn lại tại ' + result.station.station_id + '.'
        : 'Đơn đã hết hạn theo giờ máy chủ. Pin đã được hoàn lại.'
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.status === 401) {
        onUnauthorized()
        return
      }
      csrf = error.status === 403
      uncertain = !error.status || error.status >= 500
      tone = uncertain ? 'warn' : 'error'
      message = uncertain ? 'Chưa rõ kết quả hủy. Hãy kiểm tra trạng thái từ máy chủ.' : error.message
    }
    if (controller.signal.aborted) return
    setNotice({ id, message, csrf, uncertain, tone })
    setConfirmId(null)
    const [, current] = await latestRefresh.current(false)
    if (controller.signal.aborted) return
    write.current = null
    setBusy(false)
    if (current?.reservation_id === id) heading.current?.focus()
  }

  useEffect(() => {
    if (notice?.uncertain && notice.id === selectedId && detail.data && !busy && !detail.loading) {
      const statuses = { ACTIVE: 'đang giữ pin', CANCELLED: 'đã hủy', EXPIRED: 'hết hạn' }
      setNotice({
        id: notice.id,
        message: 'Đã đối soát với máy chủ. Trạng thái hiện tại: ' + statuses[detail.data.status] + '.',
        csrf: false,
        uncertain: false,
        tone: detail.data.status === 'EXPIRED' ? 'warn' : 'info',
      })
    }
  }, [notice, selectedId, detail.data, detail.loading, busy])

  const currentNotice = notice?.id === selectedId ? notice : null
  const orders = (list.data ?? []).map(o => (o.reservation_id === detail.data?.reservation_id ? detail.data : o))

  return (
    <main className="min-h-0 flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-5">
      <div className="mx-auto grid max-w-6xl items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <OrderList orders={orders} loading={list.loading || busy} error={list.error}
          selectedId={selectedId} onSelect={onSelect} onRefresh={refresh} onRefreshSession={onRefreshSession} />
        <OrderDetailPanel id={selectedId} order={detail.data} loading={detail.loading || busy}
          error={detail.error} notice={currentNotice} headingRef={heading}
          onRefresh={refresh} onRefreshSession={onRefreshSession} onCancel={() => setConfirmId(selectedId)} />
      </div>
      {confirmId === selectedId && confirmId && detail.data?.status === 'ACTIVE' && (
        <CancelOrderDialog reservation={detail.data} busy={busy} onClose={() => setConfirmId(null)} onConfirmCancel={confirmCancel} />
      )}
    </main>
  )
}
