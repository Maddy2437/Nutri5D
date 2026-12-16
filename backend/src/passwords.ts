import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
export const dummyPasswordHash = '00000000000000000000000000000000:' + '0'.repeat(128)

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(password, salt, 64)) as Buffer
  return `${salt}:${hash.toString('hex')}`
}

export async function verifyPassword(password: string, encoded: string) {
  const [salt, hash] = encoded.split(':')
  const expected = Buffer.from(hash, 'hex')
  const actual = (await derive(password, salt, expected.length)) as Buffer
  return timingSafeEqual(actual, expected)
}
