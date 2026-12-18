import { ExportLink } from './export-link'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { ApiError, api, money, useResource, type Page, type Product } from './api'
import { errorMessage, paymentLabels } from './billing-api'
import { EmptyState, ErrorMessage, Loading } from './ui'

type Supplier = { id: string; name: string; phone: string | null; email: string | null; address: string | null; gstin: string | null; due: string; archivedAt: string | null }
type Payment = { id: string; method: keyof typeof paymentLabels; amount: string; reference: string | null; createdAt: string; reversal: { reason: string; createdAt: string } | null }
type Purchase = {
  id: string; reference: string; date: string; supplier: { id: string; name: string }; total: string; paid: string; due: string
  status: string; subtotal: string; discount: string; tax: string; voidReason: string | null
  items: { id: string; productName: string; quantity: number; unitCost: string; discount: string; tax: string; lineTotal: string }[]
  payments: Payment[]
}
type SupplierProfile = Supplier & { payments: (Payment & { purchase: { id: string; reference: string } })[] }
const day = (value: string) => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })
const statusText: Record<string, string> = { PAID: 'Paid', PARTIALLY_PAID: 'Partially paid', UNPAID: 'Unpaid', VOID: 'Void' }

/** Keeps the last data on screen while it refreshes, so forms and messages are not wiped. */
function useKept<T>(path: string, revision: number) {
  const result = useResource<T>(path, revision)
  const [kept, setKept] = useState<T>()
  if (result.data && result.data !== kept) setKept(result.data)
  return { data: result.data ?? kept, error: result.error }
}

/** Reuses one request key for an identical submission until the server gives a definite answer, even after a reload. */
async function once<T>(path: string, body: object) {
  const slot = `nutri5d.once.${path}.${JSON.stringify(body)}`
  const requestKey = sessionStorage.getItem(slot) ?? crypto.randomUUID()
  sessionStorage.setItem(slot, requestKey)
  try {
    const result = await api<T>(path, { method: 'POST', body: { ...body, requestKey } })
    sessionStorage.removeItem(slot)
    return result
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) sessionStorage.removeItem(slot)
    throw error
  }
}

function Form({ submit, label, success, children }: { submit: (data: Record<string, string>) => Promise<unknown>; label: string; success?: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true); setError(''); setDone('')
    try {
      await submit(Object.fromEntries(new FormData(form)) as Record<string, string>)
      if (success) { form.reset(); setDone(success) }
    } catch (error) {
      const fields = error instanceof ApiError ? Object.entries(error.fields).map(([name, list]) => ` ${name}: ${list.join(' ')}`).join('') : ''
      setError(errorMessage(error, 'Could not save.') + fields)
    } finally { setBusy(false) }
  }
  return <form className="form-stack" onSubmit={onSubmit}>
    <ErrorMessage>{error}</ErrorMessage>
    {done && <p role="status" className="notice">{done}</p>}
    {children}
    <button className="button primary" disabled={busy}>{busy ? 'Saving…' : label}</button>
  </form>
}

const Field = ({ label, name, type = 'text', value, required, step }: { label: string; name: string; type?: string; value?: string | null; required?: boolean; step?: string }) =>
  <label className="field">{label}<input name={name} type={type} defaultValue={value ?? ''} required={required} step={step} min={type === 'number' ? 0 : undefined} /></label>
const Screen = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) =>
  <div className="page-content"><header className="page-heading"><div><h1>{title}</h1></div>{action}</header>{children}</div>
const Panel = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="panel pos-section" aria-label={title}><h2>{title}</h2>{children}</section>
const Table = ({ head, children }: { head: string[]; children: ReactNode }) =>
  <div className="table-scroll"><table className="category-table"><thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>

function supplierBody(data: Record<string, string>) {
  return Object.fromEntries(['name', 'phone', 'email', 'address', 'gstin'].map(key => [key, data[key].trim() || null]))
}
const SupplierFields = ({ value }: { value?: Supplier }) => <>
  <Field label="Supplier name" name="name" value={value?.name} required />
  <Field label="Phone" name="phone" value={value?.phone} />
  <Field label="Email" name="email" type="email" value={value?.email} />
  <Field label="Address" name="address" value={value?.address} />
  <Field label="GSTIN" name="gstin" value={value?.gstin} />
</>

function Suppliers() {
  const [revision, setRevision] = useState(0)
  const [search, setSearch] = useState('')
  const { data, error } = useKept<Supplier[]>('/suppliers', revision)
  const rows = data?.filter(s => `${s.name} ${s.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  return <Screen title="Suppliers" action={<Link className="button secondary" to="/purchases">Purchases</Link>}>
    <Panel title="Supplier list">
      <label className="field">Search suppliers<input value={search} onChange={e => setSearch(e.target.value)} /></label>
      <ErrorMessage>{error}</ErrorMessage>
      {!data && !error && <Loading />}
      {rows && (rows.length ? <Table head={['Name', 'Phone', 'Outstanding']}>{rows.map(s => <tr key={s.id}>
        <td><Link to={`/purchases/suppliers/${s.id}`}>{s.name}</Link></td><td>{s.phone}</td><td>{money(s.due)}</td></tr>)}</Table> : <EmptyState title="No suppliers found" />)}
    </Panel>
    <Panel title="Add supplier">
      <Form label="Add supplier" success="Supplier added." submit={async d => { await api('/suppliers', { method: 'POST', body: supplierBody(d) }); setRevision(v => v + 1) }}><SupplierFields /></Form>
    </Panel>
  </Screen>
}

function SupplierPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [revision, setRevision] = useState(0)
  const [page, setPage] = useState(1)
  const { data, error } = useKept<SupplierProfile>(`/suppliers/${id}`, revision)
  if (!data) return <Screen title="Supplier"><ErrorMessage>{error}</ErrorMessage>{!error && <Loading />}</Screen>
  return <Screen title={data.name} action={<Link className="button secondary" to="/purchases/suppliers">All suppliers</Link>}>
    <Panel title="Outstanding dues"><p><strong>{money(data.due)}</strong></p></Panel>
    <Panel title="Purchase history"><ExportLink name="purchases" label="Export purchases" filters={{ supplierId: data.id }} /><ExportLink name="supplier-payments" label="Export payments" filters={{ supplierId: data.id }} /><PurchaseList supplierId={data.id} page={page} setPage={setPage} /></Panel>
    <Panel title="Payment history (latest 100)">
      {data.payments.length ? <Table head={['Date', 'Bill', 'Method', 'Amount', 'State']}>{data.payments.map(p => <tr key={p.id}>
        <td>{day(p.createdAt)}</td><td><Link to={`/purchases/${p.purchase.id}`}>{p.purchase.reference}</Link></td><td>{paymentLabels[p.method]}</td>
        <td>{money(p.amount)}</td><td>{p.reversal ? `Reversed: ${p.reversal.reason}` : 'Recorded'}</td></tr>)}</Table> : <EmptyState title="No payments yet" />}
    </Panel>
    {!data.archivedAt && <Panel title="Edit supplier">
      <Form label="Save supplier" submit={async d => { await api(`/suppliers/${id}`, { method: 'PUT', body: supplierBody(d) }); setRevision(v => v + 1) }}><SupplierFields value={data} /></Form>
    </Panel>}
    {data.archivedAt ? <p className="notice">This supplier is archived. History is kept.</p> : <Panel title="Remove supplier">
      <p className="muted">A supplier with purchases is archived; one without is deleted. Outstanding dues block removal.</p>
      <Form label="Remove supplier" submit={async () => { await api(`/suppliers/${id}`, { method: 'DELETE' }); navigate('/purchases/suppliers') }}>
        <label><input type="checkbox" required /> I want to remove this supplier</label>
      </Form>
    </Panel>}
  </Screen>
}

function PurchaseList({ supplierId, page, setPage }: { supplierId?: string; page: number; setPage: (page: number) => void }) {
  const { data, error } = useResource<Page<Purchase>>(`/purchases?page=${page}${supplierId ? `&supplierId=${supplierId}` : ''}`)
  if (!data) return error ? <ErrorMessage>{error}</ErrorMessage> : <Loading />
  if (!data.total) return <EmptyState title="No purchases yet" />
  return <>
    <Table head={['Date', 'Bill', 'Supplier', 'Total', 'Due', 'Status']}>{data.items.map(p => <tr key={p.id}>
      <td>{day(p.date)}</td><td><Link to={`/purchases/${p.id}`}>{p.reference}</Link></td><td>{p.supplier.name}</td>
      <td>{money(p.total)}</td><td>{money(p.due)}</td><td>{statusText[p.status]}</td></tr>)}</Table>
    <p>Page {page} of {Math.ceil(data.total / data.limit)}{' '}
      <button className="button secondary compact" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>{' '}
      <button className="button secondary compact" disabled={page * data.limit >= data.total} onClick={() => setPage(page + 1)}>Next</button></p>
  </>
}

function Purchases() {
  const [page, setPage] = useState(1)
  return <Screen title="Purchases" action={<span><Link className="button secondary" to="/purchases/suppliers">Suppliers</Link>{' '}<Link className="button primary" to="/purchases/new">New purchase</Link></span>}>
    <Panel title="Purchase history"><PurchaseList page={page} setPage={setPage} /></Panel>
  </Screen>
}

type Line = { product: Product; quantity: string; unitCost: string; discount: string; tax: string }
function NewPurchase() {
  const navigate = useNavigate()
  const suppliers = useResource<Supplier[]>('/suppliers')
  const [search, setSearch] = useState('')
  const products = useResource<Page<Product>>(`/products?limit=20&search=${encodeURIComponent(search)}`)
  const [lines, setLines] = useState<Line[]>([])
  const edit = (index: number, key: keyof Line, value: string) => setLines(all => all.map((l, i) => i === index ? { ...l, [key]: value } : l))
  const total = lines.reduce((sum, l) => sum + Number(l.quantity) * Number(l.unitCost) - Number(l.discount) + Number(l.tax), 0)
  return <Screen title="New purchase" action={<Link className="button secondary" to="/purchases">Cancel</Link>}>
    <Panel title="Products">
      <label className="field">Search products<input value={search} onChange={e => setSearch(e.target.value)} /></label>
      <ErrorMessage>{products.error ?? suppliers.error}</ErrorMessage>
      {!products.data ? <Loading /> : <p>{products.data.items.filter(p => !lines.some(l => l.product.id === p.id)).map(p =>
        <button type="button" key={p.id} className="button secondary compact" onClick={() => setLines(all => [...all, { product: p, quantity: '1', unitCost: p.purchasePrice, discount: '0', tax: '0' }])}>Add {p.name}</button>)}</p>}
    </Panel>
    <Panel title="Supplier bill">
      <Form label="Confirm purchase and add stock" submit={async d => {
        if (!lines.length) throw new Error('Add at least one product.')
        const saved = await once<Purchase>('/purchases', { supplierId: d.supplierId, reference: d.reference, date: d.date,
          items: lines.map(l => ({ productId: l.product.id, quantity: Number(l.quantity), unitCost: l.unitCost, discount: l.discount || '0', tax: l.tax || '0' })) })
        navigate(`/purchases/${saved.id}`)
      }}>
        <label className="field">Supplier<select name="supplierId" required><option value="">Choose a supplier</option>{suppliers.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <Field label="Bill number" name="reference" required />
        <Field label="Bill date" name="date" type="date" required />
        {lines.map((line, index) => <fieldset key={line.product.id} className="form-stack"><legend>{line.product.name}</legend>
          {([['quantity', 'Quantity', '1'], ['unitCost', 'Unit cost', '0.01'], ['discount', 'Line discount (₹)', '0.01'], ['tax', 'Line tax (₹)', '0.01']] as const).map(([key, label, step]) =>
            <label className="field" key={key}>{label}<input type="number" required min={key === 'quantity' ? 1 : 0} step={step} value={line[key]} onChange={e => edit(index, key, e.target.value)} /></label>)}
          <button type="button" className="button secondary compact" onClick={() => setLines(all => all.filter((_, i) => i !== index))}>Remove {line.product.name}</button>
        </fieldset>)}
        <p><strong>Bill total ₹{total.toFixed(2)}</strong></p>
      </Form>
    </Panel>
  </Screen>
}

function PurchaseDetail() {
  const { id } = useParams()
  const [revision, setRevision] = useState(0)
  const { data, error } = useKept<Purchase>(`/purchases/${id}`, revision)
  if (!data) return <Screen title="Purchase"><ErrorMessage>{error}</ErrorMessage>{!error && <Loading />}</Screen>
  const reload = () => setRevision(v => v + 1)
  return <Screen title={`Bill ${data.reference}`} action={<Link className="button secondary" to="/purchases">All purchases</Link>}>
    <ErrorMessage>{error}</ErrorMessage>
    <Panel title="Summary">
      <p><Link to={`/purchases/suppliers/${data.supplier.id}`}>{data.supplier.name}</Link> · {day(data.date)} · <strong>{statusText[data.status]}</strong></p>
      <p>Subtotal {money(data.subtotal)} · Discount {money(data.discount)} · Tax {money(data.tax)}</p>
      <p>Total {money(data.total)} · Paid {money(data.paid)} · <strong>Due {money(data.due)}</strong></p>
      {data.voidReason && <p className="notice">Voided: {data.voidReason}</p>}
      <Table head={['Product', 'Qty', 'Unit cost', 'Discount', 'Tax', 'Line total']}>{data.items.map(i => <tr key={i.id}>
        <td>{i.productName}</td><td>{i.quantity}</td><td>{money(i.unitCost)}</td><td>{money(i.discount)}</td><td>{money(i.tax)}</td><td>{money(i.lineTotal)}</td></tr>)}</Table>
    </Panel>
    <Panel title="Payments">
      {!data.payments.length && <EmptyState title="No payments recorded" />}
      {data.payments.map(p => <div key={p.id}>
        <p>{day(p.createdAt)} · {paymentLabels[p.method]} · {money(p.amount)} {p.reference}</p>
        {p.reversal ? <p className="muted">Reversed on {day(p.reversal.createdAt)}: {p.reversal.reason}</p>
          : <Form label={`Reverse ${money(p.amount)} payment`} submit={async d => { await api(`/purchases/${id}/payments/${p.id}/reverse`, { method: 'POST', body: { reason: d.reason } }); reload() }}>
            <Field label="Reversal reason" name="reason" required /></Form>}
      </div>)}
    </Panel>
    {data.status !== 'VOID' && data.status !== 'PAID' && <Panel title="Record payment">
      <Form label="Record payment" success="Payment recorded." submit={async d => { await once(`/purchases/${id}/payments`, { method: d.method, amount: d.amount, reference: d.reference.trim() || null }); reload() }}>
        <Field label="Amount" name="amount" type="number" step="0.01" required />
        <label className="field">Method<select name="method">{Object.entries(paymentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <Field label="Reference (optional)" name="reference" />
      </Form>
    </Panel>}
    {data.status !== 'VOID' && <Panel title="Void purchase">
      <p className="muted">Removes this bill’s stock and dues. Reverse active payments first.</p>
      <Form label="Void purchase" submit={async d => { await api(`/purchases/${id}/void`, { method: 'POST', body: { reason: d.reason } }); reload() }}>
        <Field label="Void reason" name="reason" required /></Form>
    </Panel>}
  </Screen>
}

export function Purchasing({ canManage }: { canManage: boolean }) {
  if (!canManage) return <Screen title="Purchases"><p>An administrator is required to view suppliers and purchases.</p></Screen>
  return <Routes>
    <Route index element={<Purchases />} />
    <Route path="new" element={<NewPurchase />} />
    <Route path="suppliers" element={<Suppliers />} />
    <Route path="suppliers/:id" element={<SupplierPage />} />
    <Route path=":id" element={<PurchaseDetail />} />
  </Routes>
}
