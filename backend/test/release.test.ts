import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

const url = process.env.TEST_DATABASE_URL
if (!url || url !== process.env.DATABASE_URL || !/_tests?(\?|$)/.test(url)) throw new Error('Use a dedicated test database.')
const H = { 'X-Nutri5D-Request': '1' }
const admin = request.agent(createApp())
const email = 'release@test.local', password = 'release-test-pass'
let categoryId: string
const ids: string[] = []
const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86_400_000))

async function sell(extra: object, total: string, discount: object | null = null) {
  const made = await admin.post('/api/products').set(H).send({ name: 'R', sku: `REL-${ids.length}`, categoryId, purchasePrice: '1', sellingPrice: '100', mrp: '118', gstRate: '18', minStock: 0, initialStock: 5, ...extra }).expect(201)
  ids.push(made.body.id)
  return admin.post('/api/billing/checkout').set(H).send({
    requestKey: randomUUID(), customer: { kind: 'guest' }, taxTreatment: 'CGST_SGST', expectedTotal: total,
    items: [{ productId: made.body.id, quantity: 1, ...(discount && { discount }) }], payments: [{ method: 'CASH', amount: total }],
  })
}

beforeAll(async () => {
  await db.user.create({ data: { email, name: 'R', role: 'ADMIN', passwordHash: await hashPassword(password) } })
  await db.businessSettings.upsert({ where: { id: 1 }, create: { id: 1, allowGuest: true, taxTreatment: 'CGST_SGST' }, update: { allowGuest: true, taxTreatment: 'CGST_SGST', pricingMode: 'EXCLUSIVE', roundToRupee: false, allowDiscounts: true } })
  await admin.post('/api/auth/login').set(H).send({ email, password }).expect(200)
  categoryId = (await admin.post('/api/categories').set(H).send({ name: 'Release' })).body.id
})
afterAll(async () => {
  await db.inventoryMovement.deleteMany({ where: { productId: { in: ids } } })
  await db.payment.deleteMany()
  await db.invoiceItem.deleteMany()
  await db.invoice.deleteMany()
  await db.product.deleteMany({ where: { id: { in: ids } } })
  await db.category.delete({ where: { id: categoryId } })
  await db.businessSettings.deleteMany()
  await db.session.deleteMany({ where: { user: { email } } })
  await db.user.delete({ where: { email } })
  await db.$disconnect()
})

it('never bills above MRP, including GST, and accepts an amount equal to it', async () => {
  expect((await sell({}, '118.00')).status).toBe(201)
  expect((await sell({ mrp: '117.99' }, '118.00')).body.error.code).toBe('PRICE_ABOVE_MRP')
  expect((await sell({ mrp: '110' }, '106.20', { kind: 'FIXED', value: '10' })).status).toBe(201)
})

it('sells on the expiry date and blocks the day after', async () => {
  expect((await sell({ expiryDate: day(0) }, '118.00')).status).toBe(201)
  expect((await sell({ expiryDate: day(-1) }, '118.00')).body.error.code).toBe('PRODUCT_EXPIRED')
})

it('locks a guessed account without locking colleagues on the same address', async () => {
  const app = createApp()
  const login = (who: string, secret: string) => request(app).post('/api/auth/login').set(H).send({ email: who, password: secret })
  for (let i = 0; i < 10; i++) await login('victim@test.local', 'wrong-password').expect(401)
  await login('victim@test.local', 'wrong-password').expect(429)
  await login(email, password).expect(200)
})
