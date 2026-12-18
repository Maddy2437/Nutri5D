import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { newCustomerSchema, paymentMethods } from './billing-schema.js'
import { customerFields, getBillingSettings, invoiceFields, saleFields } from './checkout.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { idSchema, pageQuery } from './inventory-schema.js'
import { renderInvoicePdf } from './invoice-pdf.js'

const searchField = z.string().trim().max(120).optional()
const snapshotRead = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead } as const
const literal = (value: string) => value.replace(/[\\%_]/g, '\\$&')

export function phoneSearch(search: string) {
  if (!/^\+?[\d ().-]+$/.test(search)) return ''
  return search.replace(/\D/g, '').replace(/^(?:0(?=[6-9]\d{9}$)|00(?=91[6-9]\d{9}$))/, '')
}

export const history = Router()

history.get('/customers', async (req, res) => {
  const { page, limit, search, sort = 'name' } = z.strictObject({
    ...pageQuery, search: searchField, sort: z.enum(['name', 'spending', 'purchases', 'recent']).optional(),
  }).parse(req.query)

  const digits = search ? phoneSearch(search) : ''
  const where = search ? Prisma.sql`WHERE customer."name" ILIKE ${'%' + literal(search) + '%'}
    ${digits ? Prisma.sql`OR customer."phone" ILIKE ${'%' + digits + '%'}` : Prisma.empty}` : Prisma.empty
  const order = {
    name: Prisma.sql`LOWER(customer."name") ASC`,
    spending: Prisma.sql`"totalSpent" DESC`,
    purchases: Prisma.sql`"purchaseCount" DESC`,
    recent: Prisma.sql`"lastPurchase" DESC NULLS LAST`,
  }[sort]
  const [items, [count]] = await db.$transaction([
    db.$queryRaw<Array<{
      id: string; name: string; phone: string; email: string | null; createdAt: Date
      purchaseCount: bigint; totalSpent: Prisma.Decimal; lastPurchase: Date | null
    }>>`
      SELECT customer."id", customer."name", customer."phone", customer."email", customer."createdAt",
        COUNT(invoice."id") AS "purchaseCount", COALESCE(SUM(invoice."grandTotal"), 0) AS "totalSpent",
        MAX(invoice."createdAt") AS "lastPurchase"
      FROM "Customer" customer LEFT JOIN "Invoice" invoice ON invoice."customerId" = customer."id"
        AND NOT EXISTS (SELECT 1 FROM "InvoiceCancellation" cancelled WHERE cancelled."invoiceId" = invoice."id")
      ${where}
      GROUP BY customer."id"
      ORDER BY ${order}, customer."id"
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    `,
    db.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM "Customer" customer ${where}`,
  ], snapshotRead)
  res.json({ items: items.map(item => ({ ...item, totalSpent: item.totalSpent.toFixed(2), purchaseCount: Number(item.purchaseCount) })), total: Number(count.count), page, limit })
})

history.get('/customers/:id', async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const [customer, stats] = await db.$transaction([
    db.customer.findUniqueOrThrow({ where: { id }, select: { ...customerFields, createdAt: true } }),
    db.invoice.aggregate({
      where: { customerId: id, cancellation: { is: null } }, _count: true, _sum: { grandTotal: true },
      _avg: { grandTotal: true }, _min: { createdAt: true }, _max: { createdAt: true },
    }),
  ], snapshotRead)
  res.json({
    ...customer, purchaseCount: stats._count, totalSpent: stats._sum.grandTotal?.toFixed(2) ?? '0.00',
    averageOrder: stats._avg.grandTotal?.toFixed(2) ?? '0.00', firstPurchase: stats._min.createdAt, lastPurchase: stats._max.createdAt,
  })
})

history.put('/customers/:id', requireAdmin, async (req, res) => {
  const data = newCustomerSchema.omit({ kind: true }).parse(req.body)
  const customer = await db.customer.update({ where: { id: idSchema.parse(req.params.id) }, data, select: customerFields })
  res.json(customer)
})

function salesPage(where: Prisma.InvoiceWhereInput, page: number, limit: number, orderBy: Prisma.InvoiceOrderByWithRelationInput) {
  return db.$transaction([
    db.invoice.findMany({ where, select: saleFields, orderBy: [orderBy, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
    db.invoice.count({ where }),
  ], snapshotRead)
}

history.get('/customers/:id/invoices', async (req, res) => {
  const customerId = idSchema.parse(req.params.id)
  const { page, limit } = z.strictObject(pageQuery).parse(req.query)
  await db.customer.findUniqueOrThrow({ where: { id: customerId }, select: { id: true } })
  const [items, total] = await salesPage({ customerId }, page, limit, { createdAt: 'desc' })
  res.json({ items, total, page, limit })
})

const dateFilter = z.iso.date().refine(date => !date.startsWith('0000-')).optional()
history.get('/sales', async (req, res) => {
  const { page, limit, search, start, end, method, status, sort = 'newest' } = z.strictObject({
    ...pageQuery, search: searchField, start: dateFilter, end: dateFilter, method: z.enum(paymentMethods).optional(),
    status: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
    sort: z.enum(['newest', 'oldest', 'amount-high', 'amount-low']).optional(),
  }).parse(req.query)
  if (start && end && start > end) throw new ApiError(400, 'INVALID_DATE_RANGE', 'The start date must be on or before the end date.')
  const where: Prisma.InvoiceWhereInput = { paymentStatus: status, payments: method ? { some: { method } } : undefined, cancellation: status ? { is: null } : undefined }
  if (search) {
    const digits = phoneSearch(search)
    const contains = { contains: literal(search), mode: 'insensitive' as const }
    where.OR = [{ number: contains }, { customerName: contains }]
    if (digits) where.OR.push({ customerPhone: { contains: digits, mode: 'insensitive' } })
  }
  if (start || end) {
    const { timeZone } = await getBillingSettings()
    const [bounds] = await db.$queryRaw<Array<{ first: Date | null; after: Date | null }>>`
      SELECT ${start ?? null}::date::timestamp AT TIME ZONE ${timeZone} AS first,
        (${end ?? null}::date + 1)::timestamp AT TIME ZONE ${timeZone} AS after
    `
    where.createdAt = { gte: bounds.first ?? undefined, lt: bounds.after ?? undefined }
  }
  const orders = {
    newest: { createdAt: 'desc' }, oldest: { createdAt: 'asc' },
    'amount-high': { grandTotal: 'desc' }, 'amount-low': { grandTotal: 'asc' },
  } as const
  const [items, total] = await salesPage(where, page, limit, orders[sort])
  res.json({ items, total, page, limit })
})

history.get('/sales/:id', async (req, res) => {
  res.json(await db.invoice.findUniqueOrThrow({ where: { id: idSchema.parse(req.params.id) }, select: invoiceFields }))
})

history.get('/sales/:id/pdf', async (req, res) => {
  const invoice = await db.invoice.findUniqueOrThrow({ where: { id: idSchema.parse(req.params.id) }, select: invoiceFields })
  const pdf = await renderInvoicePdf(invoice)
  res.type('application/pdf').attachment(`${invoice.number}.pdf`).send(pdf)
})
