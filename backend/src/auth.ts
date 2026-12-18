import { createHash, randomBytes } from 'node:crypto'
import { Router, type Request, type RequestHandler } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { dummyPasswordHash, verifyPassword } from './passwords.js'

const userSelect = { id: true, email: true, name: true, role: true } as const
const sessionLifetime = 8 * 60 * 60 * 1000
const cookieName = 'nutri5d_session'
const cookie = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' } as const

function tokenHash(request: Request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)nutri5d_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]
  return token && createHash('sha256').update(token).digest('hex')
}

export const requireUser: RequestHandler = async (req, res, next) => {
  const hash = tokenHash(req)
  const session = hash && await db.session.findFirst({
    where: { tokenHash: hash, expiresAt: { gt: new Date() }, user: { isActive: true } },
    select: { user: { select: userSelect } },
  })

  if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
  res.locals.user = session.user
  next()
}

export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.user.role !== 'ADMIN') throw new ApiError(403, 'FORBIDDEN', 'An administrator is required.')
  next()
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(128),
})

const throttle = {
  windowMs: 15 * 60 * 1000,
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many sign-in attempts. Try again in 15 minutes.' } },
}
// Staff share the shop's address, so failures are counted per account there, with a wider cap per address.
const limit = [
  rateLimit({ ...throttle, limit: 100 }),
  rateLimit({ ...throttle, limit: 10, identifier: 'account', requestPropertyName: 'accountLimit', keyGenerator: req =>
    `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').trim().toLowerCase()}` }),
]

export const auth = Router()
auth.post('/login', limit)
auth.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body)
  const user = await db.user.findUnique({ where: { email }, select: { ...userSelect, passwordHash: true } })
  const matches = await verifyPassword(password, user?.passwordHash ?? dummyPasswordHash)
  if (!user || !matches) throw new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.')

  const now = new Date()
  const previousSession = tokenHash(req)
  const token = randomBytes(32).toString('base64url')
  await db.$transaction(async tx => {
    // Locking the user means a concurrent disable or password change cannot leave a live session behind.
    const [current] = await tx.$queryRaw<{ passwordHash: string; isActive: boolean }[]>`
      SELECT "passwordHash", "isActive" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`
    if (!current?.isActive || current.passwordHash !== user.passwordHash) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.')
    }
    await tx.session.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, ...(previousSession ? [{ tokenHash: previousSession }] : [])] },
    })
    await tx.session.create({
      data: { tokenHash: createHash('sha256').update(token).digest('hex'), userId: user.id, expiresAt: new Date(now.getTime() + sessionLifetime) },
    })
  })

  const { passwordHash: _, ...profile } = user
  res.cookie(cookieName, token, { ...cookie, maxAge: sessionLifetime }).json({ user: profile })
})

auth.get('/me', requireUser, (_req, res) => res.json({ user: res.locals.user }))

auth.post('/logout', async (req, res) => {
  const hash = tokenHash(req)
  if (hash) await db.session.deleteMany({ where: { tokenHash: hash } })
  res.clearCookie(cookieName, cookie).status(204).end()
})
