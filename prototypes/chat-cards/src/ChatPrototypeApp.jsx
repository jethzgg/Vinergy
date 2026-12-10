import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Loader2,
  Lock,
  MapPin,
  Send,
  User,
} from 'lucide-react'
import {
  FAMILY_CODES,
  LOCATION_PRESETS,
} from './lib/chatConstants.js'
import { deriveClarificationFromTurn } from './lib/chatClarification.js'
import {
  REVIEW_SCENARIOS,
  advanceServerClock,
  apiCancelReservation,
  apiConfirmReservation,
  apiCreateDraft,
  apiListReservations,
  apiManualSearchStations,
  apiSendChatMessage,
  getStoreSnapshot,
  resetMockStore,
  setStationStock,
  updateServerHoldMinutes,
} from './lib/chatCardsApi.js'
import DemoHeader from './components/DemoHeader.jsx'
import ScenarioBar from './components/ScenarioBar.jsx'
import { StationDetailChatCard, StationSearchChatCard } from './components/StationChatCards.jsx'
import ClarificationChatCard from './components/ClarificationChatCard.jsx'
import DraftConfirmChatCard from './components/DraftConfirmChatCard.jsx'
import ManualFormFallbackCard from './components/ManualFormFallbackCard.jsx'
import ManualFallbackPanel from './components/ManualFallbackPanel.jsx'
import LiveStockSidebar from './components/LiveStockSidebar.jsx'

const QUICK_PROMPTS = [
  'Tìm giúp tôi trạm sạc gần tôi nhất.',
  'Tìm trạm đổi pin gần tôi nhất.',
  'Đặt giúp tôi 1 pin ở trạm gần nhất.',
  'Đặt giữ 1 pin ở trạm ST-01.',
]

let nextTurnSeq = 1
const makeTurnId = () => `turn_${nextTurnSeq++}`

function extractLatestDraftId(turns) {
  let latest = null
  for (const turn of turns) {
    if (turn.role !== 'assistant' || !Array.isArray(turn.toolResults)) continue
    for (const tr of turn.toolResults) {
      if (tr.tool === 'prepare_reservation_draft' && tr.ok && tr.data?.draft?.draft_id) {
        latest = tr.data.draft.draft_id
      }
    }
  }
  return latest
}

export default function ChatPrototypeApp() {
  const [activeScenarioId, setActiveScenarioId] = useState('CONV-01')
  const [activeMode, setActiveMode] = useState('chat') // 'chat' | 'manual'
  const [session, setSession] = useState({
    demo_user: 'USER-A',
    expires_at: '2026-12-09T16:00:00Z',
    expired: false,
  })
  const [locationPresetId, setLocationPresetId] = useState('NEAR-ST-02')
  const [familyCode, setFamilyCode] = useState('FAM_A')

  const [snapshot, setSnapshot] = useState(() => getStoreSnapshot())
  const [orders, setOrders] = useState([])
  const [focusedOrderId, setFocusedOrderId] = useState(null)

  const [turns, setTurns] = useState([])
  const [inputText, setInputText] = useState('')
  const [inputError, setInputError] = useState('')
  const [chatBusy, setChatBusy] = useState(false)

  const [confirmFault, setConfirmFault] = useState(null)
  const [chatFault, setChatFault] = useState(null)

  const threadEndRef = useRef(null)
  const composerRef = useRef(null)
  const ordersSectionRef = useRef(null)

  const currentLocationObj = useMemo(
    () => LOCATION_PRESETS.find((p) => p.id === locationPresetId)?.location ?? null,
    [locationPresetId],
  )

  const latestDraftId = useMemo(() => extractLatestDraftId(turns), [turns])

  const refreshOrdersAndSnapshot = useCallback(async (targetSession) => {
    setSnapshot(getStoreSnapshot())
    if (!targetSession?.demo_user || targetSession.expired) {
      setOrders([])
      return
    }
    const res = await apiListReservations(targetSession, { delayMs: 0 })
    if (res.ok) {
      setOrders(res.body.reservations)
    } else {
      setOrders([])
    }
  }, [])

  const loadScenario = useCallback(
    async (scenarioId) => {
      const scenario = REVIEW_SCENARIOS.find((s) => s.id === scenarioId) ?? REVIEW_SCENARIOS[0]
      setActiveScenarioId(scenario.id)
      setActiveMode('chat')
      setInputText('')
      setInputError('')
      setFocusedOrderId(null)
      setChatFault(null)
      setConfirmFault(scenario.armConfirmFault ?? null)

      const nextSession = {
        demo_user: scenario.demoUser,
        expires_at: '2026-12-09T16:00:00Z',
        expired: false,
      }
      setSession(nextSession)
      setLocationPresetId(scenario.locationPresetId)
      setFamilyCode(scenario.familyCode)

      resetMockStore()
      const locObj =
        LOCATION_PRESETS.find((p) => p.id === scenario.locationPresetId)?.location ?? null

      const builtTurns = []
      let runningDraftId = null

      for (const step of scenario.turns) {
        builtTurns.push({
          id: makeTurnId(),
          role: 'user',
          text: step.message,
        })

        const res = await apiSendChatMessage(
          nextSession,
          {
            message: step.message,
            context: { location: locObj, family_code: scenario.familyCode },
          },
          { delayMs: 0, fault: step.fault ?? null, activeDraftId: runningDraftId },
        )

        if (res.ok) {
          const newDraft = res.body.tool_results?.find(
            (r) => r.tool === 'prepare_reservation_draft' && r.ok,
          )?.data?.draft
          if (newDraft?.draft_id) runningDraftId = newDraft.draft_id

          builtTurns.push({
            id: makeTurnId(),
            role: 'assistant',
            reply: res.body.reply,
            toolResults: res.body.tool_results ?? [],
            fallback: res.body.fallback ?? null,
            clarification: deriveClarificationFromTurn({
              toolResults: res.body.tool_results ?? [],
              reply: res.body.reply ?? '',
              userMessage: step.message,
              context: { location: locObj, family_code: scenario.familyCode },
              fallback: res.body.fallback ?? null,
            }),
            retryMessage: step.message,
          })
        } else {
          builtTurns.push({
            id: makeTurnId(),
            role: 'assistant',
            reply: null,
            toolResults: [],
            fallback: res.body?.fallback ?? null,
            httpError: {
              status: res.status,
              code: res.body?.error?.code ?? 'INTERNAL_ERROR',
              message: res.body?.error?.message ?? 'Lỗi dịch vụ trợ lý AI.',
              requestId: res.body?.request_id ?? null,
              retryAfter: res.headers?.['Retry-After'] ?? null,
            },
            retryMessage: step.message,
          })
        }
      }

      setTurns(builtTurns)
      await refreshOrdersAndSnapshot(nextSession)
    },
    [refreshOrdersAndSnapshot],
  )

  useEffect(() => {
    loadScenario('CONV-01')
  }, [loadScenario])

  const sendUserMessage = useCallback(
    async (rawText, overrideContext = null) => {
      const trimmed = typeof rawText === 'string' ? rawText.trim() : ''
      if (!trimmed) {
        setInputError('Vui lòng nhập nội dung câu hỏi (1–1000 ký tự).')
        composerRef.current?.focus()
        return
      }
      if (trimmed.length > 1000) {
        setInputError('Nội dung tin nhắn không được vượt quá 1000 ký tự.')
        composerRef.current?.focus()
        return
      }

      setInputError('')
      setInputText('')
      setChatBusy(true)

      const effectiveLocation =
        overrideContext && 'location' in overrideContext
          ? overrideContext.location
          : currentLocationObj
      const effectiveFamily =
        overrideContext && 'family_code' in overrideContext
          ? overrideContext.family_code
          : familyCode

      const userTurn = {
        id: makeTurnId(),
        role: 'user',
        text: trimmed,
      }
      setTurns((prev) => [...prev, userTurn])

      const faultToUse = chatFault
      if (chatFault) setChatFault(null)

      try {
        const res = await apiSendChatMessage(
          session,
          {
            message: trimmed,
            context: { location: effectiveLocation, family_code: effectiveFamily },
          },
          { delayMs: 100, fault: faultToUse, activeDraftId: latestDraftId },
        )

        if (res.ok) {
          setTurns((prev) => [
            ...prev,
            {
              id: makeTurnId(),
              role: 'assistant',
              reply: res.body.reply,
              toolResults: res.body.tool_results ?? [],
              fallback: res.body.fallback ?? null,
              clarification: deriveClarificationFromTurn({
                toolResults: res.body.tool_results ?? [],
                reply: res.body.reply ?? '',
                userMessage: trimmed,
                context: { location: effectiveLocation, family_code: effectiveFamily },
                fallback: res.body.fallback ?? null,
              }),
              retryMessage: trimmed,
            },
          ])
        } else {
          setTurns((prev) => [
            ...prev,
            {
              id: makeTurnId(),
              role: 'assistant',
              reply: null,
              toolResults: [],
              fallback: res.body?.fallback ?? null,
              httpError: {
                status: res.status,
                code: res.body?.error?.code ?? 'INTERNAL_ERROR',
                message: res.body?.error?.message ?? 'Không thể xử lý yêu cầu hội thoại.',
                requestId: res.body?.request_id ?? null,
                retryAfter: res.headers?.['Retry-After'] ?? null,
              },
              retryMessage: trimmed,
            },
          ])
        }
      } catch (err) {
        setTurns((prev) => [
          ...prev,
          {
            id: makeTurnId(),
            role: 'assistant',
            reply: null,
            toolResults: [],
            fallback: 'MANUAL_FORM',
            httpError: {
              status: 503,
              code: 'UPSTREAM_UNAVAILABLE',
              message: err?.message ?? 'Mất kết nối tới dịch vụ trợ lý hội thoại.',
              requestId: null,
              retryAfter: null,
            },
            retryMessage: trimmed,
          },
        ])
      } finally {
        setChatBusy(false)
        await refreshOrdersAndSnapshot(session)
        setTimeout(() => {
          threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
        }, 30)
      }
    },
    [chatFault, currentLocationObj, familyCode, latestDraftId, refreshOrdersAndSnapshot, session],
  )

  const handleConfirmFromCard = useCallback(
    async (payload, idempotencyKey) => {
      const faultToUse = confirmFault
      if (confirmFault) setConfirmFault(null)
      try {
        const res = await apiConfirmReservation(session, payload, idempotencyKey, {
          delayMs: 120,
          fault: faultToUse,
        })
        await refreshOrdersAndSnapshot(session)
        if (res.ok && res.body?.reservation?.reservation_id) {
          setFocusedOrderId(res.body.reservation.reservation_id)
        }
        return res
      } catch (err) {
        await refreshOrdersAndSnapshot(session)
        throw err
      }
    },
    [confirmFault, refreshOrdersAndSnapshot, session],
  )

  const handleSelectSessionUser = useCallback(
    async (demoUser) => {
      const next = demoUser
        ? { demo_user: demoUser, expires_at: '2026-12-09T16:00:00Z', expired: false }
        : { demo_user: null, expires_at: null, expired: false }
      setSession(next)
      await refreshOrdersAndSnapshot(next)
    },
    [refreshOrdersAndSnapshot],
  )

  const handleExpireSession = useCallback(async () => {
    const next = { ...session, expired: true }
    setSession(next)
    await refreshOrdersAndSnapshot(next)
  }, [refreshOrdersAndSnapshot, session])

  const handleAdvanceClock = useCallback(
    async (deltaSeconds) => {
      advanceServerClock(deltaSeconds)
      await refreshOrdersAndSnapshot(session)
    },
    [refreshOrdersAndSnapshot, session],
  )

  const handleChangeHoldMinutes = useCallback((mins) => {
    setSnapshot(updateServerHoldMinutes(mins))
  }, [])

  const handleDrainSt01 = useCallback(() => {
    setSnapshot(setStationStock('ST-01', 'FAM_A', 0))
  }, [])

  const handleCancelOrder = useCallback(
    async (reservationId) => {
      await apiCancelReservation(session, reservationId, { delayMs: 80 })
      await refreshOrdersAndSnapshot(session)
    },
    [refreshOrdersAndSnapshot, session],
  )

  const handleOpenOrder = useCallback((reservationId) => {
    setFocusedOrderId(reservationId)
    window.location.hash = `orders/${reservationId}`
    ordersSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [])

  const handleOpenOrdersList = useCallback(() => {
    window.location.hash = 'orders'
    ordersSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [])

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'ACTIVE').length,
    [orders],
  )

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <DemoHeader
        activeMode={activeMode}
        onChangeMode={setActiveMode}
        session={session}
        onSelectSessionUser={handleSelectSessionUser}
        onExpireSession={handleExpireSession}
        serverTime={snapshot.serverTime}
        holdMinutes={snapshot.holdMinutes}
        onChangeHoldMinutes={handleChangeHoldMinutes}
        onAdvanceClock={handleAdvanceClock}
        activeOrdersCount={activeOrdersCount}
      />

      <ScenarioBar
        activeScenarioId={activeScenarioId}
        onSelectScenario={loadScenario}
        confirmFault={confirmFault}
        onToggleConfirmFault={setConfirmFault}
        chatFault={chatFault}
        onToggleChatFault={setChatFault}
        onDrainSt01LastBattery={handleDrainSt01}
        onResetCurrent={() => loadScenario(activeScenarioId)}
      />

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-12">
        {/* Primary Column (8 cols on desktop): Chat Thread OR Manual Fallback Form */}
        <div className="space-y-4 lg:col-span-8">
          {activeMode === 'manual' ? (
            <ManualFallbackPanel
              locationPresetId={locationPresetId}
              onChangeLocationPreset={setLocationPresetId}
              familyCode={familyCode}
              onChangeFamilyCode={setFamilyCode}
              session={session}
              serverNowMs={snapshot.nowMs}
              stationsSnapshot={snapshot.stations}
              onManualSearch={apiManualSearchStations}
              onManualCreateDraft={(body) => apiCreateDraft(session, body)}
              onConfirmReservation={handleConfirmFromCard}
              onRestoreSession={handleSelectSessionUser}
              onOpenOrder={handleOpenOrder}
              onOpenOrdersList={handleOpenOrdersList}
              onBackToChat={() => setActiveMode('chat')}
            />
          ) : (
            <section
              aria-label="Khung hội thoại trợ lý Vinergy"
              className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              {/* Trusted App Context Bar (api_contracts.md §5.2 / NFR-04) */}
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="ctx-location-select"
                      className="flex items-center gap-1 font-medium text-slate-700"
                    >
                      <MapPin aria-hidden="true" className="size-3.5 text-swap-600" />
                      <span>Vị trí ứng dụng:</span>
                    </label>
                    <select
                      id="ctx-location-select"
                      value={locationPresetId}
                      onChange={(e) => setLocationPresetId(e.target.value)}
                      className="min-h-8 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      {LOCATION_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.shortLabel}
                        </option>
                      ))}
                    </select>

                    <label htmlFor="ctx-family-select" className="ml-1 font-medium text-slate-700">
                      Nhóm pin:
                    </label>
                    <select
                      id="ctx-family-select"
                      value={familyCode ?? ''}
                      onChange={(e) => setFamilyCode(e.target.value || null)}
                      className="num min-h-8 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      <option value="">Chưa chọn (null)</option>
                      {FAMILY_CODES.map((fam) => (
                        <option key={fam} value={fam}>
                          {fam}
                        </option>
                      ))}
                    </select>
                  </div>

                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                    <Lock aria-hidden="true" className="size-3" />
                    <span>Tọa độ &amp; user_id chỉ chèn ở server (NFR-04)</span>
                  </span>
                </div>
              </div>

              {/* Conversation Log */}
              <div
                role="log"
                aria-live="polite"
                aria-relevant="additions text"
                aria-label="Lịch sử hội thoại và các thẻ kết quả"
                className="max-h-[68vh] min-h-[420px] space-y-4 overflow-y-auto p-4"
              >
                {turns.map((turn) => {
                  if (turn.role === 'user') {
                    return (
                      <div key={turn.id} className="flex justify-end">
                        <div className="flex max-w-[85%] items-start gap-2 rounded-2xl rounded-tr-sm bg-slate-900 px-3.5 py-2.5 text-xs text-white">
                          <p className="whitespace-pre-wrap">{turn.text}</p>
                          <User aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-slate-300" />
                        </div>
                      </div>
                    )
                  }

                  return (
                    <div key={turn.id} className="space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border border-swap-200 bg-swap-50 text-swap-700">
                          <Bot aria-hidden="true" className="size-4" />
                        </div>

                        <div className="min-w-0 flex-1 space-y-2.5">
                          {turn.reply && (
                            <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
                              <p>{turn.reply}</p>
                            </div>
                          )}

                          {/* HTTP 401/403 session & CSRF recovery inside chat */}
                          {turn.httpError &&
                            (turn.httpError.code === 'SESSION_REQUIRED' ||
                              turn.httpError.code === 'SESSION_EXPIRED' ||
                              turn.httpError.code === 'CSRF_INVALID') && (
                              <div
                                role="alert"
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn-200 bg-warn-50 p-3 text-xs text-warn-700"
                              >
                                <span>
                                  <strong>{turn.httpError.code}:</strong> {turn.httpError.message}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleSelectSessionUser(session?.demo_user ?? 'USER-A')}
                                  className="min-h-8 rounded-md bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800"
                                >
                                  {turn.httpError.code === 'CSRF_INVALID'
                                    ? 'Làm mới phiên & thử lại'
                                    : 'Chọn phiên USER-A'}
                                </button>
                              </div>
                            )}

                          {/* Grounded Tool Result Cards */}
                          {turn.toolResults?.map((tr, idx) => {
                            if (!tr.ok) return null
                            if (tr.tool === 'search_stations') {
                              return (
                                <StationSearchChatCard
                                  key={`${turn.id}_search_${idx}`}
                                  data={tr.data}
                                  disabled={chatBusy}
                                  onPrepareDraft={(stId, fam) =>
                                    sendUserMessage(`Đặt giữ 1 pin ${fam} ở trạm ${stId}.`)
                                  }
                                />
                              )
                            }
                            if (tr.tool === 'get_station_detail') {
                              return (
                                <StationDetailChatCard
                                  key={`${turn.id}_detail_${idx}`}
                                  data={tr.data}
                                  disabled={chatBusy}
                                  onPrepareDraft={(stId, fam) =>
                                    sendUserMessage(`Đặt giữ 1 pin ${fam} ở trạm ${stId}.`)
                                  }
                                />
                              )
                            }
                            if (tr.tool === 'prepare_reservation_draft') {
                              const draft = tr.data.draft
                              const liveStock = snapshot.stations.find(
                                (s) => s.station_id === draft.station.station_id,
                              )?.available_batteries_by_family?.[draft.family_code]
                              const isSuperseded =
                                Boolean(latestDraftId) && draft.draft_id !== latestDraftId

                              return (
                                <DraftConfirmChatCard
                                  key={draft.draft_id}
                                  draft={draft}
                                  serverNowMs={snapshot.nowMs}
                                  liveStationStock={liveStock}
                                  isSuperseded={isSuperseded}
                                  sessionUser={session?.demo_user ?? null}
                                  onConfirmReservation={handleConfirmFromCard}
                                  onPrepareDraftAtStation={(stId, fam) =>
                                    sendUserMessage(`Đặt giữ 1 pin ${fam} ở trạm ${stId}.`)
                                  }
                                  onPrepareNearestDraft={(fam) =>
                                    sendUserMessage(`Đặt giúp tôi 1 pin ${fam} ở trạm gần nhất.`)
                                  }
                                  onChangeChoicePrompt={(curDraft) => {
                                    const alt =
                                      curDraft.station.station_id === 'ST-01' ? 'ST-03' : 'ST-01'
                                    sendUserMessage(`Thôi đổi sang đặt 1 pin ở trạm ${alt} đi.`)
                                  }}
                                  onRestoreSession={handleSelectSessionUser}
                                  onOpenOrder={handleOpenOrder}
                                  onOpenOrdersList={handleOpenOrdersList}
                                />
                              )
                            }
                            return null
                          })}

                          {/* Clarification / Guard Action Card */}
                          {turn.clarification && (
                            <ClarificationChatCard
                              clarification={turn.clarification}
                              currentLocationId={locationPresetId}
                              currentFamilyCode={familyCode}
                              disabled={chatBusy}
                              onSelectLocationPreset={setLocationPresetId}
                              onSelectFamilyCode={setFamilyCode}
                              onQuickPrompt={(msg) => sendUserMessage(msg)}
                              onOpenManualForm={() => setActiveMode('manual')}
                            />
                          )}

                          {/* MANUAL_FORM Fallback Card (3.2.1 / AE-21 / CONV-10A):
                              handles both HTTP 429/503/504 ErrorEnvelope + fallback AND HTTP 200 with fallback === "MANUAL_FORM" */}
                          {(turn.fallback === 'MANUAL_FORM' ||
                            (turn.httpError &&
                              turn.httpError.code !== 'SESSION_REQUIRED' &&
                              turn.httpError.code !== 'SESSION_EXPIRED' &&
                              turn.httpError.code !== 'CSRF_INVALID')) && (
                            <ManualFormFallbackCard
                              errorCode={
                                turn.httpError?.code ??
                                turn.toolResults?.find((r) => !r.ok)?.error?.code ??
                                'MANUAL_FORM_FALLBACK'
                              }
                              message={
                                turn.httpError?.message ??
                                turn.reply ??
                                'Trợ lý hội thoại không thể hoàn tất yêu cầu tự động.'
                              }
                              requestId={turn.httpError?.requestId ?? null}
                              retryAfter={turn.httpError?.retryAfter ?? null}
                              disabled={chatBusy}
                              onRetryMessage={
                                turn.retryMessage
                                  ? () => sendUserMessage(turn.retryMessage)
                                  : null
                              }
                              onOpenManualForm={() => setActiveMode('manual')}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}

                {chatBusy && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 aria-hidden="true" className="size-4 animate-spin text-swap-600" />
                    <span>Trợ lý đang truy vấn công cụ máy chủ…</span>
                  </div>
                )}

                <div ref={threadEndRef} />
              </div>

              {/* Quick Suggestions + Accessible Composer */}
              <div className="border-t border-slate-200 bg-slate-50 p-3">
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={chatBusy}
                      onClick={() => sendUserMessage(prompt)}
                      className="min-h-8 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    sendUserMessage(inputText)
                  }}
                  className="flex flex-col gap-2 sm:flex-row sm:items-start"
                >
                  <div className="flex-1">
                    <label htmlFor="chat-composer-input" className="sr-only">
                      Nhập câu hỏi tiếng Việt cho trợ lý Vinergy
                    </label>
                    <input
                      ref={composerRef}
                      id="chat-composer-input"
                      type="text"
                      value={inputText}
                      disabled={chatBusy}
                      onChange={(e) => {
                        setInputText(e.target.value)
                        if (inputError) setInputError('')
                      }}
                      placeholder="Nhập yêu cầu tiếng Việt (VD: Tìm trạm đổi pin gần đây, Đặt 1 pin ở ST-01...)"
                      aria-invalid={Boolean(inputError)}
                      aria-describedby={inputError ? 'chat-composer-error' : undefined}
                      className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                    />
                    {inputError && (
                      <p
                        id="chat-composer-error"
                        role="alert"
                        className="mt-1 flex items-center gap-1 text-xs text-stop-600"
                      >
                        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                        <span>{inputError}</span>
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={chatBusy}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Send aria-hidden="true" className="size-3.5" />
                    <span>Gửi tin nhắn</span>
                  </button>
                </form>
              </div>
            </section>
          )}
        </div>

        {/* Secondary Column (4 cols on desktop): Live Simulated DB Stock & Session Orders */}
        <div ref={ordersSectionRef} className="lg:col-span-4">
          <LiveStockSidebar
            stations={snapshot.stations}
            session={session}
            orders={orders}
            focusedOrderId={focusedOrderId}
            onSelectOrder={setFocusedOrderId}
            onCancelOrder={handleCancelOrder}
            busy={chatBusy}
          />
        </div>
      </main>
    </div>
  )
}
