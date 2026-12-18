import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

const url = process.env.TEST_DATABASE_URL
if (!url || url !== process.env.DATABASE_URL || !/_tests?(\?|$)/.test(url)) throw new Error('Use a dedicated test database.')
const H = { 'X-Nutri5D-Request': '1' }
const app = createApp()
const admin = request.agent(app)
const email = 'boss@test.local', clerk = 'new-clerk@test.local'
const login = async (who: string, password: string, status = 200) => {
  const agent = request.agent(app)
  await agent.post('/api/auth/login').set(H).send({ email: who, password }).expect(status)
  return agent
}
let bossId: string

beforeAll(async () => {
  bossId = (await db.user.create({ data: { email, name: 'Boss', role: 'ADMIN', passwordHash: await hashPassword('boss-password-123') } })).id
  await admin.post('/api/auth/login').set(H).send({ email, password: 'boss-password-123' }).expect(200)
})
afterAll(async () => {
  await db.businessSettings.deleteMany()
  await db.user.deleteMany({ where: { email: { in: [email, clerk] } } })
  await db.$disconnect()
})

it('manages staff, enforces roles and ends sessions on disable, reset and change', async () => {
  const body = { name: 'Clerk', email: clerk, role: 'STAFF', password: 'first-password-1' }
  const { id } = (await admin.post('/api/users').set(H).send(body).expect(201)).body
  expect((await admin.post('/api/users').set(H).send(body).expect(409)).body.error.code).toBe('DUPLICATE_EMAIL')
  expect(JSON.stringify((await admin.get('/api/users')).body)).not.toContain('passwordHash')

  let staff = await login(clerk, 'first-password-1')
  await staff.get('/api/users').expect(403)
  for (const path of ['/users', `/users/${bossId}/password`]) await staff.post(`/api${path}`).set(H).send({}).expect(403)
  await staff.put('/api/billing/settings').set(H).send({}).expect(403)
  await request(app).post('/api/users').set(H).send(body).expect(401)

  const edit = { name: 'Clerk', email: clerk, role: 'STAFF', isActive: false }
  await admin.put(`/api/users/${id}`).set(H).send(edit).expect(200)
  await staff.get('/api/auth/me').expect(401)
  await login(clerk, 'first-password-1', 401)
  await admin.put(`/api/users/${id}`).set(H).send({ ...edit, isActive: true }).expect(200)

  staff = await login(clerk, 'first-password-1')
  await admin.post(`/api/users/${id}/password`).set(H).send({ password: 'second-password-2' }).expect(204)
  await staff.get('/api/auth/me').expect(401)

  staff = await login(clerk, 'second-password-2')
  const other = await login(clerk, 'second-password-2')
  await staff.post('/api/account/password').set(H).send({ currentPassword: 'wrong', newPassword: 'third-password-3' }).expect(400)
  await staff.post('/api/account/password').set(H).send({ currentPassword: 'second-password-2', newPassword: 'third-password-3' }).expect(204)
  for (const agent of [staff, other]) await agent.get('/api/auth/me').expect(401)
  await login(clerk, 'third-password-3')

  await admin.put(`/api/users/${bossId}`).set(H).send({ name: 'Boss', email, role: 'STAFF', isActive: true }).expect(409)
})

it('saves the business profile', async () => {
  const current = (await admin.get('/api/billing/settings').expect(200)).body
  const { timeZone: _zone, currency: _currency, ...editable } = current
  await admin.put('/api/billing/settings').set(H).send({ ...editable, name: 'My Shop', phone: '0253 000000', address: 'Main Road' }).expect(200)
  expect((await admin.get('/api/billing/settings')).body).toMatchObject({ name: 'My Shop', address: 'Main Road' })
})
