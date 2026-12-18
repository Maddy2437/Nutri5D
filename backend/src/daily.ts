import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { checkoutKeySchema } from './billing-schema.js'
import { getBillingSettings } from './checkout.js'
import { db } from './db.js'
import { ApiError } from './errors.js'

type Tx = Prisma.TransactionClient
const money = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to two decimal places.')
const zero = new Prisma.Decimal(0)
const sum = (values: (Prisma.Decimal | null)[]) => values.reduce<Prisma.Decimal>((total, value) => total.plus(value ?? 0), zero)
const byMethod = (rows: { method: string; amount: Prisma.Decimal }[]) => {
  const totals: Record<string, Prisma.Decimal> = {}
  for (const row of rows) totals[row.method] = (totals[row.method] ?? zero).plus(row.amount)
  return Object.fromEntries(Object.entries(totals).map(([method, total]) => [method, total.toFixed(2)]))
}

async function businessToday() {
  const { timeZone } = await getBillingSettings()
  return { timeZone, today: new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()) }
}
async function businessDate(value: unknown) {
  const date = z.iso.date().parse(value)
  const { timeZone, today } = await businessToday()
  if (date > today) throw new ApiError(400, 'FUTURE_DATE', 'This business date has not happened yet.')
  return { date, timeZone }
}

/** Every figure is dated by when that event happened, never by the date of the sale it relates to. */
export async function summarise(tx: Tx, date: string, timeZone: string) {
  const [bounds] = await tx.$queryRaw<{ first: Date; after: Date }[]>`
    SELECT ${date}::date::timestamp AT TIME ZONE ${timeZone} AS first, (${date}::date + 1)::timestamp AT TIME ZONE ${timeZone} AS after`
  const within = { gte: bounds.first, lt: bounds.after }
  const invoiceSums = { subtotal: true, itemDiscount: true, cartDiscount: true, taxAmount: true, grandTotal: true } as const
  const billed = await tx.invoice.aggregate({ where: { createdAt: within }, _count: true, _sum: invoiceSums })
  const cancelled = await tx.invoice.aggregate({ where: { cancellation: { createdAt: within } }, _count: true, _sum: invoiceSums })
  const receipts = await tx.payment.findMany({ where: { paidAt: within }, select: { method: true, amount: true } })
  const recorded = await tx.refund.findMany({ where: { cancellation: { createdAt: within } }, select: { method: true, amount: true } })
  const paidOut = (await tx.refundDisbursement.findMany({ where: { paidAt: within }, select: { refund: { select: { method: true, amount: true } } } })).map(row => row.refund)
  const supplier = await tx.supplierPayment.findMany({ where: { createdAt: within }, select: { method: true, amount: true } })
  const reversed = (await tx.paymentReversal.findMany({ where: { createdAt: within }, select: { payment: { select: { method: true, amount: true } } } })).map(row => row.payment)
  const entries = await tx.cashEntry.findMany({ where: { date: new Date(date) }, orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, amount: true, note: true } })

  const cash = (rows: { method: string; amount: Prisma.Decimal }[]) => sum(rows.filter(row => row.method === 'CASH').map(row => row.amount))
  const drawer = { sales: cash(receipts), refundsPaid: cash(paidOut), supplierPayments: cash(supplier), supplierReversals: cash(reversed), adjustments: sum(entries.map(e => e.amount)) }
  return {
    invoiceCount: billed._count,
    grossSales: sum([billed._sum.subtotal]).toFixed(2),
    discounts: sum([billed._sum.itemDiscount, billed._sum.cartDiscount]).toFixed(2),
    billedTotal: sum([billed._sum.grandTotal]).toFixed(2),
    cancelledCount: cancelled._count,
    cancelledTotal: sum([cancelled._sum.grandTotal]).toFixed(2),
    netSales: sum([billed._sum.grandTotal]).minus(sum([cancelled._sum.grandTotal])).toFixed(2),
    taxCollected: sum([billed._sum.taxAmount]).minus(sum([cancelled._sum.taxAmount])).toFixed(2),
    salesByMethod: byMethod(receipts), refundsRecorded: byMethod(recorded), refundsPaidOut: byMethod(paidOut),
    supplierPayments: byMethod(supplier), supplierReversals: byMethod(reversed),
    entries: entries.map(e => ({ ...e, amount: e.amount.toFixed(2) })),
    cash: Object.fromEntries(Object.entries(drawer).map(([key, value]) => [key, value.toFixed(2)])) as Record<keyof typeof drawer, string>,
    cashMovement: drawer.sales.minus(drawer.refundsPaid).minus(drawer.supplierPayments).plus(drawer.supplierReversals).plus(drawer.adjustments).toFixed(2),
  }
}

const lockDate = (tx: Tx, date: string) => tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${'nutri5d.day.' + date}, 0))`
const assertOpen = async (tx: Tx, date: string) => {
  if (await tx.dailyClosing.findUnique({ where: { date: new Date(date) }, select: { date: true } })) {
    throw new ApiError(409, 'DAY_CLOSED', 'This business date is already closed.')
  }
}
const closingView = <T extends { openingCash: Prisma.Decimal; expectedCash: Prisma.Decimal; countedCash: Prisma.Decimal; variance: Prisma.Decimal }>(row: T) => ({
  ...row, openingCash: row.openingCash.toFixed(2), expectedCash: row.expectedCash.toFixed(2), countedCash: row.countedCash.toFixed(2), variance: row.variance.toFixed(2),
})

export const daily = Router()

daily.get('/daily/:date', requireAdmin, async (req, res) => {
  const { date, timeZone } = await businessDate(req.params.date)
  const result = await db.$transaction(async tx => ({
    summary: await summarise(tx, date, timeZone),
    closing: await tx.dailyClosing.findUnique({ where: { date: new Date(date) } }),
    previous: await tx.dailyClosing.findFirst({ where: { date: { lt: new Date(date) } }, orderBy: { date: 'desc' } }),
  }), { isolationLevel: 'RepeatableRead' })
  res.json({ date, summary: result.summary, closing: result.closing && closingView(result.closing), suggestedOpening: result.previous?.countedCash.toFixed(2) ?? '' })
})

daily.get('/closings', requireAdmin, async (_req, res) => {
  res.json((await db.dailyClosing.findMany({ orderBy: { date: 'desc' }, take: 100 })).map(closingView))
})

daily.post('/daily/:date/entries', requireAdmin, async (req, res) => {
  const { date } = await businessDate(req.params.date)
  const input = z.strictObject({
    requestKey: checkoutKeySchema, kind: z.enum(['EXPENSE', 'CASH_IN', 'CASH_OUT']),
    amount: money.refine(value => Number(value) > 0, 'Enter an amount above zero.'), note: z.string().trim().min(1, 'A note is required.').max(400),
  }).parse(req.body)
  const amount = new Prisma.Decimal(input.amount).times(input.kind === 'CASH_IN' ? 1 : -1)
  await db.$transaction(async tx => {
    await lockDate(tx, date)
    const prior = await tx.cashEntry.findUnique({ where: { requestKey: input.requestKey } })
    if (prior) {
      if (prior.kind !== input.kind || !prior.amount.equals(amount) || prior.note !== input.note) throw new ApiError(409, 'REQUEST_KEY_CONFLICT', 'This key belongs to a different entry.')
      return
    }
    await assertOpen(tx, date)
    await tx.cashEntry.create({ data: { requestKey: input.requestKey, date: new Date(date), kind: input.kind, amount, note: input.note, userId: res.locals.user.id } })
  })
  res.status(201).end()
})

daily.post('/daily/:date/close', requireAdmin, async (req, res) => {
  const { date, timeZone } = await businessDate(req.params.date)
  const input = z.strictObject({
    openingCash: money, countedCash: money, expectedCash: z.string().max(40), note: z.string().trim().max(400).nullable().default(null),
  }).parse(req.body)
  const closing = await db.$transaction(async tx => {
    await lockDate(tx, date)
    await assertOpen(tx, date)
    // Pause money writes for this instant so every figure in the snapshot belongs to the same moment.
    await tx.$executeRaw`LOCK TABLE "Invoice", "InvoiceCancellation", "Refund", "RefundDisbursement", "Payment", "SupplierPayment", "PaymentReversal" IN SHARE MODE`
    const summary = await summarise(tx, date, timeZone)
    const expected = new Prisma.Decimal(input.openingCash).plus(summary.cashMovement)
    // The administrator must have counted against the figure that is being saved.
    if (!expected.equals(input.expectedCash)) throw new ApiError(409, 'FIGURES_CHANGED', 'Transactions changed since this screen loaded. Review the figures and close again.')
    return tx.dailyClosing.create({ data: {
      date: new Date(date), openingCash: input.openingCash, countedCash: input.countedCash, expectedCash: expected,
      variance: new Prisma.Decimal(input.countedCash).minus(expected), note: input.note || null, summary, userId: res.locals.user.id,
    } })
  }, { timeout: 15_000 })
  res.status(201).json(closingView(closing))
})
