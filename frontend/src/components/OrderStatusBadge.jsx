import { CheckCircle2, Hourglass, XCircle } from 'lucide-react'

const ORDER_META = {
  ACTIVE: {
    label: 'Đang giữ pin',
    code: 'ACTIVE',
    icon: CheckCircle2,
    cls: 'border-swap-200 bg-swap-50 text-swap-700',
  },
  CANCELLED: {
    label: 'Đã hủy',
    code: 'CANCELLED',
    icon: XCircle,
    cls: 'border-slate-300 bg-slate-100 text-slate-700',
  },
  EXPIRED: {
    label: 'Hết hạn',
    code: 'EXPIRED',
    icon: Hourglass,
    cls: 'border-warn-200 bg-warn-50 text-warn-700',
  },
}

export function OrderStatusBadge({ status, showCode = false }) {
  const meta = ORDER_META[status]
  const Icon = meta.icon
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-semibold ${meta.cls}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{meta.label}</span>
      {showCode && <span className="num text-[11px] opacity-80">({meta.code})</span>}
    </span>
  )
}
