import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Plus, Printer } from 'lucide-react'
import { decimal, paise } from '../../backend/src/billing-calculation'
import { dateLabel, money, units, useResource, type Page } from './api'
import { paymentLabels, paymentStatusLabels, taxLabels, type Invoice, type Sale } from './billing-api'
import { EmptyState, ErrorMessage, Loading, Pagination } from './ui'

export function SalesHistory() {
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const { data, error } = useResource<Page<Sale>>(`/sales?page=${page}&limit=15`, revision)

  return <div className="page-content">
    <header className="page-heading"><div><h1>Sales History</h1><p>Completed sales and recorded payments.</p></div>
      <Link className="button primary" to="/billing"><Plus size={17} />New bill</Link>
    </header>
    <section className="panel" aria-label="Completed sales">
      {error && <div className="panel-body"><ErrorMessage>{error}</ErrorMessage>
        <button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></div>}
      {!data && !error && <Loading />}
      {data?.total === 0 && <EmptyState title="No sales yet" detail="Completed invoices will appear here." />}
      {!!data?.items.length && <>
        <div className="table-scroll"><table className="sales-table">
          <thead><tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Date and time</th>
            <th scope="col" className="numeric">Total</th><th scope="col">Payment methods</th><th scope="col">Status</th></tr></thead>
          <tbody>{data.items.map(sale => <tr key={sale.id}>
            <th scope="row"><Link className="invoice-link" to={`/sales/${sale.id}`}>{sale.number}</Link></th>
            <td>{sale.customerName ?? 'Guest'}{sale.customerPhone && <small>{sale.customerPhone}</small>}</td>
            <td>{dateLabel(sale.createdAt, true, sale.businessTimeZone)}</td>
            <td className="numeric emphasized">{money(sale.grandTotal)}</td>
            <td>{[...new Set(sale.payments.map(payment => paymentLabels[payment.method]))].join(', ') || 'No payment due'}</td>
            <td>{paymentStatusLabels[sale.paymentStatus]}</td>
          </tr>)}</tbody>
        </table></div>
        <Pagination {...data} onPage={setPage} />
      </>}
    </section>
  </div>
}

export function InvoiceView() {
  const { invoiceId } = useParams()
  const { state } = useLocation()
  const [revision, setRevision] = useState(0)
  const { data, error } = useResource<Invoice>(invoiceId ? `/sales/${invoiceId}` : null, revision)

  return <div className="page-content invoice-page">
    <div className="invoice-controls screen-only">
      <Link className="back-link" to="/sales"><ArrowLeft size={17} />Sales History</Link>
      <div className="page-actions">
        {data && <button type="button" className="button secondary" onClick={() => window.print()}><Printer size={17} />Print / Save PDF</button>}
        <Link className="button primary" to="/billing">New bill<ArrowRight size={17} /></Link>
      </div>
    </div>
    {state?.justCompleted && <p role="status" className="notice screen-only">Sale completed. Inventory has been updated.</p>}
    {error && <><ErrorMessage>{error}</ErrorMessage><button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></>}
    {!data && !error && <Loading />}
    {data && <InvoiceDocument invoice={data} />}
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
        <strong className="invoice-status">{paymentStatusLabels[invoice.paymentStatus]}</strong></div>
    </header>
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
