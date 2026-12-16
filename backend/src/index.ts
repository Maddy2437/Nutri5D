import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { db } from './db.js'

const { DATABASE_URL, PORT = '3001', NODE_ENV } = process.env
if (!DATABASE_URL) throw new Error('Set DATABASE_URL in the root .env file.')
const port = Number(PORT)
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('PORT must be between 1 and 65535.')

const frontendPath = fileURLToPath(new URL('../../frontend/dist', import.meta.url))
const app = createApp(NODE_ENV === 'production' || existsSync(frontendPath) ? frontendPath : undefined)
await db.$connect()
const server = app.listen(port, '0.0.0.0', () => console.log(`Nutri5D listening on port ${port}`))
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => { void db.$disconnect() }))
}
