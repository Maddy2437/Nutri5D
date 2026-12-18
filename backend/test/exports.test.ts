import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { csvCell } from '../src/exports.js'
import { hashPassword } from '../src/passwords.js'

const url = process.env.TEST_DATABASE_URL
if (!url || url !== process.env.DATABASE_URL || !/_tests?(\?|$)/.test(url)) throw new Error('Use a dedicated test database.')
const H = { 'X-Nutri5D-Request': '1' }
const app = createApp()
const admin = request.agent(app), staff = request.agent(app)
const emails = ['export-admin@test.local', 'export-staff@test.local']
const names = ['products', 'movements', 'sales', 'sale-items', 'customers', 'suppliers', 'purchases', 'purchase-items', 'supplier-payments', 'refunds', 'cash-entries', 'daily']
const post = (path: string, body: object) => admin.post(`/api${path}`).set(H).send(body)
const get = async (path: string) => (await admin.get(`/api/exports/${path}`).expect(200)).text

const wipe = async () => {
  await db.cashEntry.deleteMany()
  await db.inventoryMovement.deleteMany()
  await db.refundDisbursement.deleteMany()
  await db.refund.deleteMany()
  await db.invoiceCancellation.deleteMany()
  await db.payment.deleteMany()
  await db.invoiceItem.deleteMany()
  await db.invoice.deleteMany()
  await db.customer.deleteMany()
  await db.paymentReversal.deleteMany()
  await db.supplierPayment.deleteMany()
  await db.purchaseItem.deleteMany()
  await db.purchase.deleteMany()
  await db.product.deleteMany()
  await db.supplier.deleteMany()
  await db.category.deleteMany()
}
beforeAll(async () => {
  await wipe()
  await db.businessSettings.deleteMany()
  await db.businessSettings.create({ data: { id: 1, allowGuest: true } })
  for (const [i, email] of emails.entries()) {
    await db.user.create({ data: { email, name: 'E', role: i ? 'STAFF' : 'ADMIN', passwordHash: await hashPassword('export-test-pass') } })
    await (i ? staff : admin).post('/api/auth/login').set(H).send({ email, password: 'export-test-pass' }).expect(200)
  }
})
afterAll(async () => {
  await wipe()
  await db.businessSettings.deleteMany()
  await db.session.deleteMany({ where: { user: { email: { in: emails } } } })
  await db.user.deleteMany({ where: { email: { in: emails } } })
  await db.$disconnect()
})

it('returns only a header for every dataset when there is nothing', async () => {
  for (const name of names) expect((await get(name)).trim().split('\r\n'), name).toHaveLength(1)
})

it('neutralises formulas without damaging numbers', () => {
  for (const bad of ['=1+1', '+91', '-cmd', '@x', '  =x', '\tx']) expect(csvCell(bad).startsWith(`"'`)).toBe(true)
  expect(csvCell('-12.50')).toBe('"-12.50"')
  expect(csvCell('a "b", c\nd')).toBe('"a ""b"", c\nd"')
})

it('exports complete financial records, special characters and filters', async () => {
  const categoryId = (await post('/categories', { name: 'X' })).body.id
  const productId = (await post('/products', { name: '=HYPERLINK("x"), चाय', sku: 'EXP-1', categoryId, purchasePrice: '1', sellingPrice: '100', mrp: '100', gstRate: '0', minStock: 0, initialStock: 5 })).body.id
  await db.product.createMany({ data: Array.from({ length: 1200 }, (_, i) => ({ name: `Bulk ${i}`, sku: `BULK-${i}`, categoryId, purchasePrice: 1, sellingPrice: 2, mrp: 2, gstRate: 0, initialStock: 0, currentStock: 0, minStock: 0 })) })
  const sale = (await post('/billing/checkout', { requestKey: randomUUID(), customer: { kind: 'new', name: 'Asha', phone: '9800000009' }, taxTreatment: 'NONE', expectedTotal: '100.00',
    items: [{ productId, quantity: 1 }], payments: [{ method: 'CASH', amount: '100.00' }] }).expect(201)).body
  await post(`/sales/${sale.id}/cancel`, { reason: 'test' }).expect(200)
  const refund = (await admin.get(`/api/sales/${sale.id}`)).body.cancellation.refunds[0]
  await post(`/sales/${sale.id}/refunds/${refund.paymentId}/paid`, {}).expect(200)
  const supplierId = (await post('/suppliers', { name: 'Vendor' })).body.id
  const purchase = (await post('/purchases', { requestKey: randomUUID(), supplierId, reference: 'E1', date: '2026-01-05', items: [{ productId, quantity: 1, unitCost: '50' }] }).expect(201)).body
  const paid = (await post(`/purchases/${purchase.id}/payments`, { requestKey: randomUUID(), method: 'CASH', amount: '20' }).expect(201)).body
  await post(`/purchases/${purchase.id}/payments/${paid.payments[0].id}/reverse`, { reason: 'oops' }).expect(200)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  await post(`/daily/${today}/entries`, { requestKey: randomUUID(), kind: 'EXPENSE', amount: '5', note: 'Tea' }).expect(201)

  for (const name of names) expect((await get(name)).trim().split('\r\n').length, name).toBeGreaterThan(1)
  const products = await get('products')
  expect(products.trim().split('\r\n')).toHaveLength(1202)
  expect(products).toContain(`"'=HYPERLINK(""x""), चाय"`)
  expect((await get('products?search=EXP-1')).trim().split('\r\n')).toHaveLength(2)
  expect(await get('sales')).toContain('"100.00","CANCELLED","CASH 100.00"')
  expect((await get('sales?status=PAID')).trim().split('\r\n')).toHaveLength(1)
  expect((await get('sales?end=2000-01-01')).trim().split('\r\n')).toHaveLength(1)
  expect(await get('refunds')).toContain('"PAID_OUT"')
  expect(await get('supplier-payments')).toContain('"REVERSAL"')
  expect(await get('daily')).toContain('"CASH 100.00"')
  await admin.get('/api/exports/products?start=2026-01-01').expect(400)
  for (const name of names) await staff.get(`/api/exports/${name}`).expect(403)
})
