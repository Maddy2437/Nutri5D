import { ExportLink } from './export-link'
import { useState, type FormEvent } from 'react'
import { decimal, paise } from '../../backend/src/billing-calculation'
import { api, money, useResource } from './api'
import { errorMessage, paymentLabels } from './billing-api'
import { ErrorMessage, Loading } from './ui'

type Methods = Partial<Record<keyof typeof paymentLabels, string>>
type Summary = {
  invoiceCount: number; grossSales: string; discounts: string; billedTotal: string; cancelledCount: number; cancelledTotal: string; netSales: string; taxCollected: string
  salesByMethod: Methods; refundsRecorded: Methods; refundsPaidOut: Methods; supplierPayments: Methods; supplierReversals: Methods
  entries: { id: string; kind: string; amount: string; note: string }[]; cashMovement: string
  cash: { sales: string; refundsPaid: string; supplierPayments: string; supplierReversals: string; adjustments: string }
}
type Closing = { date: string; openingCash: string; expectedCash: string; countedCash: string; variance: string; note: string | null }
type Day = { date: string; summary: Summary; closing: Closing | null; suggestedOpening: string }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

// Cash movement can be negative, which the input-amount parser rejects.
const signed = (value: string) => value.startsWith('-') ? -paise(value.slice(1)) : paise(value)

const Rows = ({ title, rows }: { title: string; rows: [string, string | number][] }) =>
  <section className="panel pos-section" aria-label={title}><h2>{title}</h2>
    {rows.length ? <dl className="bill-breakdown">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p className="muted">None</p>}
  </section>
const methods = (values: Methods): [string, string][] => Object.entries(values).map(([key, value]) => [paymentLabels[key as keyof typeof paymentLabels], money(value)])

function DayView({ date, onClosed }: { date: string; onClosed: () => void }) {
  const [revision, setRevision] = useState(0)
  const result = useResource<Day>(`/daily/${date}`, revision)
  const [kept, setKept] = useState<Day>()
  const [opening, setOpening] = useState<string>()
  const [counted, setCounted] = useState('')
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  if (result.data && result.data !== kept) setKept(result.data)
  const data = result.data ?? kept
  if (!data) return result.error ? <ErrorMessage>{result.error}</ErrorMessage> : <Loading />
  const { summary: s, closing } = data
  const openingCash = opening ?? data.suggestedOpening
  const valid = (value: string) => /^\d+(\.\d{1,2})?$/.test(value)
  const expected = valid(openingCash) ? decimal(paise(openingCash) + signed(s.cashMovement)) : ''

  async function send(event: FormEvent<HTMLFormElement>, path: string, body: (data: Record<string, string>) => object, done: () => void) {
    event.preventDefault()
    const form = event.currentTarget
    setError('')
    try {
      await api(`/daily/${date}/${path}`, { method: 'POST', body: body(Object.fromEntries(new FormData(form)) as Record<string, string>) })
      form.reset(); done()
    } catch (error) { setError(errorMessage(error, 'Could not save. Reload to check before retrying.')) }
    setRevision(v => v + 1)
  }

  return <>
    <ErrorMessage>{error || result.error}</ErrorMessage>
    <button type="button" className="button secondary" onClick={() => setRevision(v => v + 1)}>Refresh figures</button>
    <Rows title="Sales summary" rows={[['Invoices', s.invoiceCount], ['Gross sales (before discounts)', money(s.grossSales)], ['Discounts', money(s.discounts)], ['Billed total', money(s.billedTotal)],
      [`Cancelled invoices (${s.cancelledCount})`, money(s.cancelledTotal)], ['Net sales', money(s.netSales)], ['Tax collected (net of cancellations)', money(s.taxCollected)]]} />
    <Rows title="Sales by payment method" rows={methods(s.salesByMethod)} />
    <Rows title="Refunds recorded" rows={methods(s.refundsRecorded)} />
    <Rows title="Refunds paid out" rows={methods(s.refundsPaidOut)} />
    <Rows title="Supplier payments" rows={methods(s.supplierPayments)} />
    <Rows title="Supplier payment reversals" rows={methods(s.supplierReversals)} />
    <Rows title="Cash drawer" rows={[['Cash sales', money(s.cash.sales)], ['Cash refunds paid', money(s.cash.refundsPaid)], ['Cash supplier payments', money(s.cash.supplierPayments)],
      ['Cash supplier reversals', money(s.cash.supplierReversals)], ['Expenses and adjustments', money(s.cash.adjustments)]]} />
    <Rows title="Cash expenses and adjustments" rows={s.entries.map((e, i) => [`${i + 1}. ${e.note}`, money(e.amount)])} />
    {closing ? <>
      <Rows title="Saved closing" rows={[['Opening cash', money(closing.openingCash)], ['Expected cash', money(closing.expectedCash)], ['Counted cash', money(closing.countedCash)], ['Difference', money(closing.variance)], ['Note', closing.note ?? 'None']]} />
      {paise(closing.openingCash) + signed(s.cashMovement) !== signed(closing.expectedCash) && <p className="notice">Cash activity was recorded after this day was closed. The saved closing is unchanged.</p>}
    </> : <>
      <form className="panel pos-section form-stack" aria-label="Add cash entry" onSubmit={event => send(event, 'entries', d => ({ requestKey: key, kind: d.kind, amount: d.amount, note: d.note }), () => setKey(crypto.randomUUID()))}>
        <h2>Add cash entry</h2>
        <label className="field">Type<select name="kind"><option value="EXPENSE">Expense</option><option value="CASH_OUT">Other cash out</option><option value="CASH_IN">Cash in</option></select></label>
        <label className="field">Amount<input name="amount" type="number" min="0.01" step="0.01" required /></label>
        <label className="field">Note<input name="note" required maxLength={400} /></label>
        <button className="button secondary">Add entry</button>
      </form>
      <form className="panel pos-section form-stack" aria-label="Close the day" onSubmit={event => send(event, 'close', d => ({ openingCash, countedCash: counted, expectedCash: expected, note: d.note || null }), onClosed)}>
        <h2>Close the day</h2>
        <label className="field">Opening cash<input type="number" min="0" step="0.01" required value={openingCash} onChange={e => setOpening(e.target.value)} /></label>
        <p>Expected cash: <strong>{expected ? money(expected) : 'enter opening cash'}</strong></p>
        <label className="field">Counted cash<input type="number" min="0" step="0.01" required value={counted} onChange={e => setCounted(e.target.value)} /></label>
        {expected && valid(counted) && <p>Difference: <strong>{money(decimal(paise(counted) - signed(expected)))}</strong></p>}
        <label className="field">Closing note<input name="note" maxLength={400} /></label>
        <label><input type="checkbox" required /> I have counted the drawer. A saved closing cannot be edited.</label>
        <button className="button primary" disabled={!expected}>Save closing</button>
      </form>
    </>}
  </>
}

const exports = [['daily', 'Daily summaries', true], ['cash-entries', 'Cash entries', true], ['sales', 'Invoices', true], ['sale-items', 'Invoice items', true], ['refunds', 'Refunds', true],
  ['purchases', 'Purchases', true], ['purchase-items', 'Purchase items', true], ['supplier-payments', 'Supplier payments', true], ['movements', 'Stock movements', true],
  ['products', 'Products', false], ['customers', 'Customers', false], ['suppliers', 'Suppliers', false]] as const

function Exports() {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  return <section className="panel pos-section form-stack" aria-label="CSV exports"><h2>CSV exports</h2>
    <label className="field">From<input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
    <label className="field">To<input type="date" value={end} onChange={e => setEnd(e.target.value)} /></label>
    <p className="muted">Leave blank for everything. Products, customers and suppliers ignore the dates.</p>
    <p>{exports.map(([name, label, dated]) => <ExportLink key={name} name={name} label={label} filters={dated ? { start, end } : {}} />)}</p>
  </section>
}

function DailyPage() {
  const [date, setDate] = useState(today)
  const [revision, setRevision] = useState(0)
  const history = useResource<Closing[]>('/closings', revision)
  return <div className="page-content">
    <header className="page-heading"><div><h1>Daily closing</h1></div></header>
    <label className="field">Business date<input type="date" value={date} max={today()} onChange={e => e.target.value && setDate(e.target.value)} /></label>
    <Exports />
    <DayView key={date} date={date} onClosed={() => setRevision(v => v + 1)} />
    <Rows title="Previous closings (latest 100)" rows={(history.data ?? []).map(c => [c.date.slice(0, 10), `Counted ${money(c.countedCash)}, difference ${money(c.variance)}`])} />
  </div>
}

export const Daily = ({ canManage }: { canManage: boolean }) =>
  canManage ? <DailyPage /> : <div className="page-content"><p>An administrator is required to view daily closing.</p></div>
