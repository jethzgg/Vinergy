import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sendChat, confirmedOrder, contextFromForm, describeError, bookingClarification } from '../../lib/chatApi.js'
import { isDefinitiveConfirmationRejection } from '../../lib/reservationsApi.js'
import { getFamilyLabel, getUserEmail } from '../../lib/searchOptions.js'
import { StationSearchChatCard, StationDetailChatCard } from './StationChatCards.jsx'
import ManualFormFallbackCard from './ManualFormFallbackCard.jsx'
import ClarificationChatCard from './ClarificationChatCard.jsx'
import DraftConfirmChatCard from './DraftConfirmChatCard.jsx'
import ChatContext from './ChatContext.jsx'
import './chat.css'

function failure(res) {
  const error = res.body?.error
  return {
    errorCode: typeof error?.code === 'string' ? error.code : 'HTTP_ERROR',
    message: [404, 405].includes(res.status) ? 'Dịch vụ chat chưa khả dụng.' :
      describeError(error) || 'Dịch vụ chat tạm gián đoạn.',
    requestId: res.headers.requestId || (typeof res.body?.request_id === 'string' ? res.body.request_id : null),
    retryAfter: res.headers.retryAfter,
    csrf: res.status === 403,
  }
}

// The form opens for review. Carry explicit filters from the failed request;
// §5.6 only accepts location and family as structured chat request context.
function manualFilters(turn) {
  const query = turn.response?.tool_results.find(r => r.ok && r.tool === 'search_stations')?.data.query
  if (query) return { service_type: query.service_type, family_code: query.family_code,
    only_open: query.only_open, radius_km: String(query.radius_km ?? '') }
  const text = turn.message.toLowerCase()
  const fields = {}
  const radius = text.match(/(\d+(?:[.,]\d+)?)\s*km\b/u)
  if (radius) fields.radius_km = radius[1].replace(',', '.')
  if (/trạm sạc|cổng sạc/u.test(text)) fields.service_type = 'CHARGING'
  else if (/đổi pin|(?:đặt|giữ).*pin/u.test(text)) fields.service_type = 'SWAPPING'
  const family = text.match(/\b(fam_a|fam_b)\b/i)
  if (family) fields.family_code = family[1].toUpperCase()
  else if (/\b(?:lfp\s*)?48v\b/i.test(text)) fields.family_code = 'FAM_A'
  else if (/\b(?:lfp\s*)?72v\b/i.test(text)) fields.family_code = 'FAM_B'
  return fields
}

export default function ChatPanel({ open, online, connectionRevision, onClose, form, onContext, selectedId, user, sessionBusy,
  sessionError, userLabel, onRefresh, onUnauthorized, onManual, onRequestLogin, api, pendingByUser, onOrderCreated }) {
  const dialog = useRef(null)
  const thread = useRef(null)
  const composer = useRef(null)
  const request = useRef(null)
  const confirmRequest = useRef(null)
  const refreshStations = useRef(onOrderCreated)
  refreshStations.current = onOrderCreated
  const restored = useRef(pendingByUser.get(user))
  const [turns, setTurns] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [latest, setLatest] = useState(null)
  const [transactions, setTransactions] = useState(() => restored.current ? {
    [restored.current.draft.draft_id]: { phase: 'unknown', message: 'Hãy đối soát yêu cầu đã gửi.' },
  } : {})
  const context = contextFromForm(form)
  const pending = pendingByUser.get(user)
  const busy = sending || sessionBusy || Object.values(transactions).some(tx => tx.phase === 'submitting')
  const chatDisabled = !online || busy || !user || Boolean(pending)
  const cancelChat = useCallback(() => {
    const current = request.current
    if (!current) return
    current.abort()
    request.current = null
    setSending(false)
    setTurns(prev => prev.map(turn => turn.id === current ? { ...turn, cancelled: true } : turn))
  }, [])
  useLayoutEffect(() => {
    setLatest(null)
    cancelChat()
  }, [form.family_code, form.lat, form.lng, selectedId, connectionRevision, cancelChat])
  useLayoutEffect(() => () => {
    request.current?.abort()
    confirmRequest.current?.abort()
  }, [])
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else {
      dialog.current?.close()
      cancelChat()
    }
  }, [open, cancelChat])
  useEffect(() => {
    if (open && thread.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [turns, transactions, open])

  function updateTx(draft, tx) {
    setTransactions(prev => ({ ...prev, [draft.draft_id]: tx }))
  }
  async function confirm(draft) {
    if (!online || !navigator.onLine || !user || busy || request.current || confirmRequest.current) return
    let attempt = pendingByUser.get(user)
    if (attempt && attempt.draft.draft_id !== draft.draft_id) return
    if (!attempt) {
      if (draft !== latest || draft.status !== 'OPEN' || Date.parse(draft.expires_at) <= Date.now() ||
          transactions[draft.draft_id] || draft.quantity !== 1) return
      const payload = Object.freeze({ draft_id: draft.draft_id, station_id: draft.station.station_id,
        family_code: draft.family_code, quantity: draft.quantity })
      attempt = { draft, payload, key: api.makeIdempotencyKey() }
      pendingByUser.set(user, attempt)
    }
    const controller = new AbortController()
    confirmRequest.current = controller
    updateTx(draft, { phase: 'submitting' })
    try {
      const res = await api.confirmReservation(attempt.payload, attempt.key, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (res.ok) {
        const order = confirmedOrder(res, attempt.payload)
        pendingByUser.delete(user)
        updateTx(draft, { phase: 'confirmed', order, replayed: res.status === 200 })
        refreshStations.current()
      } else if (res.status === 401) {
        onUnauthorized()
      } else {
        const code = res.body.error?.code
        // Only a definitive Reservation API rejection resolves a pending write.
        // A proxy error on a retry cannot settle what happened on the first POST.
        const rejected = isDefinitiveConfirmationRejection(res)
        const csrf = res.status === 403
        if (rejected) pendingByUser.delete(user)
        const retrySeconds = Number(res.headers.retryAfter)
        const retryAt = retrySeconds > 0 && Number.isFinite(retrySeconds) ? Date.now() + retrySeconds * 1000 : null
        updateTx(draft, { phase: csrf ? 'csrf' : !rejected ? 'unknown' : code === 'DRAFT_STALE' ? 'expired' : 'rejected', retryAt,
          csrf, message: describeError(res.body.error) || 'Không xác nhận được đơn.' })
      }
    } catch (error) {
      if (!controller.signal.aborted) updateTx(draft, { phase: 'unknown', message: error.message })
    } finally {
      confirmRequest.current = null
    }
  }

  async function send(raw) {
    const message = raw.trim()
    if (!message || message.length > 1000 || !navigator.onLine || chatDisabled || pendingByUser.get(user) || request.current) return
    const controller = new AbortController()
    request.current = controller
    setSending(true)
    setInput('')
    setLatest(null)
    setTurns(prev => [...prev, { id: controller, message, context, connectionRevision }])
    const finish = patch => setTurns(prev => prev.map(turn => turn.id === controller ? { ...turn, ...patch } : turn))
    try {
      const res = await sendChat(message, context, controller.signal)
      if (controller.signal.aborted) return
      if (res.status === 401) return onUnauthorized()
      if (!res.ok) return finish({ failure: failure(res) })
      const body = res.body
      const errors = body.tool_results.filter(item => !item.ok)
      if (errors.some(item => ['SESSION_REQUIRED', 'SESSION_EXPIRED'].includes(item.error.code))) return onUnauthorized()
      const drafts = body.tool_results.filter(r => r.ok && r.tool === 'prepare_reservation_draft')
      if (drafts.length > 1) throw new Error('Kết quả bản nháp không nhất quán.')
      const failed = errors.find(item => ['TOOL_NOT_ALLOWED', 'INTERNAL_ERROR'].includes(item.error.code))
      if (body.fallback || (failed && !drafts.length)) {
        return finish({ failure: { errorCode: failed?.error.code ?? 'MANUAL_FORM',
          message: describeError(failed?.error) || 'Trợ lý chưa hoàn tất yêu cầu.', requestId: res.headers.requestId } })
      }
      if (bookingClarification(message) && drafts.length) {
        return finish({ response: { ...body, tool_results: [] } })
      }
      // The server ends the turn on a successful draft. Earlier tool failures have been resolved.
      const response = drafts.length ? { ...body, tool_results: body.tool_results.filter(r => r.ok) } : body
      finish({ response })
      setLatest(drafts[0]?.data.draft ?? null)
    } catch (error) {
      if (!controller.signal.aborted) finish({ failure: { errorCode: 'CHAT_UNAVAILABLE', message: error.message } })
    } finally {
      if (request.current === controller) {
        request.current = null
        setSending(false)
      }
    }
  }

  const prepare = (id, family) => send(`Tạo bản nháp đặt 1 pin ${family} tại trạm ${id}.`)
  const detail = (id, family) => send(`Xem chi tiết trạm ${id} cho nhóm pin ${family}.`)
  function draftCard(draft, stale) {
    return <DraftConfirmChatCard key={draft.draft_id} draft={draft} transaction={transactions[draft.draft_id]}
      active={!stale && draft === latest} stale={stale} busy={!online || busy || !user} onConfirm={() => confirm(draft)}
      onOrders={onClose} onPrepare={() => prepare(draft.station.station_id, draft.family_code)} onRefresh={onRefresh}/>
  }

  function toolCard(tool, index, stale) {
    if (tool.tool === 'prepare_reservation_draft') return draftCard(tool.data.draft, stale)
    if (stale) return null
    if (tool.tool === 'search_stations') return <StationSearchChatCard key={index} data={tool.data}
      disabled={chatDisabled} onPrepareDraft={prepare} onDetail={detail}/>
    return <StationDetailChatCard key={index} data={tool.data} disabled={chatDisabled} onPrepareDraft={prepare}/>
  }

  return <dialog ref={dialog} id="vinergy-chat" className="chat-panel" aria-labelledby="chat-title"
    onCancel={e => { e.preventDefault(); onClose() }}>
    <div className="chat-shell">
      <header><div><h2 id="chat-title">Trợ lý Vinergy</h2>
        <p>Dữ liệu mô phỏng · {user ? userLabel || getUserEmail(user) : 'Chưa đăng nhập'}</p></div>
        <button onClick={onClose} aria-label="Đóng trò chuyện">Đóng</button></header>
      {!online && <p className="chat-card" role="status">Bạn đang ngoại tuyến. Kết nối mạng để hỏi dữ liệu trạm mới.</p>}
      {open && <details className="chat-settings" open={!context.location || !context.family_code || undefined}>
        <summary>Vị trí và loại pin · {context.family_code ? getFamilyLabel(context.family_code) : 'Chưa chọn'} · {context.location ?
          `${context.location.lat}, ${context.location.lng}` : 'Chưa có vị trí'}</summary>
        <ChatContext form={form} busy={busy} onChange={onContext}/>
      </details>}
      <div ref={thread} role="log" aria-live="polite" aria-relevant="additions text" className="chat-thread">
        {user && !turns.length && !restored.current && <div className="chat-card">
          <button disabled={chatDisabled} onClick={() => send('Tìm giúp tôi trạm sạc gần tôi nhất.')}>Tìm trạm sạc gần tôi</button>
          <button disabled={chatDisabled} onClick={() => send('Đặt giúp tôi 1 pin ở trạm gần nhất.')}>Chuẩn bị đặt 1 pin gần nhất</button>
        </div>}
        {!user && <div role="alert"><p>{sessionError || 'Vui lòng đăng nhập để trò chuyện với trợ lý.'}</p>
          <button onClick={() => {
            onClose()
            if (onRequestLogin) onRequestLogin()
            else requestAnimationFrame(() => document.getElementById('header-demo-user')?.focus())
          }}>Đăng nhập</button>
          <button onClick={() => onManual()}>Mở biểu mẫu thủ công</button></div>}
        {restored.current && draftCard(restored.current.draft)}
        {turns.map((turn, index) => <div className="chat-turn" key={index}>
          <p className="chat-user">{turn.message}</p>
          {turn.cancelled && <p>Đã dừng chờ phản hồi.</p>}
          {turn.failure && <>
            <ManualFormFallbackCard {...turn.failure} disabled={chatDisabled} onRetryMessage={() => send(turn.message)}
              onOpenManualForm={() => onManual(manualFilters(turn))}/>
            {turn.failure.csrf && <button onClick={onRefresh} disabled={!online || busy}>Làm mới phiên</button>}
          </>}
          {turn.response?.tool_results.filter(r => r.ok).map((tool, i) =>
            toolCard(tool, i, !online || turn.connectionRevision !== connectionRevision))}
          {turn.connectionRevision !== connectionRevision && turn.response?.tool_results.some(r =>
            r.ok && r.tool !== 'prepare_reservation_draft') && <p>Dữ liệu trạm đã cũ. Hãy hỏi lại để cập nhật.</p>}
          {turn.response && (!turn.response.tool_results.length || turn.response.tool_results.some(r => !r.ok)) &&
            <ClarificationChatCard turn={turn} context={context} busy={chatDisabled} onSend={send}
              onEdit={message => { setInput(message); composer.current?.focus() }}
              onManual={() => onManual(manualFilters(turn))}/>}
        </div>)}
        {sending && <p role="status">Đang hỏi trợ lý…</p>}
      </div>
      <form onSubmit={e => { e.preventDefault(); send(input) }} className="chat-compose">
        <label htmlFor="chat-message">Tin nhắn</label>
        <div><textarea ref={composer} id="chat-message" rows="2" value={input} maxLength={1000}
          onChange={e => setInput(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send(input)
            }
          }}/>
          {sending
            ? <button type="button" onClick={cancelChat}>Dừng chờ</button>
            : <button disabled={chatDisabled || !input.trim()}>Gửi</button>}</div>
      </form>
    </div>
  </dialog>
}
