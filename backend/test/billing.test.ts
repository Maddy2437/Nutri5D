import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { BusinessSettings } from '@prisma/client'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import type { CheckoutInput } from '../src/billing-schema.js'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

vi.hoisted(() => {
  const database = process.env.TEST_DATABASE_URL
  if (!database || !/_tests?$/.test(decodeURIComponent(new URL(database).pathname))) {
    throw new Error('Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test or _tests.')
  }
  process.env.DATABASE_URL = database
})

const admin = request.agent(createApp())
const staff = request.agent(createApp())
const mutate = ['X-Nutri5D-Request', '1'] as const
const phones = new Set<string>()
const productIds: string[] = []
const userIds: string[] = []
let categoryId: string
let originalSettings: BusinessSettings | null | undefined
const defaults = {
  name: 'Nutri5D', address: null, phone: null, gstin: null, taxTreatment: 'NONE', pricingMode: 'EXCLUSIVE',
  roundToRupee: false, allowGuest: false, allowDiscounts: true, allowPriceOverrides: false,
} as const

async function configure(overrides = {}) {
  await admin.put('/api/billing/settings').set(...mutate).send({ ...defaults, ...overrides }).expect(200)
}

async function product(overrides: { name?: string; sellingPrice?: string; currentStock?: number } = {}) {
  const sku = `POS-${randomUUID()}`
  const created = await db.product.create({ data: {
    categoryId, name: 'POS Whey Protein', sku, gstRate: '18', currentStock: 10, initialStock: 10, minStock: 2,
    sellingPrice: '100.10', purchasePrice: '65.15', mrp: '150.00', ...overrides,
  } })
  productIds.push(created.id)
  return created
}

function newSale(productId: string, overrides: Partial<CheckoutInput> = {}): CheckoutInput {
  let phone: string
  do { phone = `+919${randomInt(100_000_000, 1_000_000_000)}` } while (phones.has(phone))
  phones.add(phone)
  return {
    requestKey: randomUUID(), customer: { kind: 'new', name: 'Test Customer', phone, email: 'test@example.test' },
    taxTreatment: 'NONE', expectedTotal: '100.10',
    items: [{ productId, quantity: 1 }], payments: [{ method: 'CASH', amount: '100.10' }],
    ...overrides,
  }
}

const pay = (input: CheckoutInput, agent = staff) => agent.post('/api/billing/checkout').set(...mutate).send(input)
const lookup = (phone: string) => staff.post('/api/billing/customers/lookup').set(...mutate).send({ phone })

beforeAll(async () => {
  await db.$connect()
  if (await db.product.count() || await db.invoice.count()) throw new Error('Use an isolated test database with an empty catalog and no invoices.')
  originalSettings = await db.businessSettings.findUnique({ where: { id: 1 } })
  const password = randomBytes(24).toString('hex')
  const passwordHash = await hashPassword(password)
  for (const [agent, role] of [[admin, 'ADMIN'], [staff, 'STAFF']] as const) {
    const email = `pos-${randomUUID()}@example.test`
    const user = await db.user.create({ data: { email, role, name: role, passwordHash } })
    userIds.push(user.id)
    await agent.post('/api/auth/login').set(...mutate).send({ email, password }).expect(200)
  }
  const { id } = await db.category.create({ data: { name: 'Checkout fixtures', nameKey: 'checkout-fixtures' } })
  categoryId = id
  await configure()
})

afterAll(async () => {
  if (userIds.length) {
    const invoices = await db.invoice.findMany({ where: { sellerId: { in: userIds } }, select: { id: true } })
    const invoiceIds = invoices.map(invoice => invoice.id)
    await db.$transaction([
      db.inventoryMovement.deleteMany({ where: { productId: { in: productIds } } }),
      db.payment.deleteMany({ where: { invoiceId: { in: invoiceIds } } }),
      db.invoiceItem.deleteMany({ where: { invoiceId: { in: invoiceIds } } }),
      db.invoice.deleteMany({ where: { id: { in: invoiceIds } } }),
      db.customer.deleteMany({ where: { phone: { in: [...phones] } } }),
      db.product.deleteMany({ where: { id: { in: productIds } } }),
      ...(categoryId ? [db.category.deleteMany({ where: { id: categoryId } })] : []),
      db.user.deleteMany({ where: { id: { in: userIds } } }),
    ])
  }
  if (originalSettings) {
    await db.businessSettings.update({ where: { id: 1 }, data: originalSettings })
  } else if (originalSettings === null) {
    await db.businessSettings.deleteMany({ where: { id: 1 } })
  }
  await db.$disconnect()
})

describe('checkout against PostgreSQL', () => {
  it('creates a paid invoice, a reusable normalized customer and a linked sale movement', async () => {
    const item = await product()
    const input = newSale(item.id)
    const { phone } = input.customer as { phone: string }
    const { body: invoice } = await pay(input).expect(201)
    expect(invoice.number).toMatch(/^N5D-\d{4}-\d{6,}$/)
    expect(invoice).toMatchObject({
      customerName: 'Test Customer', customerPhone: phone, grandTotal: '100.1', amountPaid: '100.1', paymentStatus: 'PAID',
      items: [{ productName: item.name, sku: item.sku, quantity: 1, unitPrice: '100.1' }],
      payments: [{ method: 'CASH', amount: '100.1', status: 'PAID' }],
    })
    const { body } = await lookup(`(0) ${phone.slice(3)}`).expect(200)
    expect(body.customer).toMatchObject({ phone, name: 'Test Customer' })
    await lookup('+91 12345 00000').expect(400)
    await pay(newSale(item.id, { customer: { kind: 'new', phone: '1234500000', name: 'Invalid Mobile' } })).expect(400)
    const repeatedPhone = newSale(item.id, { customer: { name: 'Some Other Name', kind: 'new', phone: phone.slice(3) } })
    await pay(repeatedPhone).expect(409)
    expect(await db.customer.count({ where: { phone } })).toBe(1)
    await pay(newSale(item.id, { customer: { kind: 'existing', id: body.customer.id } })).expect(201)
    const { body: history } = await staff.get(`/api/products/${item.id}/movements`).expect(200)
    expect(history.items).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'SALE', previousQuantity: 10, quantityChange: -1, newQuantity: 9,
      invoiceItem: { invoice: { id: invoice.id, number: invoice.number } },
    })]))
    const sale = await staff.get(`/api/sales/${invoice.id}`).expect(200)
    expect(sale.body).toEqual(invoice)
    const list = await staff.get('/api/sales').expect(200)
    expect(list.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: invoice.id })]))
  })

  it('prevents two concurrent new profiles for one normalized phone', async () => {
    const item = await product()
    const input = newSale(item.id)
    const peer = newSale(item.id, { customer: input.customer })
    const results = await Promise.all([pay(input), pay(peer)])
    expect(results.map(result => result.status).sort()).toEqual([201, 409])
    const { phone } = input.customer as { phone: string }
    expect(await db.customer.count({ where: { phone } })).toBe(1)
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).currentStock).toBe(9)
  })

  it.each(['CASH', 'CARD', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const)('records received %s payments', async method => {
    const item = await product()
    const result = await pay(newSale(item.id, { payments: [{ method, amount: '100.10', reference: 'Recorded reference' }] })).expect(201)
    const [payment] = result.body.payments
    expect(payment).toMatchObject({ method, amount: '100.1', reference: 'Recorded reference', status: 'PAID' })
    expect(Number.isNaN(Date.parse(payment.paidAt))).toBe(false)
  })

  it('supports split payments and rejects mismatched or nonpositive amounts', async () => {
    const item = await product()
    const split = newSale(item.id, { payments: [{ method: 'CASH', amount: '30.01' }, { method: 'UPI', amount: '70.09' }] })
    const { body } = await pay(split).expect(201)
    expect(body.payments.map((payment: { amount: string }) => payment.amount)).toEqual(['30.01', '70.09'])
    await pay(newSale(item.id, { payments: [{ method: 'CARD', amount: '100.09' }] })).expect(400)
    await pay(newSale(item.id, { payments: [{ method: 'CARD', amount: '0.00' }] })).expect(400)
    await pay(newSale(item.id, { payments: [{ method: 'CARD', amount: '-1.00' }] })).expect(400)
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).currentStock).toBe(9)
  })

  it('calculates exclusive split GST, item and cart discounts, and a payable rounding adjustment', async () => {
    await configure({ taxTreatment: 'CGST_SGST', roundToRupee: true, address: 'Business address' })
    try {
      const item = await product({ sellingPrice: '100.00' })
      const result = await pay(newSale(item.id, {
        taxTreatment: 'CGST_SGST', expectedTotal: '96.00',
        items: [{ productId: item.id, quantity: 1, discount: { kind: 'FIXED', value: '10.00' } }],
        cartDiscount: { kind: 'PERCENT', value: '10' },
        payments: [{ method: 'CASH', amount: '96.00' }],
      })).expect(201)
      expect(result.body).toMatchObject({
        subtotal: '100', itemDiscount: '10', cartDiscount: '9', taxableAmount: '81', taxAmount: '14.58',
        cgst: '7.29', sgst: '7.29', igst: '0', rounding: '0.42', grandTotal: '96', businessAddress: 'Business address',
      })
    } finally { await configure() }
  })

  it('uses inclusive GST and can record IGST instead of a split', async () => {
    await configure({ taxTreatment: 'CGST_SGST', pricingMode: 'INCLUSIVE' })
    try {
      const item = await product({ sellingPrice: '118.00' })
      const { body } = await pay(newSale(item.id, {
        taxTreatment: 'IGST', expectedTotal: '118.00', payments: [{ method: 'UPI', amount: '118.00' }],
      })).expect(201)
      expect(body).toMatchObject({ subtotal: '118', taxableAmount: '100', igst: '18', cgst: '0', sgst: '0', grandTotal: '118' })
    } finally { await configure() }
  })

  it('rejects discount and pricing inputs outside the authorized policy', async () => {
    const item = await product()
    const invalid = await pay(newSale(item.id, { cartDiscount: { kind: 'FIXED', value: '100.11' } })).expect(400)
    expect(invalid.body.error.code).toBe('INVALID_DISCOUNT')
    const fakePrice = newSale(item.id, { items: [{ productId: item.id, quantity: 1 }] })
    Object.assign(fakePrice.items[0], { unitPrice: '1.00' })
    await pay(fakePrice).expect(400)
    await pay(newSale(item.id, { items: [{ productId: item.id, quantity: 1, priceOverride: '1.00' }] })).expect(403)
    await staff.put('/api/billing/settings').set(...mutate).send(defaults).expect(403)

    await configure({ allowPriceOverrides: true, allowDiscounts: false })
    try {
      await pay(newSale(item.id, { cartDiscount: { kind: 'FIXED', value: '0.01' } })).expect(403)
      const override = newSale(item.id, {
        items: [{ productId: item.id, quantity: 1, priceOverride: '90.00' }],
        expectedTotal: '90.00', payments: [{ method: 'CARD', amount: '90.00' }],
      })
      await pay(override).expect(403)
      const { body } = await pay(override, admin).expect(201)
      const saved = await db.invoiceItem.findFirstOrThrow({ where: { invoiceId: body.id } })
      expect(saved.unitPrice.toFixed(2)).toBe('90.00')
      expect(saved.catalogPrice.toFixed(2)).toBe('100.10')
    } finally { await configure() }
  })

  it('allows a fully discounted bill and only permits guest sales when configured', async () => {
    const item = await product()
    const sale = newSale(item.id, {
      customer: { kind: 'guest' }, expectedTotal: '0.00', payments: [],
      cartDiscount: { kind: 'PERCENT', value: '100' },
    })
    await pay(sale).expect(403)
    await configure({ allowGuest: true })
    try {
      const result = await pay(sale).expect(201)
      expect(result.body).toMatchObject({ customerName: null, grandTotal: '0', amountPaid: '0', paymentStatus: 'PAID', payments: [] })
    } finally { await configure() }
  })

  it('rejects unavailable, archived, and insufficient stock without creating an invoice or customer', async () => {
    const item = await product({ currentStock: 0 })
    const missingStock = newSale(item.id)
    const { phone } = missingStock.customer as { phone: string }
    const response = await pay(missingStock).expect(409)
    expect(response.body.error.code).toBe('INSUFFICIENT_STOCK')
    expect(await db.invoice.count({ where: { requestKey: missingStock.requestKey } })).toBe(0)
    expect(await db.customer.count({ where: { phone } })).toBe(0)
    await db.product.update({ where: { id: item.id }, data: { archivedAt: new Date() } })
    const archived = await pay(newSale(item.id)).expect(409)
    expect(archived.body.error.code).toBe('PRODUCT_UNAVAILABLE')
  })

  it('serializes competing sales and assigns distinct invoice numbers to other concurrent sales', async () => {
    const item = await product({ currentStock: 1 })
    const another = await product()
    const results = await Promise.all([pay(newSale(item.id)), pay(newSale(item.id)), pay(newSale(another.id))])
    expect(results.map(result => result.status).sort()).toEqual([201, 201, 409])
    expect(new Set(results.filter(result => result.status === 201).map(result => result.body.number)).size).toBe(2)
    const remaining = await db.product.findUniqueOrThrow({ where: { id: item.id } })
    expect(remaining.currentStock).toBe(0)
    expect(await db.inventoryMovement.count({ where: { productId: item.id } })).toBe(1)
  })

  it('replays one invoice and payment for parallel requests with the same key', async () => {
    const item = await product()
    const input = newSale(item.id)
    const results = await Promise.all([pay(input), pay(input)])
    expect(results.map(result => result.status).sort()).toEqual([200, 201])
    expect(results[0].body.id).toBe(results[1].body.id)
    expect(await db.payment.count({ where: { invoiceId: results[0].body.id } })).toBe(1)
    expect(await db.inventoryMovement.count({ where: { productId: item.id } })).toBe(1)
    await pay({ ...input, payments: [{ method: 'CARD', amount: '100.10' }] }).expect(409)
    await pay(input, admin).expect(409)
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).currentStock).toBe(9)
  })

  it('rolls back the invoice, payment, customer, sequence, and stock if the final movement write fails', async () => {
    const item = await product()
    const input = newSale(item.id)
    const { phone } = input.customer as { phone: string }
    const before = await db.invoiceSequence.findMany({ orderBy: { year: 'asc' } })
    await db.$executeRaw`
      ALTER TABLE "InventoryMovement" ADD CONSTRAINT "Test_reject_sale_movement" CHECK ("type"::text <> 'SALE') NOT VALID
    `
    try {
      await pay(input).expect(500)
    } finally {
      await db.$executeRaw`ALTER TABLE "InventoryMovement" DROP CONSTRAINT "Test_reject_sale_movement"`
    }
    expect(await db.invoice.count({ where: { requestKey: input.requestKey } })).toBe(0)
    expect(await db.payment.count({ where: { invoice: { requestKey: input.requestKey } } })).toBe(0)
    expect(await db.customer.count({ where: { phone } })).toBe(0)
    expect(await db.inventoryMovement.count({ where: { productId: item.id } })).toBe(0)
    expect(await db.invoiceSequence.findMany({ orderBy: { year: 'asc' } })).toEqual(before)
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).currentStock).toBe(10)
    await pay(input).expect(201)
  })

  it('rejects a stale price, then preserves the sale snapshots when inventory and customer details change', async () => {
    const item = await product()
    const stale = newSale(item.id)
    await db.product.update({ where: { id: item.id }, data: { sellingPrice: '110' } })
    const response = await pay(stale).expect(409)
    expect(response.body.error.code).toBe('TOTAL_CHANGED')
    const { body: invoice } = await pay({
      ...stale, expectedTotal: '110.00', payments: [{ method: 'CASH', amount: '110.00' }],
    }).expect(201)
    await db.product.update({ where: { id: item.id }, data: { name: 'Changed', sku: 'PRICE-SNAPSHOT-CHANGED', purchasePrice: '5', sellingPrice: '20', mrp: '25', archivedAt: new Date() } })
    await db.customer.update({ where: { phone: (stale.customer as { phone: string }).phone }, data: { name: 'Renamed' } })
    const historical = await staff.get(`/api/sales/${invoice.id}`).expect(200)
    expect(historical.body).toEqual(invoice)
    const snapshot = await db.invoiceItem.findFirstOrThrow({ where: { invoiceId: invoice.id } })
    expect(snapshot).toMatchObject({ productName: item.name, sku: item.sku })
    expect([snapshot.unitPrice, snapshot.unitCost, snapshot.mrp].map(value => value.toFixed(2))).toEqual(['110.00', '65.15', '150.00'])
  })
})
