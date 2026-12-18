import { ExportLink } from './export-link'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Archive, ChevronRight, ListTree, Package, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { MAX_STOCK, stockAdjustmentSchema, type productSorts, type stockFilters } from '../../backend/src/inventory-schema'
import { api, dateLabel, money, units, useResource, type Category, type Lookup, type Movement, type Page, type Product, type Summary } from './api'
import { ProductForm } from './product-form'
import { Dialog, EmptyState, ErrorMessage, Loading, Metrics, Pagination, StockBadge } from './ui'

type StockFilter = typeof stockFilters[number]
type ProductSort = typeof productSorts[number]
type ProductAction = 'edit' | 'adjust' | 'archive'

export function Inventory({ canManage }: { canManage: boolean }) {
  const { productId } = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [status, setStatus] = useState<StockFilter>('all')
  const [sort, setSort] = useState<ProductSort>('name')
  const [page, setPage] = useState(1)
  const [dialog, setDialog] = useState<'add' | ProductAction>()
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  const criteria = new URLSearchParams({ status, sort, page: String(page), limit: '10' })
  if (searchTerm.trim()) criteria.set('search', searchTerm.trim())
  if (categoryId) criteria.set('categoryId', categoryId)

  const results = useResource<Page<Product>>(`/products?${criteria}`, revision)
  const summary = useResource<Summary>('/inventory/summary', revision)
  const categories = useResource<Category[]>('/categories')
  const suppliers = useResource<Lookup[]>('/suppliers')
  const details = useResource<Product>(productId ? `/products/${productId}` : null, revision)

  useEffect(() => {
    if (search === searchTerm) return
    const timeout = window.setTimeout(() => {
      setSearchTerm(search)
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [search, searchTerm])

  useEffect(() => {
    if (results.data && page > 1 && results.data.items.length === 0) {
      setPage(Math.max(1, Math.ceil(results.data.total / results.data.limit)))
    }
  }, [page, results.data])

  function saved(message: string) {
    setDialog(undefined)
    setRevision(value => value + 1)
    setNotice(message)
  }

  return (
    <div className="page-content">
      <header className="page-heading">
        <div><h1>Inventory</h1><p>Manage products, stock levels, and purchase costs.</p></div>
        <div className="page-actions">
          <ExportLink name="products" label="Export CSV" filters={Object.fromEntries(criteria)} />
          <Link className="button secondary" to="/inventory/categories"><ListTree size={17} />Categories</Link>
          {canManage && <button className="button primary" type="button" onClick={() => setDialog('add')}><Plus size={18} />Add product</button>}
        </div>
      </header>

      {notice && <p className="notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></p>}
      <ErrorMessage>{summary.error || categories.error || suppliers.error}</ErrorMessage>
      {summary.data && <Metrics summary={summary.data} showOutOfStock />}

      <section className="panel" aria-labelledby="products-heading">
        <header className="panel-heading">
          <div><h2 id="products-heading">Products</h2><p>{status === 'archived' ? 'Archived catalog' : 'Active catalog'}</p></div>
        </header>
        <div className="table-filters">
          <label className="search-input"><Search size={17} /><span className="sr-only">Search products</span>
            <input type="search" placeholder="Search by name or SKU" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="filter-controls">
            <label><span className="sr-only">Filter by category</span><select value={categoryId} onChange={event => {
              setCategoryId(event.target.value); setPage(1)
            }}>
              <option value="">All categories</option>
              {categories.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label><span className="sr-only">Filter by stock status</span><select value={status} onChange={event => {
              setStatus(event.target.value as StockFilter); setPage(1)
            }}>
              <option value="all">All stock statuses</option>
              <option value="in-stock">In stock</option>
              <option value="low-stock">Low stock</option>
              <option value="out-of-stock">Out of stock</option>
              <option value="archived">Archived products</option>
            </select></label>
            <label><span className="sr-only">Sort products</span><select value={sort} onChange={event => {
              setSort(event.target.value as ProductSort); setPage(1)
            }}>
              <option value="name">Name A–Z</option>
              <option value="newest">Most recent</option>
              <option value="price-asc">Selling price ↑</option>
              <option value="price-desc">Selling price ↓</option>
              <option value="quantity-asc">Stock ↑</option>
              <option value="quantity-desc">Stock ↓</option>
            </select></label>
          </div>
        </div>
        {results.error && <div className="panel-body"><ErrorMessage>{results.error}</ErrorMessage>
          <button className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button>
        </div>}
        {!results.data && !results.error && <Loading />}
        {results.data?.items.length === 0 && <EmptyState title="No matching products" detail="Try a different search or filter." />}
        {results.data && results.data.items.length > 0 && <>
          <div className="table-scroll"><table>
            <thead><tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col" className="numeric">Purchase price</th>
              <th scope="col" className="numeric">Selling price</th><th scope="col" className="numeric">MRP</th>
              <th scope="col" className="numeric">Available</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Details</span></th>
            </tr></thead>
            <tbody>{results.data.items.map(product => <tr key={product.id}>
              <th scope="row"><Link className="table-product" to={`/inventory/${product.id}`}>
                <span className="product-icon"><Package size={17} aria-hidden="true" /></span>
                <span><strong>{product.name}</strong><small>{product.sku}</small></span>
              </Link></th>
              <td>{product.category.name}</td><td className="numeric">{money(product.purchasePrice)}</td>
              <td className="numeric emphasized">{money(product.sellingPrice)}</td><td className="numeric">{money(product.mrp)}</td>
              <td className="numeric emphasized">{units(product.currentStock)}</td><td><StockBadge status={product.stockStatus} /></td>
              <td><Link className="icon-button" to={`/inventory/${product.id}`} aria-label={`View ${product.name}`}><ChevronRight size={17} /></Link></td>
            </tr>)}</tbody>
          </table></div>
          <Pagination {...results.data} onPage={setPage} />
        </>}
      </section>

      {productId && !dialog && <Dialog title={details.data?.name ?? 'Product details'} onClose={() => navigate('/inventory', { replace: true })} wide>
        {details.error && <div className="dialog-body"><ErrorMessage>{details.error}</ErrorMessage></div>}
        {!details.data && !details.error && <Loading />}
        {details.data && <ProductDetails product={details.data} canManage={canManage} onAction={setDialog} />}
      </Dialog>}

      {(dialog === 'add' || (dialog === 'edit' && details.data)) && (
        categories.data && suppliers.data
          ? categories.data.length > 0
            ? <ProductForm product={dialog === 'edit' ? details.data : undefined} categories={categories.data}
              suppliers={suppliers.data} onClose={() => setDialog(undefined)} onSaved={saved} />
            : <Dialog title="Add product" onClose={() => setDialog(undefined)}>
              <div className="dialog-body">Create a category before adding a product.</div>
              <div className="dialog-footer"><Link className="button primary" to="/inventory/categories">Manage categories</Link></div>
            </Dialog>
          : <Dialog title="Product form" onClose={() => setDialog(undefined)}>
            <div className="dialog-body">{categories.error || suppliers.error
              ? <ErrorMessage>{categories.error || suppliers.error}</ErrorMessage> : <Loading />}</div>
          </Dialog>
      )}
      {details.data && (dialog === 'adjust' || dialog === 'archive') && <StockAction action={dialog} product={details.data}
        onClose={() => setDialog(undefined)} onSaved={saved} />}
    </div>
  )
}

function ProductDetails({ product, canManage, onAction }: {
  product: Product; canManage: boolean; onAction: (action: ProductAction) => void
}) {
  const [page, setPage] = useState(1)
  const movements = useResource<Page<Movement>>(`/products/${product.id}/movements?page=${page}&limit=8`)

  return <>
    <div className="dialog-body form-stack">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="muted">{product.sku} · {product.category.name}</span><StockBadge status={product.stockStatus} />
      </div>
      <dl className="detail-grid">{[
        ['Purchase price', money(product.purchasePrice)], ['Selling price', money(product.sellingPrice)], ['MRP', money(product.mrp)],
        ['Current stock', units(product.currentStock)], ['Initial stock', units(product.initialStock)], ['Minimum stock', units(product.minStock)],
        ['GST', `${product.gstRate}%`], ['Brand', product.brand], ['Barcode', product.barcode], ['Supplier', product.supplier?.name],
        ['Expiry', product.expiryDate && dateLabel(product.expiryDate)], ['Created', dateLabel(product.createdAt, true)],
        ['Last updated', dateLabel(product.updatedAt, true)], ...(product.archivedAt ? [['Archived on', dateLabel(product.archivedAt, true)]] : []),
      ].map(([label, detail]) => <div key={label}><dt>{label}</dt><dd>{detail ?? '—'}</dd></div>)}</dl>
      {product.description && <p className="product-description">{product.description}</p>}

      <section aria-label="Stock movement history">
        <h3 className="mb-3">Stock movement history</h3>
        <ErrorMessage>{movements.error}</ErrorMessage>
        {!movements.data && !movements.error && <Loading />}
        {movements.data?.total === 0 && <p className="muted">No movements recorded.</p>}
        {!!movements.data?.items.length && <>
          <div className="table-scroll movement-table"><table><thead><tr>
            <th scope="col">Date and user</th><th scope="col">Reason</th><th scope="col" className="numeric">Before</th>
            <th scope="col" className="numeric">Change</th><th scope="col" className="numeric">After</th>
          </tr></thead><tbody>{movements.data.items.map(item => <tr key={item.id}>
            <td><strong>{dateLabel(item.createdAt, true)}</strong><small>{item.user.name}</small></td>
            <td>{item.invoiceItem ? <Link className="invoice-link" to={`/sales/${item.invoiceItem.invoice.id}`}>{item.invoiceItem.invoice.number}</Link> : item.reason}</td>
            <td className="numeric">{units(item.previousQuantity)}</td>
            <td className="numeric">{item.quantityChange > 0 ? '+' : ''}{units(item.quantityChange)}</td>
            <td className="numeric">{units(item.newQuantity)}</td>
          </tr>)}</tbody></table></div>
          {movements.data.total > movements.data.limit && <Pagination {...movements.data} onPage={setPage} />}
        </>}
      </section>
    </div>
    {canManage && !product.archivedAt && <div className="dialog-footer product-actions">
      <button type="button" className="button danger-button" onClick={() => onAction('archive')}><Archive size={17} />Archive</button>
      <button type="button" className="button secondary" onClick={() => onAction('edit')}>Edit product</button>
      <button type="button" className="button primary" onClick={() => onAction('adjust')}><SlidersHorizontal size={17} />Adjust stock</button>
    </div>}
  </>
}

function StockAction({ action, product, onClose, onSaved }: {
  action: 'adjust' | 'archive'; product: Product; onClose: () => void; onSaved: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isAdjustment = action === 'adjust'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    let body: unknown

    if (isAdjustment) {
      const values = new FormData(event.currentTarget)
      const result = stockAdjustmentSchema.safeParse({ change: Number(values.get('change')), reason: values.get('reason') })
      if (!result.success) {
        setError(result.error.issues[0].message)
        return
      }
      const balance = product.currentStock + result.data.change
      if (balance < 0 || balance > MAX_STOCK) {
        setError('The adjustment would take stock outside the supported range.')
        return
      }
      body = result.data
    }

    setError('')
    setBusy(true)
    try {
      await api(`/products/${product.id}/${isAdjustment ? 'adjustments' : 'archive'}`, { method: 'POST', body })
      onSaved(isAdjustment ? 'Stock adjustment recorded.' : 'Product archived.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={isAdjustment ? 'Adjust stock' : 'Archive product'} onClose={onClose} busy={busy}>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="dialog-body form-stack">
        <ErrorMessage>{error}</ErrorMessage>
        {isAdjustment ? <>
          <p className="muted">{product.name} has {units(product.currentStock)} units in stock.</p>
          <label className="field">Quantity change<input required autoFocus name="change" type="number" step="1" placeholder="e.g. 5 or -2" /></label>
          <label className="field">Reason<textarea required name="reason" maxLength={400} rows={3} /></label>
        </> : <p>Archive <strong>{product.name}</strong>? The product and its history will remain in the archived catalog. Its {units(product.currentStock)} units will be excluded from active inventory totals.</p>}
      </fieldset>
      <div className="dialog-footer">
        <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={`button ${isAdjustment ? 'primary' : 'danger-solid'}`} disabled={busy}>
          {busy ? 'Saving…' : isAdjustment ? 'Record adjustment' : 'Archive product'}
        </button>
      </div>
    </form>
  </Dialog>
}
