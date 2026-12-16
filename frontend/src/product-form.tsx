import { useState, type FormEvent, type ReactNode } from 'react'
import { productCreateSchema, productUpdateSchema } from '../../backend/src/inventory-schema'
import { ApiError, api, type Category, type Lookup, type Product } from './api'
import { Dialog, ErrorMessage } from './ui'

interface Props {
  product?: Product
  categories: Category[]
  suppliers: Lookup[]
  onClose: () => void
  onSaved: (message: string) => void
}

export function ProductForm({ product, categories, suppliers, onClose, onSaved }: Props) {
  const [fields, setFields] = useState<Record<string, string[]>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (key: string) => String(form.get(key) ?? '').trim()
    const number = (key: string) => text(key) === '' ? Number.NaN : Number(text(key))
    const values = {
      name: text('name'), sku: text('sku'), barcode: text('barcode') || null, categoryId: text('categoryId'),
      brand: text('brand') || null, description: text('description') || null,
      purchasePrice: text('purchasePrice'), sellingPrice: text('sellingPrice'), mrp: text('mrp'),
      gstRate: text('gstRate'), minStock: number('minStock'), supplierId: text('supplierId') || null,
      expiryDate: text('expiryDate') || null,
    }
    const checked = product
      ? productUpdateSchema.safeParse(values)
      : productCreateSchema.safeParse({ ...values, initialStock: number('initialStock') })

    setError('')
    setFields({})
    if (!checked.success) {
      const invalid = Object.fromEntries(checked.error.issues.map(issue => [String(issue.path[0]), [issue.message]]))
      setFields(invalid)
      setError('Check the highlighted fields.')
      return
    }

    setBusy(true)
    try {
      await api<Product>(product ? `/products/${product.id}` : '/products', {
        method: product ? 'PUT' : 'POST',
        body: checked.data,
      })
      onSaved(product ? 'Product updated.' : 'Product added.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The product could not be saved.')
      if (error instanceof ApiError) setFields(error.fields)
    } finally {
      setBusy(false)
    }
  }

  function field(name: string, label: string, control: ReactNode) {
    return <label className="field">
      <span>{label}</span>{control}
      {fields[name]?.[0] && <small className="field-error">{fields[name][0]}</small>}
    </label>
  }

  return <Dialog title={product ? 'Edit product' : 'Add product'} onClose={onClose} busy={busy} wide>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="dialog-body form-stack">
        <ErrorMessage>{error}</ErrorMessage>
        <div className="form-group">
          <h3>Product details</h3>
          <div className="form-grid">
            {field('name', 'Product name', <input name="name" maxLength={120} defaultValue={product?.name} required autoFocus />)}
            {field('sku', 'SKU', <input name="sku" maxLength={64} defaultValue={product?.sku} required />)}
            {field('categoryId', 'Category', <select name="categoryId" required defaultValue={product?.categoryId ?? ''}>
              <option value="" disabled>Select a category</option>
              {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>)}
            {field('brand', 'Brand (optional)', <input name="brand" maxLength={120} defaultValue={product?.brand ?? ''} />)}
            {field('barcode', 'Barcode (optional)', <input name="barcode" maxLength={64} defaultValue={product?.barcode ?? ''} />)}
            {field('supplierId', 'Supplier (optional)', <select name="supplierId" defaultValue={product?.supplierId ?? ''}>
              <option value="">No supplier</option>
              {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </select>)}
          </div>
          {field('description', 'Description (optional)', <textarea name="description" rows={2} maxLength={2000} defaultValue={product?.description ?? ''} />)}
        </div>
        <div className="form-group">
          <h3>Pricing</h3>
          <div className="form-grid">
            {field('purchasePrice', 'Purchase price (₹)', <input name="purchasePrice" inputMode="decimal" defaultValue={product?.purchasePrice} required />)}
            {field('sellingPrice', 'Selling price (₹)', <input name="sellingPrice" inputMode="decimal" defaultValue={product?.sellingPrice} required />)}
            {field('mrp', 'MRP (₹)', <input name="mrp" inputMode="decimal" defaultValue={product?.mrp} required />)}
            {field('gstRate', 'GST (%)', <input name="gstRate" inputMode="decimal" defaultValue={product?.gstRate ?? '0'} required />)}
          </div>
        </div>
        <div className="form-group">
          <h3>Stock</h3>
          <div className="form-grid">
            {!product && field('initialStock', 'Initial stock', <input name="initialStock" type="number" min="0" step="1" defaultValue="0" required />)}
            {product && field('currentStock', 'Current stock', <input name="currentStock" value={product.currentStock} readOnly />)}
            {field('minStock', 'Minimum stock threshold', <input name="minStock" type="number" min="0" step="1" defaultValue={product?.minStock ?? 5} required />)}
            {field('expiryDate', 'Expiry date (optional)', <input name="expiryDate" type="date" defaultValue={product?.expiryDate ?? ''} />)}
          </div>
        </div>
      </fieldset>
      <div className="dialog-footer">
        <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : product ? 'Save changes' : 'Add product'}</button>
      </div>
    </form>
  </Dialog>
}
