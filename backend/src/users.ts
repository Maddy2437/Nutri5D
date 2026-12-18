import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { idSchema } from './inventory-schema.js'
import { hashPassword, verifyPassword } from './passwords.js'

const fields = { id: true, email: true, name: true, role: true, isActive: true } as const
const password = z.string().min(12, 'Use at least 12 characters.').max(128)
const profile = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  role: z.enum(['ADMIN', 'STAFF']),
})
const duplicate = (error: unknown): never => {
  if ((error as { code?: string }).code === 'P2002') throw new ApiError(409, 'DUPLICATE_EMAIL', 'An account with this email already exists.')
  throw error
}

export const users = Router()

users.get('/users', requireAdmin, async (_req, res) => {
  res.json(await db.user.findMany({ select: fields, orderBy: { name: 'asc' } }))
})

users.post('/users', requireAdmin, async (req, res) => {
  const { password: secret, ...data } = profile.extend({ password }).parse(req.body)
  res.status(201).json(await db.user.create({ data: { ...data, passwordHash: await hashPassword(secret) }, select: fields }).catch(duplicate))
})

users.put('/users/:id', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const data = profile.extend({ isActive: z.boolean() }).parse(req.body)
  const actor: string = res.locals.user.id
  res.json(await db.$transaction(async tx => {
    // Serialised, so two administrators cannot disable or demote each other at the same moment.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended('nutri5d.users', 0))`
    if (!await tx.user.findFirst({ where: { id: actor, role: 'ADMIN', isActive: true } })) throw new ApiError(403, 'FORBIDDEN', 'An administrator is required.')
    if (id === actor && (!data.isActive || data.role !== 'ADMIN')) {
      throw new ApiError(409, 'OWN_ACCOUNT', 'You cannot disable or demote your own account.')
    }
    const user = await tx.user.update({ where: { id }, data, select: fields })
    if (!data.isActive) await tx.session.deleteMany({ where: { userId: id } })
    return user
  }).catch(duplicate))
})

async function setPassword(id: string, secret: string) {
  const passwordHash = await hashPassword(secret)
  await db.$transaction(async tx => {
    await tx.user.update({ where: { id }, data: { passwordHash } })
    await tx.session.deleteMany({ where: { userId: id } })
  })
}

users.post('/users/:id/password', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  if (id === res.locals.user.id) throw new ApiError(409, 'OWN_ACCOUNT', 'Use Change password for your own account.')
  await setPassword(id, z.strictObject({ password }).parse(req.body).password)
  res.status(204).end()
})

const attempts = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, keyGenerator: (_req, res) => res.locals.user.id })
users.post('/account/password', attempts)
users.post('/account/password', async (req, res) => {
  const data = z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: password }).parse(req.body)
  const user = await db.user.findUniqueOrThrow({ where: { id: res.locals.user.id } })
  if (!await verifyPassword(data.currentPassword, user.passwordHash)) throw new ApiError(400, 'WRONG_PASSWORD', 'The current password is incorrect.')
  await setPassword(user.id, data.newPassword)
  res.status(204).end()
})
