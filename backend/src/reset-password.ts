// Recovery for a locked-out administrator. Needs server access: DATABASE_URL, RESET_EMAIL, RESET_PASSWORD.
import { db } from './db.js'
import { hashPassword } from './passwords.js'

const email = process.env.RESET_EMAIL?.trim().toLowerCase(), password = process.env.RESET_PASSWORD
if (!email || !password || password.length < 12 || password.length > 128) throw new Error('Set RESET_EMAIL and a RESET_PASSWORD of 12 to 128 characters.')
const user = await db.user.update({ where: { email }, data: { passwordHash: await hashPassword(password), isActive: true } })
await db.session.deleteMany({ where: { userId: user.id } })
console.log('Password reset. All sessions for this account were signed out.')
await db.$disconnect()
