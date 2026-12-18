import { Prisma } from '@prisma/client'
import type { ErrorRequestHandler } from 'express'
import { ZodError, z } from 'zod'

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/** Prisma reports the violated unique fields as meta.target (native engine) or inside driverAdapterError (adapter engine). */
export function uniqueFields(meta: unknown): string[] {
  const { target, driverAdapterError } = (meta ?? {}) as { target?: unknown; driverAdapterError?: { cause?: { constraint?: { fields?: unknown; index?: unknown } } } }
  const constraint = driverAdapterError?.cause?.constraint
  return [target, constraint?.fields, constraint?.index].flatMap(value => Array.isArray(value) ? value : value ? [value] : []).map(String)
}

export const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }

  if (error instanceof ApiError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } })
    return
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Check the submitted fields.',
        fields: z.flattenError(error).fieldErrors,
      },
    })
    return
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const fields = uniqueFields(error.meta).join(' ').toLowerCase()
      const [code, message] = fields.includes('sku')
        ? ['DUPLICATE_SKU', 'A product already uses this SKU.']
        : fields.includes('phone') ? ['DUPLICATE_PHONE', 'A customer already uses this mobile number.']
          : fields.includes('name') ? ['DUPLICATE_CATEGORY', 'A category already uses this name.']
            : ['DUPLICATE_RECORD', 'This record already exists.']
      res.status(409).json({ error: { code, message } })
      return
    }
    if (error.code === 'P2003') {
      res.status(409).json({ error: { code: 'RELATION_CONFLICT', message: 'The selected record is missing or is in use.' } })
      return
    }
    if (error.code === 'P2025') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested record was not found.' } })
      return
    }
  }

  if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
    const tooLarge = error.type === 'entity.too.large'
    res.status(tooLarge ? 413 : 400).json({
      error: { code: 'INVALID_BODY', message: tooLarge ? 'Request body is too large.' : 'Invalid JSON body.' },
    })
    return
  }

  console.error('Unhandled API error', error instanceof Error ? error.name : typeof error)
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } })
}
