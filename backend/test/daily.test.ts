import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

const url = process.env.TEST_DATABASE_URL
if (!url || url !== process.env.DATABASE_URL || !/_tests?(\?|$)/.test(url)) throw new Error('Use a dedicated test database.')
const H = { 'X-Nutri5D-Request': '1' }
const app = createApp()
const admin = request.agent(app), staff = request.agent(app)
const emails = ['daily-admin@test.local', 'daily-staff@test.local']
let categoryId: string, productId: string, supplierId: string
const post = (path: string, body: object) => admin.post(`/api${path}`).set(H).send(body)
const day = async (date: string) => (await admin.get(`/api/daily/${date}`).expect(200)).body
const at = (date: string) => new Date(`${date}T06:00:00Z`)

beforeAll(async () => {
  await db.businessSettings.deleteMany()
  for (const [i, email] of emails.entries()) {
    await db.user.create({ data: { email, name: 'D', role: i ? 'STAFF' : 'ADMIN', passwordHash: await hashPassword('daily-test-pass') } })
    await (i ? staff : admin).post('/api/auth/login').set(H).send({ email, password: 'daily-test-pass' }).expect(200)
  }
  await db.businessSettings.create({ data: { id: 1, allowGuest: true } })
  categoryId = (await post('/categories', { name: 'Daily' })).body.id
  productId = (await post('/products', { name: 'D', sku: 'DAY-1', categoryId, purchasePrice: '1', sellingPrice: '100', mrp: '100', gstRate: '0', minStock: 0, initialStock: 10 })).body.id
  supplierId = (await post('/suppliers', { name: 'Daily vendor' })).body.id
})
afterAll(async () => {
  await db.dailyClosing.deleteMany()
  await db.cashEntry.deleteMany()
  await db.inventoryMovement.deleteMany({ where: { productId } })
  await db.refundDisbursement.deleteMany()
  await db.refund.deleteMany()
  await db.invoiceCancellation.deleteMany()
  await db.payment.deleteMany()
  await db.invoiceItem.deleteMany()
  await db.invoice.deleteMany()
  await db.supplierPayment.deleteMany()
  await db.purchaseItem.deleteMany()
  await db.purchase.deleteMany()
  await db.supplier.delete({ where: { id: supplierId } })
  await db.product.delete({ where: { id: productId } })
  await db.category.delete({ where: { id: categoryId } })
  await db.businessSettings.deleteMany()
  await db.session.deleteMany({ where: { user: { email: { in: emails } } } })
  await db.user.deleteMany({ where: { email: { in: emails } } })
  await db.$disconnect()
})

it('keeps each event on its own day and counts only paid-out cash refunds', async () => {
  const sale = (await post('/billing/checkout', { requestKey: randomUUID(), customer: { kind: 'guest' }, taxTreatment: 'NONE', expectedTotal: '200.00',
    items: [{ productId, quantity: 2 }], payments: [{ method: 'CASH', amount: '120.00' }, { method: 'UPI', amount: '80.00' }] }).expect(201)).body
  // 18:45 UTC on 1 January is already 2 January in India.
  const when = new Date('2001-01-01T18:45:00Z')
  await db.invoice.update({ where: { id: sale.id }, data: { createdAt: when } })
  await db.payment.updateMany({ where: { invoiceId: sale.id }, data: { paidAt: when } })
  const purchase = (await post('/purchases', { requestKey: randomUUID(), supplierId, reference: 'D1', date: '2001-01-02', items: [{ productId, quantity: 1, unitCost: '50' }] }).expect(201)).body
  for (const [method, amount] of [['CASH', '30'], ['BANK_TRANSFER', '20']]) await post(`/purchases/${purchase.id}/payments`, { requestKey: randomUUID(), method, amount }).expect(201)
  await db.supplierPayment.updateMany({ data: { createdAt: at('2001-01-02') } })
  await post(`/sales/${sale.id}/cancel`, { reason: 'returned' }).expect(200)
  await db.invoiceCancellation.updateMany({ data: { createdAt: at('2001-01-03') } })

  expect((await day('2001-01-01')).summary).toMatchObject({ invoiceCount: 0, netSales: '0.00', cashMovement: '0.00', salesByMethod: {} })
  expect((await day('2001-01-02')).summary).toMatchObject({ invoiceCount: 1, netSales: '200.00', salesByMethod: { CASH: '120.00', UPI: '80.00' },
    supplierPayments: { CASH: '30.00', BANK_TRANSFER: '20.00' }, cashMovement: '90.00' })
  expect((await day('2001-01-03')).summary).toMatchObject({ cancelledCount: 1, netSales: '-200.00', refundsRecorded: { CASH: '120.00', UPI: '80.00' }, refundsPaidOut: {}, cashMovement: '0.00' })

  const refunds = (await admin.get(`/api/sales/${sale.id}`)).body.cancellation.refunds as { paymentId: string; method: string }[]
  await post(`/sales/${sale.id}/refunds/${refunds.find(r => r.method === 'CASH')!.paymentId}/paid`, {}).expect(200)
  await db.refundDisbursement.updateMany({ data: { paidAt: at('2001-01-05') } })
  expect((await day('2001-01-05')).summary).toMatchObject({ refundsPaidOut: { CASH: '120.00' }, refundsRecorded: {}, cashMovement: '-120.00' })
})

it('records entries once, closes a day once and keeps the saved figures', async () => {
  const date = '2001-01-02'
  const entry = { requestKey: randomUUID(), kind: 'EXPENSE', amount: '15', note: 'Tea' }
  await post(`/daily/${date}/entries`, { ...entry, note: ' ' }).expect(400)
  await post(`/daily/${date}/entries`, entry).expect(201)
  await post(`/daily/${date}/entries`, entry).expect(201)
  expect((await day(date)).summary.cashMovement).toBe('75.00')
  const close = { openingCash: '500', countedCash: '570', expectedCash: '575.00' }
  await post(`/daily/${date}/close`, { ...close, expectedCash: '590.00' }).expect(409)
  const both = await Promise.all([post(`/daily/${date}/close`, close), post(`/daily/${date}/close`, close)])
  expect(both.map(r => r.status).sort()).toEqual([201, 409])
  await post(`/daily/${date}/entries`, { ...entry, requestKey: randomUUID() }).expect(409)
  expect((await day(date)).closing).toMatchObject({ expectedCash: '575.00', variance: '-5.00' })
  expect((await day('2001-01-03')).suggestedOpening).toBe('570.00')
  await post('/daily/2001-01-04/close', { openingCash: '570', countedCash: '570', expectedCash: '570.00' }).expect(201)
  await admin.get('/api/daily/2999-01-01').expect(400)
})

it('is closed to staff', async () => {
  for (const path of ['/daily/2001-01-02', '/closings']) await staff.get(`/api${path}`).expect(403)
  for (const path of ['/daily/2001-01-06/close', '/daily/2001-01-06/entries']) await staff.post(`/api${path}`).set(H).send({}).expect(403)
})
