import { useEffect, useId, useRef, type ReactNode } from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, PackageOpen, TriangleAlert, X, Boxes, Package, IndianRupee } from 'lucide-react'
import { type StockStatus, type Summary, money, units } from './api'

const stockLabels: Record<StockStatus, string> = {
  'in-stock': 'In stock',
  'low-stock': 'Low stock',
  'out-of-stock': 'Out of stock',
  archived: 'Archived',
}

export function StockBadge({ status }: { status: StockStatus }) {
  return <span className={`status-badge ${status}`}><span aria-hidden="true" />{stockLabels[status]}</span>
}

export function ErrorMessage({ children }: { children?: ReactNode }) {
  return children ? <div className="error-banner" role="alert"><AlertCircle size={16} />{children}</div> : null
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return <div className="empty-state"><PackageOpen size={25} aria-hidden="true" /><strong>{title}</strong>{detail && <p>{detail}</p>}</div>
}

export function Loading() {
  return <p className="loading" role="status">Loading…</p>
}

export function Metrics({ summary, showOutOfStock }: { summary: Summary; showOutOfStock?: boolean }) {
  const metrics = [
    { label: 'Total products', amount: units(summary.totalProducts), Icon: Package, tone: 'neutral' },
    { label: 'Units in stock', amount: units(summary.totalUnits), Icon: Boxes, tone: 'neutral' },
    { label: 'Low stock', amount: units(summary.lowStockProducts), Icon: TriangleAlert, tone: 'warning' },
    ...(showOutOfStock ? [{ label: 'Out of stock', amount: units(summary.outOfStockProducts), Icon: PackageOpen, tone: 'danger' }] : []),
    { label: 'Inventory value', amount: money(summary.inventoryValue), Icon: IndianRupee, tone: 'positive' },
  ]

  return <div className="metric-grid">{metrics.map(({ label, amount, Icon, tone }) => (
    <article key={label} className="metric-card">
      <div className="flex items-center justify-between gap-2">
        <span>{label}</span><span className={`metric-icon ${tone}`}><Icon size={17} aria-hidden="true" /></span>
      </div>
      <strong>{amount}</strong>
    </article>
  ))}</div>
}

export function Dialog({ title, children, onClose, busy = false, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className={wide ? 'dialog dialog-wide' : 'dialog'} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="dialog-header">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={19} /></button>
    </div>
    {children}
  </dialog>
}

export function Pagination({ page, limit, total, onPage }: {
  page: number; limit: number; total: number; onPage: (page: number) => void
}) {
  const lastPage = Math.max(1, Math.ceil(total / limit))
  return <div className="pagination">
    <span>{total ? `${units((page - 1) * limit + 1)}–${units(Math.min(page * limit, total))} of ${units(total)}` : '0 results'}</span>
    <div className="flex items-center gap-2">
      <button type="button" className="icon-button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></button>
      <button type="button" className="icon-button" aria-label="Next page" disabled={page >= lastPage} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></button>
    </div>
  </div>
}
