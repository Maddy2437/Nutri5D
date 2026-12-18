import { ExportLink } from './export-link'
import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Copy, Pencil, Phone } from 'lucide-react'
import { newCustomerSchema } from '../../backend/src/billing-schema'
import { api, dateLabel, money, useResource, type Page } from './api'
import { errorMessage, type Customer, type Sale } from './billing-api'
import { SaleTable } from './sales'
import { Dialog, EmptyState, ErrorMessage, Loading, Pagination } from './ui'

interface CustomerRow extends Omit<Customer, 'address'> {
  createdAt: string
  purchaseCount: number
  totalSpent: string
  lastPurchase: string | null
}

interface Profile extends CustomerRow {
  address: string | null
  averageOrder: string
  firstPurchase: string | null
}

export function Customers() {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('name')
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const params = new URLSearchParams({ search, sort, page: String(page), limit: '15' })
  const { data, error } = useResource<Page<CustomerRow>>(`/customers?${params}`, revision)

  return <div className="page-content">
    <header className="page-heading"><div><h1>Customers</h1><p>Find customer profiles and their purchase history.</p></div><ExportLink name="customers" label="Export CSV" filters={{ search }} /></header>
    <section className="panel" aria-label="Customer directory">
      <form className="panel-body history-filters" onSubmit={event => {
        event.preventDefault(); setSearch(query.trim()); setPage(1)
      }}>
        <label className="field">Customer search<input type="search" maxLength={120} value={query} placeholder="Name or mobile number" onChange={event => {
          setQuery(event.target.value)
          if (!event.target.value) { setSearch(''); setPage(1) }
        }} /></label>
        <label className="field">Sort customers<select value={sort} onChange={event => { setSort(event.target.value); setPage(1) }}>
          <option value="name">Name</option><option value="spending">Highest spending</option>
          <option value="purchases">Most purchases</option><option value="recent">Last purchase</option>
        </select></label>
        <button className="button primary" type="submit">Search customers</button>
      </form>
      {error && <div className="panel-body"><ErrorMessage>{error}</ErrorMessage>
        <button className="button secondary" type="button" onClick={() => setRevision(value => value + 1)}>Retry</button></div>}
      {!data && !error && <Loading />}
      {data?.total === 0 && <EmptyState title={search ? 'No matching customers' : 'No customers yet'} detail={search ? 'Try another name or mobile number.' : 'Customer profiles are created during billing.'} />}
      {!!data?.items.length && <>
        <div className="table-scroll"><table className="sales-table">
          <thead><tr><th scope="col">Customer</th><th scope="col">Mobile</th><th scope="col">Email</th><th scope="col">Purchases</th>
            <th scope="col" className="numeric">Total spent</th><th scope="col">Last purchase</th><th scope="col">Registered</th></tr></thead>
          <tbody>{data.items.map(customer => <tr key={customer.id}>
            <th scope="row"><Link className="invoice-link" to={`/customers/${customer.id}`}>{customer.name}</Link></th>
            <td>{customer.phone}</td><td>{customer.email ?? '—'}</td><td>{customer.purchaseCount}</td>
            <td className="numeric">{money(customer.totalSpent)}</td>
            <td>{customer.lastPurchase ? dateLabel(customer.lastPurchase) : '—'}</td><td>{dateLabel(customer.createdAt)}</td>
          </tr>)}</tbody>
        </table></div>
        <Pagination {...data} onPage={setPage} />
      </>}
    </section>
  </div>
}

export function CustomerProfile({ canManage }: { canManage: boolean }) {
  const { customerId } = useParams()
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const [copyError, setCopyError] = useState('')
  const profile = useResource<Profile>(`/customers/${customerId}`, revision)
  const sales = useResource<Page<Sale>>(`/customers/${customerId}/invoices?page=${page}&limit=12`, revision)
  const customer = profile.data

  async function copyPhone(phone: string) {
    setCopyError('')
    try { await navigator.clipboard.writeText(phone); setNotice('Mobile number copied.') }
    catch { setCopyError('Copy the mobile number from the contact details.') }
  }

  return <div className="page-content">
    <Link className="back-link" to="/customers"><ArrowLeft size={17} />Customers</Link>
    <ErrorMessage>{profile.error || copyError}</ErrorMessage>
    {profile.error && <button className="button secondary" type="button" onClick={() => setRevision(value => value + 1)}>Retry</button>}
    {!customer && !profile.error && <Loading />}
    {customer && <>
      <header className="page-heading"><div><h1>{customer.name}</h1><p>Customer since {dateLabel(customer.createdAt)}</p></div>
        <div className="page-actions">
          <a className="button secondary" href={`tel:${customer.phone}`}><Phone size={16} />Call customer</a>
          <button type="button" className="button secondary" onClick={() => void copyPhone(customer.phone)}><Copy size={16} />Copy mobile</button>
          {canManage && <button type="button" className="button primary" onClick={() => { setNotice(''); setEditing(true) }}><Pencil size={16} />Edit profile</button>}
        </div>
      </header>
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="metric-grid">{[
        ['Total purchases', String(customer.purchaseCount)], ['Lifetime spending', money(customer.totalSpent)],
        ['Average order value', money(customer.averageOrder)],
        ['First purchase', customer.firstPurchase ? dateLabel(customer.firstPurchase) : '—'],
        ['Last purchase', customer.lastPurchase ? dateLabel(customer.lastPurchase) : '—'],
      ].map(([label, value]) => <article className="metric-card" key={label}>{label}<strong>{value}</strong></article>)}</div>
      <section className="panel"><header className="panel-heading"><h2>Contact details</h2></header>
        <dl className="customer-contact">
          <div><dt>Mobile</dt><dd><a className="invoice-link" href={`tel:${customer.phone}`}>{customer.phone}</a></dd></div>
          <div><dt>Email</dt><dd>{customer.email ?? '—'}</dd></div>
          <div><dt>Address</dt><dd className="preserve-lines">{customer.address ?? '—'}</dd></div>
        </dl>
      </section>
      <section className="panel" aria-label="Purchase history">
        <header className="panel-heading"><h2>Purchase history</h2></header>
        <ErrorMessage>{sales.error}</ErrorMessage>
        {!sales.data && !sales.error && <Loading />}
        {sales.data?.total === 0 && <EmptyState title="No purchases yet" />}
        {!!sales.data?.items.length && <><SaleTable sales={sales.data.items} showCustomer={false} />
          <Pagination {...sales.data} onPage={setPage} /></>}
      </section>
      {editing && <EditCustomer customer={customer} onClose={() => setEditing(false)} onSave={() => {
        setEditing(false); setNotice('Customer profile updated.'); setRevision(value => value + 1)
      }} />}
    </>}
  </div>
}

function EditCustomer({ customer, onClose, onSave }: { customer: Profile; onClose: () => void; onSave: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [draft, setDraft] = useState<Pick<Customer, 'name' | 'phone' | 'email' | 'address'>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const value = (key: string) => String(fields.get(key) ?? '').trim()
    const result = newCustomerSchema.omit({ kind: true }).safeParse({
      name: value('name'), phone: value('phone'), email: value('email') || null, address: value('address') || null,
    })
    if (!result.success) { setError(result.error.issues[0].message); return }
    setDraft(result.data); setError(''); setConfirm(true)
  }

  async function save() {
    setBusy(true)
    try { await api(`/customers/${customer.id}`, { method: 'PUT', body: draft }); onSave() }
    catch (error) { setError(errorMessage(error, 'The customer update failed.')) }
    finally { setBusy(false) }
  }

  return <Dialog title={confirm ? 'Confirm customer changes' : 'Edit customer profile'} onClose={onClose} busy={busy}>
    <div className="dialog-body form-stack">
      <ErrorMessage>{error}</ErrorMessage>
      {confirm ? <>
        <p>Save the current profile for <strong>{draft?.name}</strong> with mobile <strong>{draft?.phone}</strong>?</p>
        <div className="page-actions"><button className="button secondary" type="button" disabled={busy} onClick={() => {
          setConfirm(false); setError('')
        }}>Back to editing</button><button className="button primary" type="button" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save customer'}
        </button></div>
      </> : <form className="form-stack" onSubmit={review}>
        <label className="field">Full name<input name="name" maxLength={120} required defaultValue={draft?.name ?? customer.name} /></label>
        <label className="field">Mobile number<input name="phone" type="tel" maxLength={30} required defaultValue={draft?.phone ?? customer.phone} /></label>
        <label className="field">Email<input name="email" type="email" maxLength={254} defaultValue={draft ? draft.email ?? '' : customer.email ?? ''} /></label>
        <label className="field">Address<textarea name="address" maxLength={500} rows={3} defaultValue={draft ? draft.address ?? '' : customer.address ?? ''} /></label>
        <button className="button primary" type="submit">Review changes</button>
      </form>}
    </div>
  </Dialog>
}
