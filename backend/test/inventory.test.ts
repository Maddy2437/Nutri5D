import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

vi.hoisted(() => {
  const database = process.env.TEST_DATABASE_URL
  if (!database || !/_tests?$/.test(decodeURIComponent(new URL(database).pathname))) {
    throw new Error('Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test or _tests.')
  }

  process.env.DATABASE_URL = database
})

const app = createApp()
const admin = request.agent(app)
const staff = request.agent(app)
const mutate = ['X-Nutri5D-Request', '1'] as const
const email = `admin-${randomUUID()}@example.test`
const staffEmail = `staff-${randomUUID()}@example.test`
const password = randomBytes(24).toString('hex')
const categoryIds: string[] = []
const userIds: string[] = []
let categoryId: string
let otherCategoryId: string

function product(sku: string, overrides = {}) {
  return {
    name: 'Whey Protein', sku, categoryId,
    purchasePrice: '1500.10', sellingPrice: '1900.20', mrp: '2200.30',
    gstRate: '18.00', initialStock: 20, minStock: 5,
    ...overrides,
  }
}

async function create(sku: string, overrides = {}) {
  return admin.post('/api/products').set(...mutate).send(product(sku, overrides)).expect(201)
}

beforeAll(async () => {
  await db.$connect()
  if (await db.product.count()) throw new Error('Use a test database with an empty catalog.')
  const passwordHash = await hashPassword(password)
  for (const [address, role] of [[email, 'ADMIN'], [staffEmail, 'STAFF']] as const) {
    const user = await db.user.create({ data: { email: address, role, name: role, passwordHash } })
    userIds.push(user.id)
  }
  const login = await admin.post('/api/auth/login').set(...mutate).send({ email, password }).expect(200)
  expect(login.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Strict/)
  await staff.post('/api/auth/login').set(...mutate).send({ email: staffEmail, password }).expect(200)

  for (const name of ['Proteins', 'Accessories']) {
    const response = await admin.post('/api/categories').set(...mutate).send({ name }).expect(201)
    categoryIds.push(response.body.id)
  }
  categoryId = categoryIds[0]
  otherCategoryId = categoryIds[1]
})

afterAll(async () => {
  if (categoryIds.length) {
    const products = await db.product.findMany({ where: { categoryId: { in: categoryIds } }, select: { id: true } })
    const ids = products.map(item => item.id)
    await db.$transaction([
      db.inventoryMovement.deleteMany({ where: { productId: { in: ids } } }),
      db.product.deleteMany({ where: { id: { in: ids } } }),
      db.category.deleteMany({ where: { id: { in: categoryIds } } }),
    ])
  }
  if (userIds.length) await db.user.deleteMany({ where: { id: { in: userIds } } })
  await db.$disconnect()
})

describe('authenticated PostgreSQL inventory API', () => {
  it('checks PostgreSQL health and protects inventory reads and writes', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok' })
    await request(app).get('/api/products').expect(401)
    await admin.post('/api/products').send(product('NO-HEADER')).expect(403)
    await staff.get('/api/products').expect(200)
    await staff.post('/api/products').set(...mutate).send(product('STAFF')).expect(403)
  })

  it('creates and persists each price independently and records opening stock', async () => {
    const { body } = await create('WHEY-NEW', { barcode: '001234', expiryDate: '2028-04-03' })
    const { body: saved } = await admin.get(`/api/products/${body.id}`).expect(200)
    expect(saved).toMatchObject({
      name: 'Whey Protein', purchasePrice: '1500.10', sellingPrice: '1900.20', mrp: '2200.30',
      initialStock: 20, currentStock: 20, expiryDate: '2028-04-03', barcode: '001234',
    })
    const { body: history } = await admin.get(`/api/products/${body.id}/movements`).expect(200)
    expect(history.items).toMatchObject([{ type: 'INITIAL', previousQuantity: 0, quantityChange: 20, newQuantity: 20, user: { id: userIds[0] } }])
  })

  it('prevents duplicate SKUs after trimming and case normalization', async () => {
    await create('SKU-DUP')
    const duplicate = await admin.post('/api/products').set(...mutate).send(product(' sku-dup ')).expect(409)
    expect(duplicate.body.error.code).toBe('DUPLICATE_SKU')
  })

  it('updates metadata and prices while protecting opening and current stock', async () => {
    const { body } = await create('EDIT-SKU')
    const { initialStock, ...metadata } = product('EDIT-SKU', { name: 'Updated', purchasePrice: '1.05' })
    const updated = await admin.put(`/api/products/${body.id}`).set(...mutate).send(metadata).expect(200)
    expect(updated.body).toMatchObject({ name: 'Updated', purchasePrice: '1.05', currentStock: initialStock, initialStock })
    await admin.put(`/api/products/${body.id}`).set(...mutate).send({ ...metadata, currentStock: 8 }).expect(400)
  })

  it('archives without deleting or changing the recorded balance and movements', async () => {
    const { body } = await create('ARCHIVE-ME')
    await admin.post(`/api/products/${body.id}/archive`).set(...mutate).expect(200)
    const active = await admin.get('/api/products').query({ search: 'ARCHIVE-ME' }).expect(200)
    const archived = await admin.get('/api/products').query({ search: 'ARCHIVE-ME', status: 'archived' }).expect(200)
    expect(active.body.total).toBe(0)
    expect(archived.body.items[0]).toMatchObject({ stockStatus: 'archived', currentStock: 20 })
    const history = await admin.get(`/api/products/${body.id}/movements`).expect(200)
    expect(history.body.total).toBe(1)
    await admin.post(`/api/products/${body.id}/adjustments`).set(...mutate).send({ change: 2, reason: 'Archived' }).expect(409)
  })

  it('searches name and SKU case-insensitively and treats wildcard characters literally', async () => {
    await create('SE-UNIQUE', { name: 'Plant_Blend 100%' })
    for (const search of ['plant_blend', 'SE-unique', '100%']) {
      const response = await admin.get('/api/products').query({ search }).expect(200)
      expect(response.body.items.map((item: { sku: string }) => item.sku)).toEqual(['SE-UNIQUE'])
    }
    const response = await admin.get('/api/products').query({ search: 'PlantXBlend' }).expect(200)
    expect(response.body.total).toBe(0)
  })

  it('filters by category and sorts by selling price and quantity', async () => {
    await create('CAT-ONE', { categoryId: otherCategoryId, sellingPrice: '35.00', initialStock: 5 })
    await create('CAT-TWO', { categoryId: otherCategoryId, sellingPrice: '15.00', initialStock: 2 })
    for (const sort of ['price-asc', 'quantity-asc', 'price-desc', 'quantity-desc']) {
      const list = await admin.get('/api/products').query({ categoryId: otherCategoryId, sort }).expect(200)
      expect(list.body.items.map((item: { sku: string }) => item.sku)).toEqual(
        sort.endsWith('asc') ? ['CAT-TWO', 'CAT-ONE'] : ['CAT-ONE', 'CAT-TWO'],
      )
    }
  })

  it('applies stock adjustments, writes an audit record and rolls back an invalid reduction', async () => {
    const { body } = await create('ADJUST-ME')
    const path = `/api/products/${body.id}`
    const adjusted = await admin.post(path + '/adjustments').set(...mutate).send({ change: -15, reason: 'Stock count' }).expect(201)
    expect(adjusted.body.product).toMatchObject({ initialStock: 20, currentStock: 5, stockStatus: 'low-stock' })
    expect(adjusted.body.movement).toMatchObject({ previousQuantity: 20, quantityChange: -15, newQuantity: 5,
      reason: 'Stock count', productId: body.id, user: { id: userIds[0] } })
    expect(Date.parse(adjusted.body.movement.createdAt)).not.toBeNaN()
    await admin.post(path + '/adjustments').set(...mutate).send({ change: -6, reason: 'Invalid count' }).expect(409)
    const history = await admin.get(path + '/movements').expect(200)
    expect(history.body.total).toBe(2)
    const after = await admin.get(path).expect(200)
    expect(after.body.currentStock).toBe(5)
  })

  it('serializes concurrent reductions to prevent overselling or duplicate movement balances', async () => {
    const { body } = await create('CONCURRENT', { initialStock: 3, minStock: 1 })
    const route = `/api/products/${body.id}/adjustments`
    const results = await Promise.all([
      admin.post(route).set(...mutate).send({ change: -2, reason: 'Count A' }),
      admin.post(route).set(...mutate).send({ change: -2, reason: 'Count B' }),
    ])
    expect(results.map(item => item.status).sort()).toEqual([201, 409])
    const movements = await admin.get(`/api/products/${body.id}/movements`).expect(200)
    expect(movements.body.items.filter((item: { type: string }) => item.type === 'ADJUSTMENT')).toHaveLength(1)
    const updated = await admin.get(`/api/products/${body.id}`).expect(200)
    expect(updated.body.currentStock).toBe(1)
  })

  it('detects the exact low-stock threshold and keeps zero stock in the out-of-stock filter', async () => {
    await create('FILTER-LOW', { initialStock: 5, minStock: 5 })
    await create('FILTER-OUT', { initialStock: 0, minStock: 5 })
    await create('FILTER-IN', { initialStock: 6, minStock: 5 })
    for (const [status, sku] of [['low-stock', 'FILTER-LOW'], ['out-of-stock', 'FILTER-OUT'], ['in-stock', 'FILTER-IN']]) {
      const response = await admin.get('/api/products').query({ search: 'FILTER-', status }).expect(200)
      expect(response.body.items.map((item: { sku: string }) => item.sku)).toEqual([sku])
    }
  })

  it('values active inventory exactly at purchase cost and excludes archived stock', async () => {
    const before = (await admin.get('/api/inventory/summary').expect(200)).body
    await create('VAL-ADD', { purchasePrice: '0.29', sellingPrice: '400.00', initialStock: 7 })
    const archived = await create('VAL-ARCHIVE', { purchasePrice: '95.50', initialStock: 100 })
    await admin.post(`/api/products/${archived.body.id}/archive`).set(...mutate).expect(200)
    const after = (await admin.get('/api/inventory/summary').expect(200)).body
    const paise = (amount: string) => BigInt(amount.replace('.', ''))
    expect(paise(after.inventoryValue) - paise(before.inventoryValue)).toBe(203n)
    expect(BigInt(after.totalUnits) - BigInt(before.totalUnits)).toBe(7n)
    expect(after.totalProducts - before.totalProducts).toBe(1)
  })

  it.each([['purchasePrice', '-0.01'], ['sellingPrice', '-1'], ['mrp', '0.001'], ['gstRate', '100.01']])(
    'rejects invalid %s values',
    async (field, value) => {
      const response = await admin.post('/api/products').set(...mutate).send(product('BAD-PRICE', { [field]: value })).expect(400)
      expect(response.body.error.fields[field]).toHaveLength(1)
    },
  )

  it.each([['initialStock', -1], ['minStock', -2], ['initialStock', 0.5], ['initialStock', 2_147_483_648]])(
    'rejects invalid %s quantities',
    async (field, value) => {
      const response = await admin.post('/api/products').set(...mutate).send(product('BAD-STOCK', { [field]: value })).expect(400)
      expect(response.body.error.fields[field]).toHaveLength(1)
    },
  )

  it('renames and deletes empty categories while preserving referenced categories', async () => {
    await create('CATEGORY-IN-USE')
    await admin.post('/api/categories').set(...mutate).send({ name: ' accessories ' }).expect(409)
    const { body: spare } = await admin.post('/api/categories').set(...mutate).send({ name: 'Empty' }).expect(201)
    categoryIds.push(spare.id)
    const renamed = await admin.put(`/api/categories/${spare.id}`).set(...mutate).send({ name: 'Renamed' }).expect(200)
    expect(renamed.body.name).toBe('Renamed')
    await admin.delete(`/api/categories/${spare.id}`).set(...mutate).expect(204)
    await admin.delete(`/api/categories/${categoryId}`).set(...mutate).expect(409)
  })

  it('invalidates a signed-out session in the database', async () => {
    const client = request.agent(app)
    const login = await client.post('/api/auth/login').set(...mutate).send({ email, password }).expect(200)
    const cookie = login.headers['set-cookie'][0].split(';')[0]
    await client.post('/api/auth/logout').set(...mutate).expect(204)
    await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401)
  })
})
