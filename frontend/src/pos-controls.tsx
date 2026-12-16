import { useEffect, useState } from 'react'
import { Minus, Package, Plus, Search, Trash2 } from 'lucide-react'
import { api, money, units, useResource, type Category, type Page, type Product } from './api'
import { type CartProduct } from './cart'
import { type Discount, type PaymentMethod, paymentMethods, phoneSchema } from '../../backend/src/billing-schema'
import { decimal } from '../../backend/src/billing-calculation'
import { type Customer, paymentLabels } from './billing-api'
import { EmptyState, ErrorMessage, Loading, Pagination } from './ui'

export function ProductCatalog({ onAdd, cart, revision }: {
  onAdd: (product: Product) => void; cart: CartProduct[]; revision: number
}) {
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    if (search === term) return
    const timer = window.setTimeout(() => { setTerm(search); setPage(1) }, 180)
    return () => window.clearTimeout(timer)
  }, [search, term])

  const query = new URLSearchParams({ search: term, page: String(page), limit: '10' })
  if (category) query.set('categoryId', category)
  const { data, error } = useResource<Page<Product>>(`/products?${query}`, revision)
  const categories = useResource<Category[]>('/categories')

  return <section className="panel pos-catalog" aria-labelledby="pos-catalog-heading">
    <header className="panel-heading"><h2 id="pos-catalog-heading">Product catalog</h2></header>
    <div className="pos-filters">
      <label className="search-input"><Search size={17} /><span className="sr-only">Search billing products</span>
        <input type="search" placeholder="Search by name or SKU" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <label><span className="sr-only">Billing product category</span><select value={category} onChange={event => {
        setCategory(event.target.value)
        setPage(1)
      }}>
        <option value="">All categories</option>
        {categories.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    <ErrorMessage>{error || categories.error}</ErrorMessage>
    {!data && !error && <Loading />}
    {data?.total === 0 && <EmptyState title="No matching products" />}
    {!!data?.items.length && <>
      <ul className="pos-catalog-list">{data.items.map(product => {
        const remaining = product.currentStock - (cart.find(line => line.product.id === product.id)?.quantity ?? 0)
        return <li key={product.id}>
          <span className="product-icon"><Package size={17} aria-hidden="true" /></span>
          <div className="pos-product-name"><strong>{product.name}</strong><small>{product.sku} · {product.category.name}</small></div>
          <div className="pos-stock"><strong>{money(product.sellingPrice)}</strong>
            <small className={product.currentStock ? undefined : 'pos-out'}>{product.currentStock ? `${units(product.currentStock)} available` : 'Out of stock'}</small></div>
          <button type="button" className="icon-button" disabled={remaining <= 0} aria-label={`Add ${product.name}`} onClick={() => onAdd(product)}><Plus size={18} /></button>
        </li>
      })}</ul>
      <Pagination {...data} onPage={setPage} />
    </>}
  </section>
}

export function DiscountField({ label, value, onChange }: {
  label: string; value: Discount | null; onChange: (discount: Discount | null) => void
}) {
  return <div className="pos-discount">
    <label className="field">{label}<select value={value?.kind ?? ''} onChange={event => {
      const kind = event.target.value
      onChange(kind === 'FIXED' || kind === 'PERCENT' ? { kind, value: value?.value ?? '' } : null)
    }}>
      <option value="">None</option><option value="PERCENT">Percentage</option><option value="FIXED">Fixed amount</option>
    </select></label>
    {value && <label className="field">{label} value ({value.kind === 'FIXED' ? '₹' : '%'})
      <input inputMode="decimal" value={value.value} onChange={event => onChange({ ...value, value: event.target.value })} />
    </label>}
  </div>
}

export function CartLine({ line, total, discountsAllowed, overridesAllowed, onQuantity, onChange, onRemove }: {
  line: CartProduct; total?: bigint; discountsAllowed: boolean; overridesAllowed: boolean
  onQuantity: (quantity: number) => void; onChange: (fields: Partial<Pick<CartProduct, 'discount' | 'priceOverride'>>) => void
  onRemove: () => void
}) {
  const { product, quantity } = line
  const [typedQuantity, setTypedQuantity] = useState<string | null>(null)
  const validQuantity = (value: number) => Number.isInteger(value) && value >= 1 && value <= product.currentStock
  function changeQuantity(value: number) {
    setTypedQuantity(null)
    onQuantity(value)
  }
  return <li className="pos-cart-line">
    <div className="pos-line-heading">
      <div className="pos-product-name"><strong>{product.name}</strong><small>{product.sku} · {money(product.sellingPrice)} / unit</small></div>
      {total !== undefined && <strong>{money(decimal(total))}</strong>}
      <button type="button" className="icon-button" aria-label={`Remove ${product.name}`} onClick={onRemove}><Trash2 size={16} /></button>
    </div>
    <div className="pos-line-edit">
      <div className="pos-quantity">
        <button type="button" className="icon-button" aria-label={`Decrease ${product.name}`} disabled={quantity <= 1} onClick={() => changeQuantity(quantity - 1)}><Minus size={16} /></button>
        <input type="number" min="1" max={product.currentStock} step="1" aria-label={`Quantity for ${product.name}`} value={typedQuantity ?? quantity}
          aria-invalid={typedQuantity !== null && !validQuantity(Number(typedQuantity))}
          onBlur={() => setTypedQuantity(null)}
          onChange={event => {
            setTypedQuantity(event.currentTarget.value)
            if (validQuantity(event.currentTarget.valueAsNumber)) onQuantity(event.currentTarget.valueAsNumber)
          }} />
        <button type="button" className="icon-button" aria-label={`Increase ${product.name}`} disabled={quantity >= product.currentStock || !!product.archivedAt}
          onClick={() => changeQuantity(quantity + 1)}><Plus size={16} /></button>
      </div>
      {(product.archivedAt || quantity > product.currentStock) && <span className="pos-out">Only {units(product.currentStock)} available</span>}
      {(discountsAllowed || overridesAllowed) && <details className="pos-adjustment">
        <summary>Line pricing{line.discount || line.priceOverride !== null ? ' · adjusted' : ''}</summary>
        {discountsAllowed && <DiscountField label={`Item discount for ${product.name}`} value={line.discount} onChange={discount => onChange({ discount })} />}
        {overridesAllowed && <label className="field">Override selling price (₹)<input inputMode="decimal" placeholder="Use catalog price"
          value={line.priceOverride ?? ''} onChange={event => onChange({ priceOverride: event.target.value || null })} /></label>}
      </details>}
    </div>
  </li>
}

export interface CustomerDraft {
  guest: boolean
  phone: string
  name: string
  email: string
  address: string
  customer: Customer | null
}

export function CustomerFields({ value, allowGuest, onChange }: {
  value: CustomerDraft; allowGuest: boolean; onChange: (value: CustomerDraft) => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function lookup() {
    setError('')
    setMessage('')
    const result = phoneSchema.safeParse(value.phone)
    if (!result.success) {
      setError('Enter a valid Indian mobile number.')
      return
    }
    setBusy(true)
    try {
      const { customer, phone } = await api<{ customer: Customer | null; phone: string }>('/billing/customers/lookup', {
        method: 'POST', body: { phone: result.data },
      })
      onChange({ ...value, phone, customer })
      setMessage(customer ? 'Saved customer selected.' : 'No saved customer. Enter their details below.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Customer lookup failed.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="pos-section" aria-labelledby="pos-customer-heading">
    <div className="pos-section-title">
      <h3 id="pos-customer-heading">Customer</h3>
      {allowGuest && <label className="check-field"><input type="checkbox" checked={value.guest} disabled={busy}
        onChange={event => onChange({ ...value, guest: event.target.checked })} /> Guest bill</label>}
    </div>
    {!value.guest && <>
      <ErrorMessage>{error}</ErrorMessage>
      <div className="pos-customer-lookup">
        <label className="field">Mobile number<input type="tel" inputMode="tel" maxLength={30} value={value.phone} disabled={busy}
          onChange={event => { onChange({ ...value, phone: event.target.value, customer: null }); setMessage(''); setError('') }} /></label>
        <button type="button" className="button secondary" disabled={busy || !value.phone.trim()} onClick={() => void lookup()}>{busy ? 'Looking up…' : 'Find customer'}</button>
      </div>
      {message && <p className="muted" role="status">{message}</p>}
      {value.customer ? <div className="pos-saved-customer">
        <strong>{value.customer.name}</strong>{value.customer.email && <small>{value.customer.email}</small>}
        {value.customer.address && <small>{value.customer.address}</small>}
      </div> : <fieldset disabled={busy} className="form-grid">
        <label className="field">Customer name<input value={value.name} maxLength={120}
          onChange={event => onChange({ ...value, name: event.target.value })} /></label>
        <label className="field">Customer email (optional)<input type="email" value={value.email} maxLength={254}
          onChange={event => onChange({ ...value, email: event.target.value })} /></label>
        <label className="field pos-field-wide">Customer address (optional)<textarea rows={2} value={value.address} maxLength={500}
          onChange={event => onChange({ ...value, address: event.target.value })} /></label>
      </fieldset>}
    </>}
  </section>
}

export interface PaymentDraft {
  id: number
  method: PaymentMethod
  amount: string | null
  reference: string
}

export function PaymentFields({ payments, total, remaining, onChange, onAdd, onRemove }: {
  payments: PaymentDraft[]; total: bigint; remaining: bigint | null
  onChange: (id: number, changes: Partial<PaymentDraft>) => void; onAdd: () => void; onRemove: (id: number) => void
}) {
  return <section className="pos-section" aria-labelledby="pos-payment-heading">
    <div className="pos-section-title"><h3 id="pos-payment-heading">Record payment</h3>
      {total > 0n && <button type="button" className="button secondary compact" onClick={onAdd} disabled={payments.length >= 10}><Plus size={15} />Split payment</button>}
    </div>
    {total === 0n ? <p className="muted">No payment is due.</p> : <>
      <p className="muted">Record amounts already received. Card, UPI, and bank payments are confirmed outside Nutri5D.</p>
      {payments.map((payment, index) => <div className="pos-payment-row" key={payment.id}>
        <label className="field">Payment method {index + 1}<select value={payment.method} onChange={event => onChange(payment.id, { method: event.target.value as PaymentMethod })}>
          {paymentMethods.map(method => <option value={method} key={method}>{paymentLabels[method]}</option>)}
        </select></label>
        <label className="field">Payment amount {index + 1} (₹)<input inputMode="decimal" value={payment.amount ?? decimal(total)}
          onChange={event => onChange(payment.id, { amount: event.target.value })} /></label>
        <label className="field">Reference {index + 1} (optional)<input maxLength={120} value={payment.reference}
          onChange={event => onChange(payment.id, { reference: event.target.value })} /></label>
        {payments.length > 1 && <button type="button" className="icon-button" aria-label={`Remove payment ${index + 1}`} onClick={() => onRemove(payment.id)}><Trash2 size={16} /></button>}
      </div>)}
      <p className="muted">{remaining === null ? 'Enter valid payment amounts.'
        : remaining === 0n ? 'Payment total matches.'
        : remaining > 0n ? `${money(decimal(remaining))} remaining` : `Reduce recorded payments by ${money(decimal(-remaining))}`}</p>
    </>}
  </section>
}
