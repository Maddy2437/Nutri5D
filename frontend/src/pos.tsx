import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { calculateBill, decimal, paise } from '../../backend/src/billing-calculation'
import { checkoutSchema, discountSchema, type Checkout, type CheckoutInput, type Discount, type TaxTreatment } from '../../backend/src/billing-schema'
import { ApiError, api, money, useResource, type Product, type User } from './api'
import { errorMessage, taxLabels, type Invoice, type Settings } from './billing-api'
import { addProduct, removeProduct, setQuantity, sortedCart, type CartProduct } from './cart'
import { CartLine, CustomerFields, DiscountField, PaymentFields, ProductCatalog, type CustomerDraft, type PaymentDraft } from './pos-controls'
import { EmptyState, ErrorMessage, Loading } from './ui'

const defaultCustomer: CustomerDraft = { name: '', phone: '', email: '', address: '', guest: false, customer: null }
const defaultPayment: PaymentDraft = { id: 1, method: 'CASH', amount: null, reference: '' }

function readPending(key: string): Checkout | null {
  try {
    const stored = sessionStorage.getItem(key)
    if (!stored) return null
    const result = checkoutSchema.safeParse(JSON.parse(stored))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function storePending(key: string, checkout: Checkout | null) {
  try {
    if (checkout) sessionStorage.setItem(key, JSON.stringify(checkout))
    else sessionStorage.removeItem(key)
  } catch {
    // The current tab can still retry from memory if browser storage is unavailable.
  }
}

type Totals = ReturnType<typeof calculateBill>

export function Pos({ user }: { user: User }) {
  const navigate = useNavigate()
  const storageKey = `nutri5d.checkout.${user.id}`
  const [cart, setCart] = useState<CartProduct[]>([])
  const [customer, setCustomer] = useState(defaultCustomer)
  const [cartDiscount, setCartDiscount] = useState<Discount | null>(null)
  const [tax, setTax] = useState<TaxTreatment | null>(null)
  const [payments, setPayments] = useState<PaymentDraft[]>([defaultPayment])
  const paymentIndex = useRef(1)
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState(() => readPending(storageKey))
  const [saving, setSaving] = useState(false)
  const running = useRef(false)
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const { data: settings, error: settingsError } = useResource<Settings>('/billing/settings', revision)
  const currentTax = settings?.taxTreatment === 'NONE' ? 'NONE' : tax ?? settings?.taxTreatment ?? 'NONE'
  const overridesAllowed = !!settings?.allowPriceOverrides && user.role === 'ADMIN'

  let totals: Totals | undefined
  let pricingError = ''
  const ordered = sortedCart(cart)
  if (settings && cart.length) {
    try {
      const discounts = [cartDiscount, ...cart.map(line => line.discount)]
      if (discounts.some(discount => discount && !discountSchema.safeParse(discount).success)) {
        throw new Error('Review the amount and format of each discount.')
      }
      if (!settings.allowDiscounts && discounts.some(discount => discount)) {
        throw new Error('Discounts are disabled. Clear discounts to continue.')
      }
      if (!overridesAllowed && cart.some(line => line.priceOverride !== null)) {
        throw new Error('Price overrides are disabled. Clear overrides to continue.')
      }
      totals = calculateBill(ordered.map(line => ({
        unitPrice: line.priceOverride ?? line.product.sellingPrice, quantity: line.quantity,
        gstRate: line.product.gstRate, discount: line.discount,
      })), {
        cartDiscount, taxTreatment: currentTax, pricingMode: settings.pricingMode, roundToRupee: settings.roundToRupee,
      })
    } catch (error) {
      pricingError = errorMessage(error, 'Review the quantities, prices, and discounts.')
    }
  }

  const lineTotals = new Map(ordered.map((line, index) => [line.product.id, totals?.lines[index].lineTotal]))
  const payable = totals?.grandTotal ?? 0n
  const paymentInputs = payable === 0n ? [] : payments.map(payment => ({
    method: payment.method, amount: payment.amount ?? decimal(payable), reference: payment.reference.trim() || null,
  }))
  let remaining: bigint | null
  try {
    remaining = payable - paymentInputs.reduce((sum, payment) => {
      const amount = paise(payment.amount)
      if (amount <= 0n) throw new Error('Enter a positive payment amount.')
      return sum + amount
    }, 0n)
  } catch {
    remaining = null
  }
  const unavailable = cart.some(line => line.product.archivedAt || line.quantity > line.product.currentStock)

  function editLine(productId: string, changes: Partial<Pick<CartProduct, 'discount' | 'priceOverride'>>) {
    setCart(previous => previous.map(line => line.product.id === productId ? { ...line, ...changes } : line))
  }

  async function refreshCart() {
    setRefreshing(true)
    setMessage('')
    setError('')
    try {
      const latest = await Promise.all(cart.map(async line => {
        try {
          return await api<Product>(`/products/${line.product.id}`)
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return { ...line.product, archivedAt: new Date().toISOString(), currentStock: 0 }
          throw error
        }
      }))
      const updated = new Map(latest.map(product => [product.id, product]))
      setCart(previous => previous.map(line => ({ ...line, product: updated.get(line.product.id) ?? line.product })))
      setTax(null)
      setRevision(current => current + 1)
      setMessage('Cart refreshed. Review prices, stock, and payment amounts.')
    } catch (error) {
      setError(errorMessage(error, 'Could not refresh the cart.'))
    } finally {
      setRefreshing(false)
    }
  }

  async function sendCheckout(input: Checkout) {
    if (running.current) return
    running.current = true
    setSaving(true)
    setPending(input)
    storePending(storageKey, input)
    setError('')
    try {
      const invoice = await api<Invoice>('/billing/checkout', { method: 'POST', body: input })
      storePending(storageKey, null)
      navigate(`/sales/${invoice.id}`, { replace: true, state: { justCompleted: true } })
    } catch (error) {
      const definitive = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401
      if (definitive) {
        storePending(storageKey, null)
        setPending(null)
      }
      setError(definitive ? errorMessage(error, 'Review the bill before retrying.')
        : 'The result is uncertain. Retry this same checkout to confirm the outcome.')
    } finally {
      setSaving(false)
      running.current = false
    }
  }

  function submit() {
    if (running.current || !totals || remaining !== 0n || unavailable) return
    if (customer.guest && !settings?.allowGuest) {
      setCustomer(previous => ({ ...previous, guest: false }))
      setError('Guest billing is disabled. Enter customer details.')
      return
    }
    const selected: CheckoutInput['customer'] = customer.guest ? { kind: 'guest' }
      : customer.customer ? { kind: 'existing', id: customer.customer.id }
      : { kind: 'new', name: customer.name, phone: customer.phone, email: customer.email.trim() || null, address: customer.address.trim() || null }
    const validated = checkoutSchema.safeParse({
      requestKey: crypto.randomUUID(),
      customer: selected,
      taxTreatment: currentTax,
      expectedTotal: decimal(payable),
      cartDiscount,
      items: ordered.map(line => ({
        productId: line.product.id, quantity: line.quantity, discount: line.discount, priceOverride: line.priceOverride,
      })),
      payments: paymentInputs,
    })
    if (!validated.success) {
      const first = validated.error.issues[0]
      const field = first.path.at(-1)
      setError(field === 'name' ? 'Enter the customer name.' : field === 'email' ? 'Enter a valid customer email.' : first.message)
      return
    }
    void sendCheckout(validated.data)
  }

  function clearPricingChanges() {
    setCart(previous => previous.map(line => ({ ...line, discount: null, priceOverride: null })))
    setCartDiscount(null)
  }

  if (pending) return <div className="page-content">
    <header className="page-heading"><div><h1>Confirming checkout</h1><p>Payment recorded in this bill {money(pending.expectedTotal)}.</p></div></header>
    <section className="panel pos-section">
      <ErrorMessage>{error}</ErrorMessage>
      {saving ? <p role="status">Saving invoice and updating inventory…</p> : <>
        <p>Your previous checkout is waiting for confirmation. Reusing the same checkout key prevents duplicates.</p>
        <button className="button primary" type="button" onClick={() => void sendCheckout(pending)}>Retry checkout</button>
      </>}
    </section>
  </div>

  return <div className="page-content">
    <header className="page-heading"><div><h1>New Billing</h1><p>Build the bill, record payment, and issue an invoice.</p></div>
      <Link className="button secondary" to="/sales">Sales history</Link>
    </header>
    {settingsError && <div className="pos-section"><ErrorMessage>{settingsError}</ErrorMessage>
      <button className="button secondary" type="button" onClick={() => setRevision(value => value + 1)}>Retry billing settings</button></div>}
    {message && <p role="status" className="notice">{message}</p>}
    {!settings && !settingsError && <Loading />}
    <div className="pos-grid">
      <ProductCatalog onAdd={product => setCart(previous => addProduct(previous, product))} cart={cart} revision={revision} />
      <div className="pos-order">
        {settings && <CustomerFields value={customer} allowGuest={settings.allowGuest} onChange={setCustomer} />}
        <section className="panel" aria-labelledby="pos-cart-heading">
          <header className="panel-heading"><div><h2 id="pos-cart-heading">Cart</h2><p>{cart.length} {cart.length === 1 ? 'product' : 'products'}</p></div>
            {!!cart.length && <button type="button" className="button secondary compact" disabled={refreshing} onClick={() => void refreshCart()}>
              <RefreshCw size={15} />{refreshing ? 'Refreshing…' : 'Refresh cart'}</button>}
          </header>
          {!cart.length && <EmptyState title="Your cart is empty" detail="Add products from the catalog." />}
          <ul>{cart.map(line => <CartLine key={line.product.id} line={line} total={lineTotals.get(line.product.id)}
            discountsAllowed={!!settings?.allowDiscounts} overridesAllowed={overridesAllowed}
            onQuantity={quantity => setCart(current => setQuantity(current, line.product.id, quantity))}
            onChange={changes => editLine(line.product.id, changes)}
            onRemove={() => setCart(current => removeProduct(current, line.product.id))} />)}</ul>
          {!!cart.length && settings && <div className="pos-section pos-totals">
            {settings.allowDiscounts && <DiscountField label="Cart discount" value={cartDiscount} onChange={setCartDiscount} />}
            {settings.taxTreatment !== 'NONE' && <label className="field">GST treatment<select value={currentTax} onChange={event => setTax(event.target.value as TaxTreatment)}>
              <option value="CGST_SGST">{taxLabels.CGST_SGST}</option><option value="IGST">{taxLabels.IGST}</option>
            </select></label>}
            <p className="muted">{currentTax === 'NONE' ? 'GST is off in Billing settings.'
              : settings.pricingMode === 'INCLUSIVE' ? 'Catalog prices include GST.' : 'GST is added to catalog prices.'}</p>
            <ErrorMessage>{pricingError}</ErrorMessage>
            {pricingError && <button type="button" className="button secondary compact" onClick={clearPricingChanges}>Clear discounts and overrides</button>}
            {totals && <BillBreakdown totals={totals} tax={currentTax} />}
          </div>}
        </section>
        {totals && <PaymentFields payments={payments} total={payable} remaining={remaining}
          onChange={(id, changes) => setPayments(previous => previous.map(payment => payment.id === id ? { ...payment, ...changes } : payment))}
          onAdd={() => {
            paymentIndex.current += 1
            const payment = {
              id: paymentIndex.current, method: 'UPI' as const,
              amount: remaining && remaining > 0n ? decimal(remaining) : '', reference: '',
            }
            setPayments(previous => [...previous.map(row => ({ ...row, amount: row.amount ?? decimal(payable) })), payment])
          }}
          onRemove={id => setPayments(previous => previous.filter(payment => payment.id !== id))} />}
        <div className="pos-confirm">
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <button type="button" className="button primary" disabled={!totals || remaining !== 0n || unavailable || refreshing}
            onClick={submit}>Complete sale{totals ? ` · ${money(decimal(payable))}` : ''}</button>
        </div>
      </div>
    </div>
  </div>
}

function BillBreakdown({ totals, tax }: { totals: Totals; tax: TaxTreatment }) {
  const rows: [string, bigint][] = [
    ['Subtotal', totals.subtotal], ['Item discounts', -totals.itemDiscount], ['Cart discount', -totals.cartDiscount],
    ['Taxable amount', totals.taxableAmount],
  ]
  if (tax === 'CGST_SGST') rows.push(['CGST', totals.cgst], ['SGST', totals.sgst])
  if (tax === 'IGST') rows.push(['IGST', totals.igst])
  if (totals.rounding !== 0n) rows.push(['Rounding adjustment', totals.rounding])
  rows.push(['Grand total', totals.grandTotal])

  return <dl className="bill-breakdown">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(decimal(value))}</dd></div>)}</dl>
}
