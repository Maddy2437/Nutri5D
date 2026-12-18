import { Prisma } from '@prisma/client'
import { expect, it } from 'vitest'
import { handleError } from '../src/errors.js'

const respond = (meta: object) => {
  let result: { status: number; code: string } | undefined
  const res = { headersSent: false, status(status: number) { return { json: (body: { error: { code: string } }) => { result = { status, code: body.error.code } } } } }
  handleError(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test', meta }), {} as never, res as never, () => {})
  return result
}

it('names the duplicated field for every shape Prisma reports it in', () => {
  expect(respond({ target: ['sku'] })?.code).toBe('DUPLICATE_SKU')
  expect(respond({ target: 'Product_sku_key' })?.code).toBe('DUPLICATE_SKU')
  expect(respond({ driverAdapterError: { cause: { constraint: { fields: ['sku'] } } } })?.code).toBe('DUPLICATE_SKU')
  expect(respond({ target: ['phone'] })?.code).toBe('DUPLICATE_PHONE')
  expect(respond({ target: ['nameKey'] })?.code).toBe('DUPLICATE_CATEGORY')
  expect(respond({})).toEqual({ status: 409, code: 'DUPLICATE_RECORD' })
})
