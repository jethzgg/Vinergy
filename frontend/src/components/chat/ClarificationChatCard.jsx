import { bookingClarification, describeError } from '../../lib/chatApi.js'

export default function ClarificationChatCard({ turn, context, busy, onSend, onEdit, onManual }) {
  const failure = turn.response.tool_results.find(result => !result.ok)?.error
  const text = turn.message.toLowerCase()
  const clarification = turn.response.reply.toLowerCase()
  const reviseRadius = !failure && /tầm đi tối đa bao nhiêu|what maximum travel distance/u.test(clarification)
  const cue = failure?.message.toLowerCase() ?? clarification
  const chooseStation = /bản nháp tại trạm nào|which station should i use for the draft/u.test(cue)
  const reviseFamily = !failure && /muốn dùng nhóm pin nào|which battery family should i use/u.test(clarification)
  const brand = /vinfast|feliz|dat bike|yadea|honda|gogoro/i.test(text)
  const guard = bookingClarification(text)
  const port = guard === 'charging' || /cổng sạc chỉ hỗ trợ|charging ports are available for search/u.test(cue)
  const quantity = failure?.details.some(d => d.reason === 'MUST_BE_ONE') || guard === 'quantity' ||
    /mỗi đơn chỉ được đặt 1 pin|each reservation is for one battery/u.test(cue)
  const missingLocation = failure?.code === 'LOCATION_REQUIRED' ||
    failure?.details.some(d => d.field === 'location') || (!failure &&
      (!turn.context.location || /chia sẻ vị trí|chọn vị trí/u.test(clarification)))
  const missingFamily = failure?.code === 'FAMILY_REQUIRED' ||
    failure?.details.some(d => d.field === 'family_code') || (!failure &&
      (!turn.context.family_code || /chọn nhóm pin|fam_a hay fam_b/u.test(clarification)))
  const resume = missingLocation || missingFamily
  const canResume = (!missingLocation || context.location) && (!missingFamily || context.family_code)
  // Free prose cannot establish a fact. Recognise context questions, render the
  // question in UI copy, and leave factual answers to the structured cards.
  const serviceQuestion = failure?.details.some(d => d.field === 'service_type') ||
    (!failure && (/sạc.*hay.*đổi pin|đổi pin.*hay.*sạc/u.test(clarification) ||
      !/đổi pin|trạm sạc|đặt|cổng sạc|chi tiết/u.test(text)))
  // A clarification is a new message in §5.6. Keep the user's original station/radius in it.
  function choice(label, instruction) {
    const message = turn.message + '\n' + instruction
    return <button disabled={busy || message.length > 1000} onClick={() => onSend(message)}>{label}</button>
  }
  const nearestChoice = choice('Chọn trạm đủ điều kiện gần nhất',
    'Đổi trạm sang trạm đổi pin đủ điều kiện gần nhất trong cùng phạm vi.')
  return <section className="chat-card" aria-label="Làm rõ yêu cầu">
    {failure && !chooseStation && <p>{describeError(failure)}</p>}
    {brand && <p>Hãy chọn nhóm pin mô phỏng FAM_A hoặc FAM_B. Hãng xe không xác định nhóm pin.</p>}
    {reviseRadius || reviseFamily ? <>
      <p>{reviseRadius ? 'Bạn muốn giới hạn tầm đi tối đa bao nhiêu? Nhập một khoảng cách theo m hoặc km.' :
        'Bạn muốn dùng nhóm pin nào? Chỉ định một nhóm FAM_A hoặc FAM_B trong yêu cầu.'}</p>
      <button disabled={busy} onClick={() => onEdit(turn.message)}>Sửa yêu cầu</button>
    </> : port ? <>
      <p>Trạm sạc chỉ hỗ trợ tra cứu và chỉ đường.</p>
      {choice('Xem cổng sạc', 'Tôi chỉ muốn tìm trạm sạc và xem chỉ đường.')}
      {choice('Tìm trạm đổi pin', 'Tôi muốn chuyển sang tìm trạm đổi pin.')}
    </> : quantity ? <>
      <p>Mỗi đơn giữ đúng một pin.</p>
      {choice('Đồng ý tạo bản nháp 1 pin', 'Tôi đổi số lượng thành đúng 1 pin.')}
    </> : chooseStation ? <>
      <p>Bạn muốn đặt tại trạm nào?</p>
      {nearestChoice}
      <button disabled={busy} onClick={() => onEdit(turn.message)}>Nhập mã trạm</button>
    </> : resume ? <>
      <p>Bổ sung {[missingLocation && 'vị trí', missingFamily && 'nhóm pin'].filter(Boolean).join(' và ')} ở mục Vị trí và nhóm pin.</p>
      <button disabled={busy || !canResume} onClick={() => onSend(turn.message)}>Tiếp tục yêu cầu</button>
    </> : serviceQuestion ? <>
      <p>Bạn muốn tìm trạm sạc hay trạm đổi pin?</p>
      {choice('Tìm trạm sạc', 'Dịch vụ tôi chọn là sạc.')}
      {choice('Tìm trạm đổi pin', 'Dịch vụ tôi chọn là đổi pin.')}
    </> : failure?.code === 'STATION_NOT_ELIGIBLE' ? nearestChoice :
      !failure && <p>Trợ lý chưa trả về dữ liệu cho yêu cầu này. Hãy bổ sung thông tin hoặc dùng biểu mẫu.</p>}
    <button onClick={onManual}>Mở biểu mẫu thủ công</button>
  </section>
}
