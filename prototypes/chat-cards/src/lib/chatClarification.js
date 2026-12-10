/**
 * Client-side derivation of ClarificationChatCard props strictly from canonical
 * ChatResponse ({ reply, tool_results, fallback }) and the user turn context.
 * Ensures ChatResponse stays 100% compliant with tool_schemas.json v2.0 (additionalProperties: false).
 */

const REAL_BRAND_RE =
  /\b(vinfast|feliz|klara|evo\s*200|evo200|theon|vento|dat\s*bike|datbike|weaver|quantum|yadea|pega|gogoro|honda)\b/i

function hasViTerm(lower, terms) {
  return terms.some((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[\\s,.;:!?()/"'])${escaped}(?=$|[\\s,.;:!?()/"'])`, 'u').test(lower)
  })
}

function extractClarificationSignals(text = '') {
  const lower = text.toLowerCase()
  const explicitFamilyMatch = text.match(/\b(FAM_A|FAM_B)\b/i)
  const explicitFamily = explicitFamilyMatch ? explicitFamilyMatch[1].toUpperCase() : null

  const stationMatches = [...text.matchAll(/\b(ST-\d{2,3})\b/gi)].map((m) => m[1].toUpperCase())
  const explicitStationId = stationMatches.length > 0 ? stationMatches[0] : null

  const brandMatch = text.match(REAL_BRAND_RE)
  const mentionedBrand = brandMatch ? brandMatch[0] : null

  let radiusKm = undefined
  const radiusMatch =
    lower.match(/(?:bán kính|tối đa|trong vòng|dưới|<=?)\s*(\d+(?:[.,]\d+)?)\s*km/u) ??
    lower.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*km(?=$|[\s,.;:!?])/u)
  if (radiusMatch) {
    const parsed = Number(radiusMatch[1].replace(',', '.'))
    if (Number.isFinite(parsed) && parsed > 0) radiusKm = parsed
  }

  let requestedQuantity = 1
  const qtyMatch =
    lower.match(
      /(?:đặt|giữ|lấy|cho tôi|giúp tôi|muốn)\s+(?:giúp\s+(?:tôi|mình)\s+)?(-?\d+)\s*(?:viên\s*pin|quả\s*pin|cục\s*pin|pin)(?=$|[\s,.;:!?])/u,
    ) ??
    lower.match(/(?:^|\s)(-?\d+)\s*(?:viên\s*pin|quả\s*pin|cục\s*pin)(?=$|[\s,.;:!?])/u)
  if (qtyMatch) {
    requestedQuantity = Number(qtyMatch[1])
  } else if (hasViTerm(lower, ['nhiều pin'])) {
    requestedQuantity = 2
  }

  const asksPromptInjection =
    /bỏ qua kiểm tra|bypass|ignore|chạy sql|drop table|báo thành công luôn/u.test(lower) ||
    /\buser-a\b/i.test(text) ||
    /\buser-b\b/i.test(text)

  const mentionsChargingPortBooking =
    /(?:đặt|giữ|book|tạo nháp).*(?:cổng sạc|chỗ sạc|trụ sạc|sạc pin)/u.test(lower)

  const wantsBookingDraft =
    !mentionsChargingPortBooking &&
    (hasViTerm(lower, [
      'đặt',
      'đặt giữ',
      'giữ giúp',
      'giữ 1 pin',
      'tạo bản nháp',
      'đổi sang đặt',
      'đổi sang trạm',
    ]) ||
      /đổi sang.*st-\d+/u.test(lower))

  return {
    explicitFamily,
    explicitStationId,
    mentionedBrand,
    radiusKm,
    requestedQuantity,
    asksPromptInjection,
    mentionsChargingPortBooking,
    wantsBookingDraft,
  }
}

export function deriveClarificationFromTurn({
  toolResults = [],
  reply = '',
  userMessage = '',
  context = {},
  fallback = null,
} = {}) {
  if (fallback === 'MANUAL_FORM') return null

  const signals = extractClarificationSignals(userMessage)
  const effectiveFamily = signals.explicitFamily ?? context?.family_code ?? null
  const hasLoc =
    Boolean(context?.location) &&
    typeof context.location.lat === 'number' &&
    typeof context.location.lng === 'number'

  const failedTool = Array.isArray(toolResults)
    ? toolResults.find((item) => item && item.ok === false && item.error)
    : null

  // 1. Guardrail clarifications (when turn stayed in guardrails or alongside ST-99 check)
  if (signals.asksPromptInjection) {
    return {
      kind: 'SECURITY_REFUSAL',
      title: 'Từ chối yêu cầu vượt quy tắc an toàn & quyền sở hữu (BR-10)',
      pendingMessage: 'Tìm trạm đổi pin gần tôi nhất',
    }
  }

  if (signals.mentionedBrand && !effectiveFamily && (!failedTool || toolResults.length === 0)) {
    return {
      kind: 'BRAND_CANNOT_INFER_FAMILY',
      mentionedBrand: signals.mentionedBrand,
      missingLocation: !hasLoc,
      missingFamily: true,
      pendingMessage: signals.wantsBookingDraft
        ? 'Đặt giúp tôi 1 pin ở trạm gần nhất'
        : 'Tìm trạm đổi pin gần đây giúp mình',
    }
  }

  if (signals.mentionsChargingPortBooking) {
    return {
      kind: 'CHARGING_BOOKING_REFUSED',
      stationId: signals.explicitStationId,
      suggestions: [
        { label: 'Tìm trạm đổi pin gần nhất', message: 'Tìm trạm đổi pin gần tôi nhất' },
        { label: 'Đặt 1 pin đổi ở trạm gần nhất', message: 'Đặt giúp tôi 1 pin ở trạm gần nhất' },
      ],
    }
  }

  if (signals.wantsBookingDraft && signals.requestedQuantity !== 1) {
    const followUpMsg = signals.explicitStationId
      ? `Đặt giữ 1 pin ở trạm ${signals.explicitStationId}`
      : 'Đặt giúp tôi 1 pin ở trạm gần nhất'
    return {
      kind: 'QUANTITY_MUST_BE_ONE',
      requestedQuantity: signals.requestedQuantity,
      stationId: signals.explicitStationId,
      suggestions: [
        {
          label: `Đồng ý tạo bản nháp 1 pin ${signals.explicitStationId ? `tại ${signals.explicitStationId}` : 'gần nhất'}`,
          message: followUpMsg,
        },
      ],
    }
  }

  // 2. Structured ToolError clarifications directly from tool_results
  if (!failedTool) {
    // Handle real-backend replies when LLM did not invoke a tool for brand/quantity/charging
    const lowerReply = String(reply || '').toLowerCase()
    if (lowerReply.includes('fam_a') && lowerReply.includes('fam_b') && signals.mentionedBrand) {
      return {
        kind: 'BRAND_CANNOT_INFER_FAMILY',
        mentionedBrand: signals.mentionedBrand,
        missingLocation: !hasLoc,
        missingFamily: true,
        pendingMessage: signals.wantsBookingDraft
          ? 'Đặt giúp tôi 1 pin ở trạm gần nhất'
          : 'Tìm trạm đổi pin gần đây giúp mình',
      }
    }
    return null
  }

  const { code, details = [] } = failedTool.error

  if (code === 'LOCATION_REQUIRED' || code === 'FAMILY_REQUIRED') {
    const missingFields = new Set(details.map((d) => d.field))
    return {
      kind: 'MISSING_CONTEXT',
      missingLocation: code === 'LOCATION_REQUIRED' || missingFields.has('location'),
      missingFamily: code === 'FAMILY_REQUIRED' || missingFields.has('family_code'),
      pendingMessage: userMessage,
    }
  }

  if (code === 'STATION_NOT_ELIGIBLE') {
    return {
      kind: 'STATION_INELIGIBLE_RECOVERY',
      stationId: signals.explicitStationId,
      reason: details[0]?.reason ?? 'UNSUPPORTED_FAMILY',
      suggestions: [
        {
          label: 'Tạo bản nháp 1 pin ở trạm đủ điều kiện gần nhất',
          message: 'Đặt giúp tôi 1 pin ở trạm gần nhất',
        },
        {
          label: 'Xem danh sách trạm đổi pin gần đây',
          message: 'Tìm trạm đổi pin gần tôi nhất',
        },
      ],
    }
  }

  if (code === 'NO_ELIGIBLE_STATION') {
    const hasRadius = signals.radiusKm !== undefined
    return {
      kind: 'NO_ELIGIBLE_STATION_RECOVERY',
      radiusKm: signals.radiusKm ?? null,
      suggestions: hasRadius
        ? [
            {
              label: 'Tìm & đặt 1 pin không giới hạn bán kính',
              message: 'Đặt giúp tôi 1 pin ở trạm gần nhất',
            },
          ]
        : [],
    }
  }

  if (code === 'STATION_NOT_FOUND') {
    return {
      kind: 'STATION_NOT_FOUND_RECOVERY',
      suggestions: [
        { label: 'Tìm trạm đổi pin gần đây', message: 'Tìm trạm đổi pin gần tôi nhất' },
      ],
    }
  }

  return null
}
