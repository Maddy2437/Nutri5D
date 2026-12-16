import { describe, expect, it } from 'vitest'
import type { Product } from '../src/api'
import { addProduct, removeProduct, setQuantity, sortedCart } from '../src/cart'

const item: Product = {
  id: 'b', name: 'Whey', sku: 'WHEY', barcode: null, categoryId: 'cat', category: { id: 'cat', name: 'Protein' },
  brand: null, description: null, purchasePrice: '60.00', sellingPrice: '100.00', mrp: '110.00', gstRate: '0.00',
  initialStock: 2, currentStock: 2, minStock: 1, supplierId: null, supplier: null, expiryDate: null,
  createdAt: '2026-12-16', updatedAt: '2026-12-16', archivedAt: null, stockStatus: 'in-stock',
}

describe('POS cart', () => {
  it('adds products at their current selling price and combines repeat additions', () => {
    const cart = addProduct(addProduct([], item), { ...item, sellingPrice: '101.00' })
    expect(cart).toMatchObject([{ product: { sellingPrice: '101.00' }, quantity: 2 }])
  })

  it('disallows stock overflow, fractional and zero quantities, and unavailable products', () => {
    const cart = addProduct([], item)
    expect(addProduct(cart, { ...item, currentStock: 1 })).toMatchObject([{ quantity: 1 }])
    for (const quantity of [0, -1, 1.5, 3]) expect(setQuantity(cart, item.id, quantity)).toEqual(cart)
    expect(addProduct([], { ...item, currentStock: 0 })).toEqual([])
    expect(addProduct([], { ...item, archivedAt: '2026-12-16' })).toEqual([])
  })

  it('allows manually changing quantity and removing specific products', () => {
    const cart = addProduct(addProduct([], item), { ...item, id: 'a', sku: 'A' })
    expect(setQuantity(cart, 'a', 2).map(line => line.quantity)).toEqual([1, 2])
    expect(removeProduct(cart, 'b').map(line => line.product.id)).toEqual(['a'])
    expect(sortedCart(cart).map(line => line.product.id)).toEqual(['a', 'b'])
    expect(cart.map(line => line.product.id)).toEqual(['b', 'a'])
  })
})
