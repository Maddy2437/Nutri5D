import { ExportLink } from './export-link'
import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Download, Plus, Printer } from 'lucide-react'
import { paymentMethods } from '../../backend/src/billing-schema'
import { decimal, paise } from '../../backend/src/billing-calculation'
import { api, dateLabel, money, units, useResource, type Page } from './api'
import { errorMessage, paymentLabels, paymentStatusLabels, taxLabels, type Invoice, type Sale } from './billing-api'
import { EmptyState, ErrorMessage, Loading, Pagination } from './ui'

const defaultFilters = { search: '', start: '', end: '', method: '', status: '', sort: 'newest' }

export function SalesHistory({ invoices = false }: { invoices?: boolean }) {
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [draft, setDraft] = useState(defaultFilters)
  const [filters, setFilters] = useState(defaultFilters)
  const params = new URLSearchParams({ page: String(page), limit: '15' })
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  const { data, error } = useResource<Page<Sale>>(`/sales?${params}`, revision)
  const update = (key: keyof typeof draft, value: string) => setDraft(previous => ({ ...previous, [key]: value }))

  return <div className="page-content">
    <header className="page-heading"><div><h1>{invoices ? 'Invoices' : 'Sales History'}</h1><p>Sales, payments and cancellations.</p></div>
      <span className="page-actions"><ExportLink name="sales" label="Export CSV" filters={filters} /><Link className="button primary" to="/billing"><Plus size={17} />New bill</Link></span>
    </header>
    <section className="panel" aria-label="Completed sales">
      <form className="panel-body history-filters" onSubmit={event => {
        event.preventDefault(); setFilters(draft); setPage(1)
      }}>
        <label className="field">Invoice search<input type="search" maxLength={120} placeholder="Invoice, customer or mobile" value={draft.search} onChange={event => update('search', event.target.value)} /></label>
        <label className="field">Start date<input type="date" value={draft.start} onChange={event => update('start', event.target.value)} /></label>
        <label className="field">End date<input type="date" value={draft.end} onChange={event => update('end', event.target.value)} /></label>
        <label className="field">Payment method<select value={draft.method} onChange={event => update('method', event.target.value)}>
          <option value="">Any method</option>{paymentMethods.map(method => <option key={method} value={method}>{paymentLabels[method]}</option>)}
        </select></label>
        <label className="field">Payment status<select value={draft.status} onChange={event => update('status', event.target.value)}>
          <option value="">Any status</option>{Object.entries(paymentStatusLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </select></label>
        <label className="field">Sort invoices<select value={draft.sort} onChange={event => update('sort', event.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          <option value="amount-high">Highest amount</option><option value="amount-low">Lowest amount</option>
        </select></label>
        <div className="page-actions"><button type="submit" className="button primary">Apply filters</button>
          <button type="button" className="button secondary" onClick={() => {
            setFilters(defaultFilters); setDraft(defaultFilters); setPage(1)
          }}>Reset filters</button></div>
      </form>
      {error && <div className="panel-body"><ErrorMessage>{error}</ErrorMessage>
        <button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></div>}
      {!data && !error && <Loading />}
      {data?.total === 0 && <EmptyState title="No matching invoices" detail="Completed invoices appear here when they match the filters." />}
      {!!data?.items.length && <>
        <SaleTable sales={data.items} />
        <Pagination {...data} onPage={setPage} />
      </>}
    </section>
  </div>
}

export function SaleTable({ sales, showCustomer = true }: { sales: Sale[]; showCustomer?: boolean }) {
  return (
        <div className="table-scroll"><table className="sales-table">
          <thead><tr><th scope="col">Invoice</th>{showCustomer && <th scope="col">Customer</th>}<th scope="col">Date and time</th>
            <th scope="col" className="numeric">Total</th><th scope="col">Payment methods</th><th scope="col">Status</th></tr></thead>
          <tbody>{sales.map(sale => <tr key={sale.id}>
            <th scope="row"><Link className="invoice-link" to={`/sales/${sale.id}`}>{sale.number}</Link></th>
            {showCustomer && <td>{sale.customerName ?? 'Guest'}{sale.customerPhone && <small>{sale.customerPhone}</small>}</td>}
            <td>{dateLabel(sale.createdAt, true, sale.businessTimeZone)}</td>
            <td className="numeric emphasized">{money(sale.grandTotal)}</td>
            <td>{[...new Set(sale.payments.map(payment => paymentLabels[payment.method]))].join(', ') || 'No payment due'}</td>
            <td>{sale.cancellation ? 'Cancelled' : paymentStatusLabels[sale.paymentStatus]}</td>
          </tr>)}</tbody>
        </table></div>
  )
}

export function InvoiceView({ canManage }: { canManage: boolean }) {
  const { invoiceId } = useParams()
  const { state } = useLocation()
  const [revision, setRevision] = useState(0)
  const { data, error } = useResource<Invoice>(invoiceId ? `/sales/${invoiceId}` : null, revision)

  return <div className="page-content invoice-page">
    <div className="invoice-controls screen-only">
      <Link className="back-link" to="/sales"><ArrowLeft size={17} />Sales History</Link>
      <div className="page-actions">
        {data && <>
          <a className="button primary" href={`/api/sales/${data.id}/pdf`} download><Download size={17} />Download PDF</a>
          <button type="button" className="button secondary" onClick={() => window.print()}><Printer size={17} />Print</button>
        </>}
        <Link className="button primary" to="/billing">New bill<ArrowRight size={17} /></Link>
      </div>
    </div>
    {state?.justCompleted && <p role="status" className="notice screen-only">Sale completed. Inventory has been updated.</p>}
    {error && <><ErrorMessage>{error}</ErrorMessage><button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></>}
    {!data && !error && <Loading />}
    {data && <InvoiceDocument invoice={data} />}
    {data && canManage && data.cancellation?.refunds.filter(refund => !refund.disbursement).map(refund =>
      <RefundPayout key={refund.paymentId} path={`/sales/${data.id}/refunds/${refund.paymentId}/paid`}
        label={`${paymentLabels[refund.method]} ${money(refund.amount)}`} onDone={() => setRevision(value => value + 1)} />)}
    {data && canManage && !data.cancellation && <CancelSale id={data.id} onDone={() => setRevision(value => value + 1)} />}
  </div>
}

function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const isGst = invoice.taxTreatment !== 'NONE'
  const amounts: [string, string][] = [
    ['Subtotal', invoice.subtotal], ['Item discounts', decimal(-paise(invoice.itemDiscount))],
    ['Cart discount', decimal(-paise(invoice.cartDiscount))], ['Taxable amount', invoice.taxableAmount],
  ]
  if (invoice.taxTreatment === 'CGST_SGST') amounts.push(['CGST', invoice.cgst], ['SGST', invoice.sgst])
  if (invoice.taxTreatment === 'IGST') amounts.push(['IGST', invoice.igst])
  if (/[1-9]/.test(invoice.rounding)) amounts.push(['Rounding adjustment', invoice.rounding])
  amounts.push(['Grand total', invoice.grandTotal], ['Amount paid', invoice.amountPaid])

  return <article className="invoice-document" aria-label={`Invoice ${invoice.number}`}>
    <header className="invoice-header">
      <div><strong className="invoice-brand">{invoice.businessName}</strong>
        {invoice.businessAddress && <p className="preserve-lines">{invoice.businessAddress}</p>}
        {invoice.businessPhone && <p>{invoice.businessPhone}</p>}
        {invoice.businessGstin && <p>GSTIN {invoice.businessGstin}</p>}
      </div>
      <div><h1>{invoice.number}</h1><p>{dateLabel(invoice.createdAt, true, invoice.businessTimeZone)}</p>
        <strong className="invoice-status">{invoice.cancellation ? 'CANCELLED' : paymentStatusLabels[invoice.paymentStatus]}</strong></div>
    </header>
    {invoice.cancellation && <section aria-label="Cancellation">
      <p><strong>Cancelled {dateLabel(invoice.cancellation.createdAt, true, invoice.businessTimeZone)}:</strong> {invoice.cancellation.reason}</p>
      <ul>{invoice.cancellation.refunds.map(refund => <li key={refund.paymentId}>{paymentLabels[refund.method]} {money(refund.amount)}: {refund.disbursement
        ? `paid out ${dateLabel(refund.disbursement.paidAt, true, invoice.businessTimeZone)}`
        : <strong>owed to customer</strong>}</li>)}</ul>
    </section>}
    <section className="invoice-customer" aria-label="Billing details">
      <div><h2>Bill to</h2><strong>{invoice.customerName ?? 'Guest'}</strong>
        {invoice.customerPhone && <p>{invoice.customerPhone}</p>}
        {invoice.customerEmail && <p>{invoice.customerEmail}</p>}
        {invoice.customerAddress && <p className="preserve-lines">{invoice.customerAddress}</p>}</div>
      {isGst && <p>{taxLabels[invoice.taxTreatment]} · {invoice.pricingMode === 'INCLUSIVE' ? 'Tax-inclusive prices' : 'Tax-exclusive prices'}</p>}
    </section>
    <div className="table-scroll invoice-lines"><table>
      <thead><tr><th scope="col">Product</th><th scope="col" className="numeric">Qty</th><th scope="col" className="numeric">Unit price</th>
        <th scope="col" className="numeric">Discount</th>{isGst && <th scope="col" className="numeric">GST</th>}
        <th scope="col" className="numeric">Line total</th></tr></thead>
      <tbody>{invoice.items.map(item => <tr key={item.id}>
        <th scope="row">{item.productName}<small>{item.sku}</small></th>
        <td className="numeric">{units(item.quantity)}</td><td className="numeric">{money(item.unitPrice)}</td>
        <td className="numeric">{money(decimal(paise(item.itemDiscount) + paise(item.cartDiscount)))}</td>
        {isGst && <td className="numeric">{money(item.taxAmount)}<small>{item.taxRate}%</small></td>}
        <td className="numeric">{money(item.lineTotal)}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="invoice-footer">
      <section aria-label="Payments"><h2>Recorded payments</h2>
        {invoice.payments.length ? <ul className="invoice-payments">{invoice.payments.map((payment, index) => <li key={index}>
          <div><strong>{paymentLabels[payment.method]}</strong>{payment.reference && <small>{payment.reference}</small>}</div>
          <strong>{money(payment.amount)}</strong>
        </li>)}</ul> : <p>No payment due.</p>}
      </section>
      <dl className="bill-breakdown">{amounts.map(([label, amount]) => <div key={label} className={label === 'Grand total' ? 'invoice-total' : undefined}>
        <dt>{label}</dt><dd>{money(amount)}</dd>
      </div>)}</dl>
    </div>
  </article>
}

function CancelSale({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="panel pos-section form-stack screen-only" aria-label="Cancel invoice" onSubmit={async event => {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason'))
    setBusy(true); setError('')
    try { await api(`/sales/${id}/cancel`, { method: 'POST', body: { reason } }); onDone() }
    catch (error) { setError(errorMessage(error, 'Could not confirm the cancellation. Reload to check before retrying.')) }
    finally { setBusy(false) }
  }}>
    <h2>Cancel invoice</h2>
    <p className="muted">Cancels the whole bill and returns all items to stock. Refunds stay marked as owed until you record the payout.</p>
    <ErrorMessage>{error}</ErrorMessage>
    <label className="field">Cancellation reason<input name="reason" required maxLength={400} /></label>
    <label><input type="checkbox" required /> The goods have been returned</label>
    <button className="button secondary" disabled={busy}>{busy ? 'Cancelling…' : 'Cancel invoice'}</button>
  </form>
}

function RefundPayout({ path, label, onDone }: { path: string; label: string; onDone: () => void }) {
  const [error, setError] = useState('')
  return <form className="panel pos-section form-stack screen-only" onSubmit={async event => {
    event.preventDefault()
    const reference = String(new FormData(event.currentTarget).get('reference')) || null
    try { await api(path, { method: 'POST', body: { reference } }); onDone() }
    catch (error) { setError(errorMessage(error, 'Could not record the payout.')) }
  }}>
    <ErrorMessage>{error}</ErrorMessage>
    <label className="field">Payout reference (optional)<input name="reference" maxLength={120} /></label>
    <label><input type="checkbox" required /> I have given back {label}</label>
    <button className="button secondary">Record {label} payout</button>
  </form>
}
