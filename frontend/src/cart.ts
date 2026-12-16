import type { Discount } from '../../backend/src/billing-schema'
import type { Product } from './api'

export interface CartProduct {
  product: Product
  quantity: number
  discount: Discount | null
  priceOverride: string | null
}

export function addProduct(cart: CartProduct[], product: Product) {
  if (product.archivedAt || product.currentStock < 1) return cart
  const line = cart.find(item => item.product.id === product.id)
  if (line) {
    if (line.quantity >= product.currentStock) {
      return cart.map(item => item === line ? { ...item, product } : item)
    }
    return cart.map(item => item === line ? { ...item, product, quantity: item.quantity + 1 } : item)
  }
  if (cart.length >= 100) return cart
  return [...cart, { product, quantity: 1, discount: null, priceOverride: null }]
}

export function setQuantity(cart: CartProduct[], productId: string, quantity: number) {
  return cart.map(item => {
    if (item.product.id !== productId || !Number.isInteger(quantity) || quantity < 1 || quantity > item.product.currentStock) {
      return item
    }
    return { ...item, quantity }
  })
}

export function removeProduct(cart: CartProduct[], productId: string) {
  return cart.filter(item => item.product.id !== productId)
}

export function sortedCart(cart: CartProduct[]) {
  return [...cart].sort((a, b) => a.product.id < b.product.id ? -1 : a.product.id > b.product.id ? 1 : 0)
}
