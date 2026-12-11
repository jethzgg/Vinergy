import { useEffect, useRef, useState } from 'react'
import { FAMILY_CODES, SAMPLE_ORIGINS } from '../../lib/searchOptions.js'

export default function ChatContext({ form, onChange, busy }) {
  const attempt = useRef(0)
  const [notice, setNotice] = useState('')
  useEffect(() => () => { attempt.current++ }, [])
  const change = fields => {
    attempt.current++
    setNotice('')
    onChange(fields)
  }
  function locate() {
    const id = ++attempt.current
    if (!navigator.geolocation) return setNotice('Hãy nhập tọa độ hoặc chọn điểm mẫu.')
    setNotice('Đang lấy vị trí…')
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (attempt.current === id) change({ lat: String(coords.latitude), lng: String(coords.longitude) })
    }, () => {
      if (attempt.current === id) setNotice('Chưa lấy được vị trí. Hãy nhập tọa độ hoặc chọn điểm mẫu.')
    }, { timeout: 8000 })
  }
  return <fieldset className="chat-context" disabled={busy}>
    <legend>Vị trí và nhóm pin</legend>
    <label>Vĩ độ <input inputMode="decimal" value={form.lat} onChange={e => change({ lat: e.target.value })}/></label>
    <label>Kinh độ <input inputMode="decimal" value={form.lng} onChange={e => change({ lng: e.target.value })}/></label>
    <label>Nhóm pin <select value={form.family_code} onChange={e => change({ family_code: e.target.value })}>
      <option value="">Chưa chọn</option>
      {FAMILY_CODES.map(f => <option key={f}>{f}</option>)}
    </select></label>
    <button type="button" onClick={locate}>Dùng vị trí hiện tại</button>
    <button type="button" onClick={() => change({ lat: String(SAMPLE_ORIGINS[0].lat), lng: String(SAMPLE_ORIGINS[0].lng) })}>Chọn LOC-01</button>
    {notice && <p role="status">{notice}</p>}
  </fieldset>
}
