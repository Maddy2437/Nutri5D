import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { MAX_STOCK } from '../src/inventory-schema.js'
import { hashPassword } from '../src/passwords.js'

const url = process.env.TEST_DATABASE_URL
if (!url || url !== process.env.DATABASE_URL || !/_tests?(\?|$)/.test(url)) throw new Error('Use a dedicated test database.')
const H = { 'X-Nutri5D-Request': '1' }
const app = createApp()
const admin = request.agent(app), staff = request.agent(app)
const emails = ['cancel-admin@test.local', 'cancel-staff@test.local']
let categoryId: string, productId: string, customerId: string
const stock = async () => (await db.product.findUniqueOrThrow({ where: { id: productId } })).currentStock
const sell = async () => (await admin.post('/api/billing/checkout').set(H).send({
  requestKey: randomUUID(), customer: { kind: 'existing', id: customerId }, taxTreatment: 'NONE', expectedTotal: '200.00',
  items: [{ productId, quantity: 2 }], payments: [{ method: 'CASH', amount: '50.00' }, { method: 'UPI', amount: '150.00' }],
}).expect(201)).body
const cancel = (agent: typeof admin, id: string, reason = 'wrong item') => agent.post(`/api/sales/${id}/cancel`).set(H).send({ reason })

beforeAll(async () => {
  await db.businessSettings.deleteMany()
  for (const [i, email] of emails.entries()) {
    await db.user.create({ data: { email, name: 'C', role: i ? 'STAFF' : 'ADMIN', passwordHash: await hashPassword('cancel-test-pass') } })
    await (i ? staff : admin).post('/api/auth/login').set(H).send({ email, password: 'cancel-test-pass' }).expect(200)
  }
  categoryId = (await admin.post('/api/categories').set(H).send({ name: 'Cancel' })).body.id
  productId = (await admin.post('/api/products').set(H).send({ name: 'C', sku: 'CAN-1', categoryId, purchasePrice: '1', sellingPrice: '100', mrp: '100', gstRate: '0', minStock: 0, initialStock: 2 })).body.id
  customerId = (await db.customer.create({ data: { name: 'Cancel Customer', phone: '+919800000001' } })).id
})
afterAll(async () => {
  await db.inventoryMovement.deleteMany({ where: { productId } })
  await db.refundDisbursement.deleteMany()
  await db.refund.deleteMany()
  await db.invoiceCancellation.deleteMany()
  await db.payment.deleteMany()
  await db.invoiceItem.deleteMany()
  await db.invoice.deleteMany()
  await db.customer.delete({ where: { id: customerId } })
  await db.product.delete({ where: { id: productId } })
  await db.category.delete({ where: { id: categoryId } })
  await db.session.deleteMany({ where: { user: { email: { in: emails } } } })
  await db.user.deleteMany({ where: { email: { in: emails } } })
  await db.$disconnect()
})

it('cancels once, restores stock, refunds by method and keeps the original', async () => {
  const sale = await sell()
  expect(await stock()).toBe(0)
  await cancel(staff, sale.id).expect(403)
  await cancel(admin, sale.id, '  ').expect(400)
  const both = await Promise.all([cancel(admin, sale.id), cancel(admin, sale.id)])
  expect(both.map(r => r.status)).toEqual([200, 200])
  expect(await stock()).toBe(2)
  expect((await db.refund.findMany({ orderBy: { amount: 'asc' } })).map(r => `${r.method} ${r.amount.toFixed(2)}`)).toEqual(['CASH 50.00', 'UPI 150.00'])
  expect(await db.inventoryMovement.count({ where: { cancelledInvoiceId: sale.id } })).toBe(1)
  const after = (await admin.get(`/api/sales/${sale.id}`)).body
  expect(after).toMatchObject({ number: sale.number, grandTotal: '200', payments: sale.payments, cancellation: { reason: 'wrong item' } })
  expect((await admin.get(`/api/customers/${customerId}`)).body).toMatchObject({ purchaseCount: 0, totalSpent: '0.00' })
  await admin.get(`/api/sales/${sale.id}/pdf`).expect(200)
  expect((await admin.get('/api/sales?status=PAID')).body.total).toBe(0)
  expect(await db.refundDisbursement.count()).toBe(0)
  const path = `/api/sales/${sale.id}/refunds/${after.cancellation.refunds[0].paymentId}/paid`
  await staff.post(path).set(H).send({}).expect(403)
  await Promise.all([admin.post(path).set(H).send({}).expect(200), admin.post(path).set(H).send({}).expect(200)])
  expect(await db.refundDisbursement.count()).toBe(1)
})

it('rolls everything back when stock cannot be restored', async () => {
  const sale = await sell()
  await db.product.update({ where: { id: productId }, data: { currentStock: MAX_STOCK } })
  await cancel(admin, sale.id).expect(409)
  expect(await db.invoiceCancellation.count({ where: { invoiceId: sale.id } })).toBe(0)
  expect(await db.refund.count({ where: { invoiceId: sale.id } })).toBe(0)
})
