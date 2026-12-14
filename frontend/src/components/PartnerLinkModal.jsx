import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Link2, ShieldCheck, Trash2, X } from 'lucide-react'
import {
  completePartnerLink,
  revokePartnerLink,
  startPartnerLink,
} from '../lib/driverAuthApi.js'
import { useDialogFocusTrap } from '../lib/useDialogFocusTrap.js'

const DEFAULT_PARTNERS = [
  {
    partner_code: 'GREENSM',
    name: 'Xanh SM (GSM / VinFast EV)',
    fleet_note: 'Định hướng tích hợp đối tác đội xe điện VinFast (VF e34 / VF 5 / VF 8)',
    sample_driver_prefix: 'GSM-HN',
    sample_plate: '30K-888.68',
  },
  {
    partner_code: 'GRAB',
    name: 'Grab Driver (GrabCar / GrabBike EV)',
    fleet_note: 'Mô phỏng luồng OAuth đối tác Grab Driver (chờ hợp tác B2B)',
    sample_driver_prefix: 'GRB-VN',
    sample_plate: '29H-512.34',
  },
  {
    partner_code: 'BE',
    name: 'Be Driver (beCar / beBike EV)',
    fleet_note: 'Mô phỏng luồng OAuth đối tác Be Driver (chờ hợp tác B2B)',
    sample_driver_prefix: 'BED-HN',
    sample_plate: '30G-409.12',
  },
]

export default function PartnerLinkModal({
  open,
  user,
  partners,
  links,
  onClose,
  onLinksChanged,
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [consent, setConsent] = useState(null)
  const [driverIdInput, setDriverIdInput] = useState('')
  const [plateInput, setPlateInput] = useState('')

  const request = useRef(null)
  const panel = useRef(null)
  const close = useRef(null)
  useDialogFocusTrap(panel, close, onClose)
  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    return () => controller.abort()
  }, [])

  if (!open) return null

  const catalog = partners?.length ? partners : DEFAULT_PARTNERS
  const activeCodes = new Set((links || []).map((l) => l.partner_code))

  const handleStartLink = async (partner) => {
    const { signal } = request.current
    setBusy(true)
    setError('')
    try {
      const res = await startPartnerLink(partner.partner_code, { signal })
      if (signal.aborted) return
      if (!res.ok) {
        setError(res.body?.error?.message || 'Không thể khởi tạo phiên liên kết đối tác.')
        return
      }
      setConsent({
        partner: res.body.partner || partner,
        linkState: res.body.link_state,
        roadmapNotice: res.body.roadmap_notice,
      })
      setDriverIdInput('')
      setPlateInput(partner.sample_plate || '')
    } catch {
      if (!signal.aborted) setError('Lỗi kết nối khi khởi tạo liên kết đối tác.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  const handleCompleteLink = async (e) => {
    e.preventDefault()
    if (!consent) return
    const { signal } = request.current
    setBusy(true)
    setError('')
    try {
      const payload = { link_state: consent.linkState }
      if (driverIdInput.trim()) payload.external_driver_id = driverIdInput.trim()
      if (plateInput.trim()) payload.vehicle_plate = plateInput.trim()
      const res = await completePartnerLink(consent.partner.partner_code, payload, { signal })
      if (signal.aborted) return
      if (!res.ok) {
        setError(res.body?.error?.message || 'Không thể hoàn tất liên kết đối tác.')
        return
      }
      setConsent(null)
      await onLinksChanged?.()
    } catch {
      if (!signal.aborted) setError('Lỗi kết nối khi hoàn tất liên kết đối tác.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  const handleRevoke = async (linkId) => {
    const { signal } = request.current
    setBusy(true)
    setError('')
    try {
      const res = await revokePartnerLink(linkId, { signal })
      if (signal.aborted) return
      if (!res.ok) {
        setError(res.body?.error?.message || 'Không thể hủy liên kết đối tác.')
        return
      }
      await onLinksChanged?.()
    } catch {
      if (!signal.aborted) setError('Lỗi kết nối khi hủy liên kết đối tác.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="partner-link-title"
      className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-lg rounded-xl bg-white shadow-xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Link2 aria-hidden="true" className="size-4 text-emerald-600" />
            <h2 id="partner-link-title" className="text-base font-bold text-slate-900">
              Liên kết tài khoản tài xế đối tác
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setConsent(null)
              setError('')
              onClose()
            }}
            ref={close}
            aria-label="Đóng hộp thoại liên kết đối tác"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-sm">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <p className="font-semibold">
              Chế độ mô phỏng đối tác (Partnership Roadmap — Hệ sinh thái xe điện VinFast / Xanh SM / Grab)
            </p>
            <p className="mt-1 text-amber-800">
              Luồng OAuth liên kết, kiểm tra <code>link_state</code> chống CSRF và lưu DB chạy đầy đủ.
              Khi ký hợp tác B2B với đối tác thật, hệ thống chỉ cần trỏ sang cổng Partner OAuth chính thức.
            </p>
          </div>

          {user && (
            <p className="text-xs text-slate-600">
              Tài khoản Vinergy hiện tại:{' '}
              <strong className="text-slate-900">{user.display_name || user.user_id}</strong>
              {user.email ? ` (${user.email})` : ''}
            </p>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          {consent ? (
            <form onSubmit={handleCompleteLink} className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="flex items-center gap-2 text-emerald-800">
                <ShieldCheck className="size-4 shrink-0" />
                <p className="font-semibold">Ủy quyền mô phỏng — {consent.partner.name}</p>
              </div>
              <p className="text-xs text-slate-600">{consent.partner.fleet_note}</p>
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  Mã tài xế đối tác (để trống để tự sinh mã mẫu):
                  <input
                    type="text"
                    value={driverIdInput}
                    onChange={(e) => setDriverIdInput(e.target.value)}
                    placeholder={`${consent.partner.sample_driver_prefix}-48219`}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Biển số xe điện:
                  <input
                    type="text"
                    value={plateInput}
                    onChange={(e) => setPlateInput(e.target.value)}
                    placeholder={consent.partner.sample_plate}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConsent(null)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {busy ? 'Đang liên kết…' : 'Đồng ý ủy quyền & Liên kết'}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Đã liên kết ({links?.length || 0})
                </h3>
                {!links?.length ? (
                  <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
                    Chưa có tài khoản tài xế đối tác nào được liên kết.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {links.map((item) => (
                      <li
                        key={item.link_id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
                            <span className="truncate text-xs font-semibold text-slate-900">
                              {item.partner_name}
                            </span>
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Mô phỏng
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            Mã tài xế: <code>{item.external_driver_id}</code>
                            {item.vehicle_plate ? ` · Biển số: ${item.vehicle_plate}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRevoke(item.link_id)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                        >
                          <Trash2 className="size-3" />
                          Hủy
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Chọn đối tác để liên kết
                </h3>
                <div className="space-y-2">
                  {catalog.map((partner) => {
                    const linked = activeCodes.has(partner.partner_code)
                    return (
                      <div
                        key={partner.partner_code}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900">{partner.name}</p>
                          <p className="text-[11px] text-slate-500">{partner.fleet_note}</p>
                        </div>
                        <button
                          type="button"
                          disabled={busy || linked}
                          onClick={() => handleStartLink(partner)}
                          className="shrink-0 rounded-md border border-emerald-600 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:border-slate-200 disabled:text-slate-400"
                        >
                          {linked ? 'Đã liên kết' : 'Liên kết'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
