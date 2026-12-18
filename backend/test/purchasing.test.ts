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
let productId: string, supplierId: string, categoryId: string
const post = (path: string, body: object) => admin.post(`/api${path}`).set(H).send(body)
const stock = async () => (await db.product.findUniqueOrThrow({ where: { id: productId } })).currentStock
const bill = (reference: string) => ({ requestKey: randomUUID(), supplierId, reference, date: '2026-12-17', items: [{ productId, quantity: 10, unitCost: '100', discount: '50', tax: '171' }] })
const pay = (amount: string) => ({ requestKey: randomUUID(), method: 'CASH', amount })

beforeAll(async () => {
  await db.user.create({ data: { email: 'buyer@test.local', name: 'Buyer', role: 'ADMIN', passwordHash: await hashPassword('purchase-test-pass') } })
  await post('/auth/login', { email: 'buyer@test.local', password: 'purchase-test-pass' }).expect(200)
  categoryId = (await post('/categories', { name: 'Purchasing' })).body.id
  productId = (await post('/products', { name: 'Item', sku: 'PUR-1', categoryId, purchasePrice: '80', sellingPrice: '150', mrp: '200', gstRate: '18', minStock: 1, initialStock: 0 })).body.id
  supplierId = (await post('/suppliers', { name: 'Vendor' })).body.id
})
afterAll(async () => {
  await db.inventoryMovement.deleteMany({ where: { productId } })
  await db.paymentReversal.deleteMany()
  await db.supplierPayment.deleteMany()
  await db.purchaseItem.deleteMany()
  await db.purchase.deleteMany()
  await db.product.delete({ where: { id: productId } })
  await db.supplier.delete({ where: { id: supplierId } })
  await db.category.delete({ where: { id: categoryId } })
  await db.session.deleteMany({ where: { user: { email: 'buyer@test.local' } } })
  await db.user.delete({ where: { email: 'buyer@test.local' } })
  await db.$disconnect()
})

it('records a purchase once, tracks dues and refuses overpayment or voiding paid bills', async () => {
  const input = bill('a-1')
  const both = await Promise.all([post('/purchases', input), post('/purchases', input)])
  expect(both.map(r => r.status).sort()).toEqual([200, 201])
  expect(await stock()).toBe(10)
  const { id } = both[0].body
  expect(both[0].body).toMatchObject({ total: '1121.00', due: '1121.00', status: 'UNPAID' })
  expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).purchasePrice.toFixed(2)).toBe('95.00')
  await post('/purchases', bill('A-1')).expect(409)
  const first = pay('121')
  await post(`/purchases/${id}/payments`, first).expect(201)
  await post(`/purchases/${id}/payments`, first).expect(200)
  const race = await Promise.all([post(`/purchases/${id}/payments`, pay('1000')), post(`/purchases/${id}/payments`, pay('1000'))])
  expect(race.map(r => r.status).sort()).toEqual([201, 409])
  expect((await admin.get(`/api/purchases/${id}`)).body).toMatchObject({ paid: '1121.00', status: 'PAID' })
  await post(`/purchases/${id}/void`, { reason: 'wrong' }).expect(409)
})

it('voids once with an audit trail, and not after the stock has gone', async () => {
  const { id } = (await post('/purchases', bill('B-1'))).body
  await post(`/purchases/${id}/void`, { reason: '' }).expect(400)
  await Promise.all([post(`/purchases/${id}/void`, { reason: 'typo' }), post(`/purchases/${id}/void`, { reason: 'typo' })])
  expect(await stock()).toBe(10)
  expect(await db.inventoryMovement.count({ where: { purchaseId: id } })).toBe(2)
  const second = (await post('/purchases', bill('B-1'))).body
  await post(`/products/${productId}/adjustments`, { change: -15, reason: 'damaged' }).expect(201)
  await post(`/purchases/${second.id}/void`, { reason: 'typo' }).expect(409)
  expect(await stock()).toBe(5)
})

it('reverses a payment once, keeps the original, and then allows voiding', async () => {
  const { id } = (await post('/purchases', bill('C-1'))).body
  const paid = (await post(`/purchases/${id}/payments`, pay('200')).expect(201)).body
  const path = `/purchases/${id}/payments/${paid.payments[0].id}/reverse`
  await post(path, { reason: ' ' }).expect(400)
  const both = await Promise.all([post(path, { reason: 'wrong bill' }), post(path, { reason: 'wrong bill' })])
  expect(both.map(r => r.status)).toEqual([200, 200])
  expect(both[1].body).toMatchObject({ paid: '0.00', due: '1121.00', status: 'UNPAID' })
  expect(await db.supplierPayment.count({ where: { purchaseId: id } })).toBe(1)
  expect(await db.paymentReversal.count()).toBe(1)
  expect((await admin.get(`/api/suppliers/${supplierId}`).expect(200)).body.payments[0].reversal.reason).toBe('wrong bill')
  await admin.put(`/api/suppliers/${supplierId}`).set(H).send({ name: 'Vendor Two' }).expect(200)
  await post(`/purchases/${id}/void`, { reason: 'typo' }).expect(200)
})

it('keeps staff out of supplier money and purchase actions', async () => {
  await db.user.create({ data: { email: 'clerk@test.local', name: 'Clerk', role: 'STAFF', passwordHash: await hashPassword('purchase-test-pass') } })
  const staff = request.agent(createApp())
  await staff.post('/api/auth/login').set(H).send({ email: 'clerk@test.local', password: 'purchase-test-pass' }).expect(200)
  const list = (await staff.get('/api/suppliers').expect(200)).body
  expect(list[0]).not.toHaveProperty('due')
  for (const path of ['/purchases', `/suppliers/${supplierId}`]) await staff.get(`/api${path}`).expect(403)
  for (const path of ['/suppliers', '/purchases', '/purchases/x/payments', '/purchases/x/void', '/purchases/x/payments/y/reverse']) {
    await staff.post(`/api${path}`).set(H).send({}).expect(403)
  }
  await db.session.deleteMany({ where: { user: { email: 'clerk@test.local' } } })
  await db.user.delete({ where: { email: 'clerk@test.local' } })
})

it('archives a supplier only when settled, keeping history', async () => {
  for (const open of (await admin.get(`/api/purchases?supplierId=${supplierId}`)).body.items) {
    if (open.due !== '0.00') await post(`/purchases/${open.id}/payments`, pay(open.due)).expect(201)
  }
  await admin.delete(`/api/suppliers/${supplierId}`).set(H).expect(204)
  expect((await admin.get('/api/suppliers')).body.map((s: { id: string }) => s.id)).not.toContain(supplierId)
  expect((await admin.get(`/api/purchases?supplierId=${supplierId}`)).body.total).toBeGreaterThan(0)
  await post('/purchases', bill('Z-1')).expect(404)
})

it('will not archive a supplier who is still owed money', async () => {
  const owed = (await post('/suppliers', { name: 'Owed' })).body.id
  const { id } = (await post('/purchases', { ...bill('D-1'), supplierId: owed })).body
  await admin.delete(`/api/suppliers/${owed}`).set(H).expect(409)
  await post(`/purchases/${id}/void`, { reason: 'cleanup' }).expect(200)
  await db.inventoryMovement.deleteMany({ where: { purchaseId: id } })
  await db.purchaseItem.deleteMany({ where: { purchaseId: id } })
  await db.purchase.delete({ where: { id } })
  await db.supplier.delete({ where: { id: owed } })
})
