import { useEffect, useState } from 'react'

export interface User {
  id: string
  name: string
  email: string
  role: 'ADMIN' | 'STAFF'
}

export interface Lookup { id: string; name: string }
export interface Category extends Lookup { _count: { products: number } }
export type StockStatus = 'in-stock' | 'low-stock' | 'out-of-stock' | 'archived'

export interface Product {
  id: string
  name: string
  sku: string
  barcode: string | null
  categoryId: string
  category: Lookup
  brand: string | null
  description: string | null
  purchasePrice: string
  sellingPrice: string
  mrp: string
  gstRate: string
  initialStock: number
  currentStock: number
  minStock: number
  supplierId: string | null
  supplier: Lookup | null
  expiryDate: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  stockStatus: StockStatus
}

export interface Movement {
  id: string
  type: 'INITIAL' | 'ADJUSTMENT' | 'SALE' | 'PURCHASE' | 'PURCHASE_VOID' | 'SALE_CANCEL'
  invoiceItem: { invoice: { id: string; number: string } } | null
  previousQuantity: number
  quantityChange: number
  newQuantity: number
  reason: string
  user: Lookup
  createdAt: string
}

export interface Page<T> { items: T[]; total: number; page: number; limit: number }

export interface Summary {
  totalProducts: number
  totalUnits: string
  lowStockProducts: number
  outOfStockProducts: number
  inventoryValue: string
  recentProducts: Product[]
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields: Record<string, string[]> = {}) {
    super(message)
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { method = 'GET', body, signal } = options
  const headers = new Headers({ Accept: 'application/json' })
  if (method !== 'GET') headers.set('X-Nutri5D-Request', '1')
  if (body !== undefined) headers.set('Content-Type', 'application/json')

  const response = await fetch(`/api${path}`, {
    method, headers, signal, credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.status === 204) return undefined as T

  const json = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('nutri5d:sign-out'))
    throw new ApiError(response.status, json?.error?.message ?? 'The server could not complete the request.', json?.error?.fields)
  }
  if (json === null) throw new Error('The server returned an unreadable response.')
  return json as T
}

type Resource<T> = { data?: T; error?: string }
export function useResource<T>(path: string | null, revision = 0): Resource<T> {
  const [result, setResult] = useState<{ path: string; revision: number; value: Resource<T> }>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api<T>(path, { signal: controller.signal }).then(
      data => setResult({ path, revision, value: { data } }),
      error => {
        if (!controller.signal.aborted) setResult({ path, revision, value: { error: error.message } })
      },
    )
    return () => controller.abort()
  }, [path, revision])

  return result?.path === path && result.revision === revision ? result.value : {}
}

const numberFormat = new Intl.NumberFormat('en-IN')
export function units(value: string | number) {
  return numberFormat.format(typeof value === 'string' ? BigInt(value) : value)
}

export function money(value: string) {
  const negative = value.startsWith('-')
  const [whole, decimal = ''] = (negative ? value.slice(1) : value).split('.')
  return `${negative ? '−' : ''}₹${units(whole)}.${decimal.padEnd(2, '0')}`
}

export function dateLabel(value: string, includeTime = false, timeZone = 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium', ...(includeTime && { timeStyle: 'short' }), timeZone,
  }).format(new Date(value))
}
