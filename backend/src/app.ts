import { accessSync } from 'node:fs'
import { join } from 'node:path'
import express from 'express'
import helmet from 'helmet'
import { auth, requireUser } from './auth.js'
import { cancellation } from './cancellation.js'
import { users } from './users.js'
import { daily } from './daily.js'
import { exportsRouter } from './exports.js'
import { billing } from './billing.js'
import { db } from './db.js'
import { ApiError, handleError } from './errors.js'
import { history } from './history.js'
import { inventory } from './inventory.js'
import { purchasing } from './purchasing.js'

export function createApp(frontendPath?: string) {
  const app = express()
  app.disable('x-powered-by')
  // Number of reverse proxies in front of the app. Zero ignores forwarded headers.
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? 0)
  if (!Number.isInteger(hops) || hops < 0 || hops > 3) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 3.')
  app.set('trust proxy', hops)
  const isProduction = process.env.NODE_ENV === 'production'
  app.use(helmet({
    strictTransportSecurity: isProduction ? undefined : false,
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: isProduction ? [] : null } },
  }))
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Nutri5D-Request') !== '1') {
      throw new ApiError(403, 'REQUEST_HEADER_REQUIRED', 'The required request header is missing.')
    }
    next()
  })

  app.use('/api', express.json({ limit: '32kb' }))
  app.get('/api/health', async (_req, res) => {
    await db.$queryRaw`SELECT 1`
    res.json({ status: 'ok' })
  })
  app.use('/api/auth', auth)
  app.use('/api', requireUser, inventory, billing, history, purchasing, cancellation, users, daily, exportsRouter)
  app.use('/api', () => { throw new ApiError(404, 'NOT_FOUND', 'This API route does not exist.') })

  if (frontendPath) {
    const index = join(frontendPath, 'index.html')
    accessSync(index)
    app.use(express.static(frontendPath, { index: false }))
    app.get(/^(?!.*\.[^/]+$).*/, (_req, res) => res.sendFile(index))
  }

  app.use(handleError)
  return app
}
