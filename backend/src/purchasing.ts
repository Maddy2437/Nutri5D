import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { decimal, paise } from './billing-calculation.js'
import { checkoutKeySchema, paymentMethods } from './billing-schema.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { idSchema, MAX_STOCK, pageQuery } from './inventory-schema.js'

type Tx = Prisma.TransactionClient
const text = (max: number) => z.string().trim().min(1).max(max)
const optional = (max: number) => text(max).nullable().default(null)
const money = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to two decimal places.')
const supplierSchema = z.strictObject({
  name: text(120), phone: optional(30), address: optional(500), gstin: optional(15),
  email: z.string().trim().pipe(z.email()).nullable().default(null),
})
const paymentSchema = z.strictObject({
  requestKey: checkoutKeySchema, method: z.enum(paymentMethods),
  amount: money.refine(value => paise(value) > 0n, 'Payment must be greater than zero.'), reference: optional(120),
})
const purchaseSchema = z.strictObject({
  requestKey: checkoutKeySchema, supplierId: idSchema,
  reference: text(64).transform(value => value.toUpperCase()), date: z.iso.date(),
  items: z.array(z.strictObject({
    productId: idSchema, quantity: z.number().int().min(1).max(1_000_000),
    unitCost: money, discount: money.default('0'), tax: money.default('0'),
  })).min(1).max(100).refine(items => new Set(items.map(i => i.productId)).size === items.length, 'A product can appear only once.'),
})

const include = {
  supplier: { select: { id: true, name: true } }, items: true,
  payments: { orderBy: { createdAt: 'asc' }, include: { reversal: true } },
} satisfies Prisma.PurchaseInclude

function view(purchase: Prisma.PurchaseGetPayload<{ include: typeof include }>) {
  const { total, paid, voidedAt, requestHash: _, ...rest } = purchase
  const status = voidedAt ? 'VOID' : paid.equals(total) ? 'PAID' : paid.isZero() ? 'UNPAID' : 'PARTIALLY_PAID'
  return { ...rest, voidedAt, total: total.toFixed(2), paid: paid.toFixed(2), due: voidedAt ? '0.00' : total.minus(paid).toFixed(2), status }
}
const load = async (tx: Tx, id: string) => view(await tx.purchase.findUniqueOrThrow({ where: { id }, include }))
const lockKey = (tx: Tx, key: string) => tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`
const lockPurchase = async (tx: Tx, id: string) => {
  await tx.$queryRaw`SELECT "id" FROM "Purchase" WHERE "id" = ${id} FOR UPDATE`
  return tx.purchase.findUniqueOrThrow({ where: { id }, include })
}
// Same lock order as checkout, so sales and purchases cannot deadlock or lose updates.
const lockProducts = async (tx: Tx, ids: string[]) => {
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`
  return new Map((await tx.product.findMany({ where: { id: { in: ids } } })).map(p => [p.id, p]))
}

export const purchasing = Router()

// The product form reads this list, so names stay visible to signed-in staff.
purchasing.get('/suppliers', async (_req, res) => {
  const rows = await db.supplier.findMany({
    where: { archivedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    include: { purchases: { where: { voidedAt: null }, select: { total: true, paid: true } } },
  })
  const admin = res.locals.user.role === 'ADMIN'
  res.json(rows.map(({ purchases, ...s }) => admin
    ? { ...s, due: purchases.reduce((sum, p) => sum.plus(p.total).minus(p.paid), new Prisma.Decimal(0)).toFixed(2) }
    : { id: s.id, name: s.name }))
})
purchasing.get('/suppliers/:id', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const [supplier, totals, payments] = await db.$transaction([
    db.supplier.findUniqueOrThrow({ where: { id } }),
    db.purchase.aggregate({ where: { supplierId: id, voidedAt: null }, _sum: { total: true, paid: true } }),
    db.supplierPayment.findMany({ where: { purchase: { supplierId: id } }, orderBy: { createdAt: 'desc' }, take: 100,
      include: { reversal: true, purchase: { select: { id: true, reference: true } } } }),
  ])
  res.json({ ...supplier, due: new Prisma.Decimal(totals._sum.total ?? 0).minus(totals._sum.paid ?? 0).toFixed(2), payments })
})
purchasing.post('/suppliers', requireAdmin, async (req, res) => {
  res.status(201).json(await db.supplier.create({ data: supplierSchema.parse(req.body) }))
})
purchasing.put('/suppliers/:id', requireAdmin, async (req, res) => {
  res.json(await db.supplier.update({ where: { id: idSchema.parse(req.params.id), archivedAt: null }, data: supplierSchema.parse(req.body) }))
})
purchasing.delete('/suppliers/:id', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${id} FOR UPDATE`
    const open = await tx.purchase.aggregate({ where: { supplierId: id, voidedAt: null }, _sum: { total: true, paid: true } })
    if (!new Prisma.Decimal(open._sum.total ?? 0).equals(open._sum.paid ?? 0)) throw new ApiError(409, 'SUPPLIER_HAS_DUES', 'Settle or void the outstanding purchases first.')
    if (await tx.purchase.count({ where: { supplierId: id } })) await tx.supplier.update({ where: { id }, data: { archivedAt: new Date() } })
    else await tx.supplier.delete({ where: { id } })
  })
  res.status(204).end()
})

purchasing.get('/purchases', requireAdmin, async (req, res) => {
  const { page, limit, supplierId } = z.strictObject({ ...pageQuery, supplierId: idSchema.optional() }).parse(req.query)
  const where = { supplierId }
  const [items, total] = await db.$transaction([
    db.purchase.findMany({ where, include, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    db.purchase.count({ where }),
  ])
  res.json({ items: items.map(view), total, page, limit })
})
purchasing.get('/purchases/:id', requireAdmin, async (req, res) => {
  res.json(await load(db, idSchema.parse(req.params.id)))
})

purchasing.post('/purchases', requireAdmin, async (req, res) => {
  const input = purchaseSchema.parse(req.body)
  input.items.sort((a, b) => a.productId < b.productId ? -1 : 1)
  const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const userId: string = res.locals.user.id
  const result = await db.$transaction(async tx => {
    await lockKey(tx, input.requestKey)
    const prior = await tx.purchase.findUnique({ where: { requestKey: input.requestKey } })
    if (prior) {
      if (prior.requestHash !== requestHash) throw new ApiError(409, 'REQUEST_KEY_CONFLICT', 'This key belongs to a different purchase.')
      return { status: 200, body: await load(tx, prior.id) }
    }
    await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${input.supplierId} FOR UPDATE`
    if (!await tx.supplier.findFirst({ where: { id: input.supplierId, archivedAt: null } })) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found.')
    if (await tx.purchase.findFirst({ where: { supplierId: input.supplierId, reference: input.reference, voidedAt: null } })) {
      throw new ApiError(409, 'DUPLICATE_REFERENCE', 'This supplier bill number is already recorded.')
    }
    const products = await lockProducts(tx, input.items.map(i => i.productId))
    let subtotal = 0n, discount = 0n, tax = 0n
    const lines = input.items.map(item => {
      const product = products.get(item.productId)
      if (!product || product.archivedAt) throw new ApiError(409, 'PRODUCT_UNAVAILABLE', 'A product is unavailable.')
      if (product.currentStock + item.quantity > MAX_STOCK) throw new ApiError(409, 'INVALID_STOCK_BALANCE', 'Stock would exceed the supported range.')
      const gross = paise(item.unitCost) * BigInt(item.quantity), off = paise(item.discount), gst = paise(item.tax)
      if (off > gross) throw new ApiError(400, 'INVALID_DISCOUNT', 'Discount cannot exceed the line amount.')
      subtotal += gross; discount += off; tax += gst
      const quantity = BigInt(item.quantity)
      return { ...item, productName: product.name, lineTotal: decimal(gross - off + gst), previousCost: product.purchasePrice, newCost: decimal((gross - off + quantity / 2n) / quantity) }
    })
    const purchase = await tx.purchase.create({ data: {
      supplierId: input.supplierId, reference: input.reference, date: new Date(input.date), requestKey: input.requestKey, requestHash,
      subtotal: decimal(subtotal), discount: decimal(discount), tax: decimal(tax), total: decimal(subtotal - discount + tax),
      createdById: userId, items: { create: lines },
    } })
    for (const line of lines) {
      const before = products.get(line.productId)!.currentStock
      await tx.product.update({ where: { id: line.productId }, data: { currentStock: before + line.quantity, purchasePrice: line.newCost } })
      await tx.inventoryMovement.create({ data: {
        productId: line.productId, userId, purchaseId: purchase.id, type: 'PURCHASE', reason: `Purchase ${input.reference}`,
        previousQuantity: before, quantityChange: line.quantity, newQuantity: before + line.quantity,
      } })
    }
    return { status: 201, body: await load(tx, purchase.id) }
  }, { timeout: 15_000 })
  res.status(result.status).json(result.body)
})

purchasing.post('/purchases/:id/payments', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const data = paymentSchema.parse(req.body)
  const result = await db.$transaction(async tx => {
    await lockKey(tx, data.requestKey)
    const prior = await tx.supplierPayment.findUnique({ where: { requestKey: data.requestKey } })
    if (prior) {
      if (prior.purchaseId !== id || prior.method !== data.method || !prior.amount.equals(data.amount) || prior.reference !== data.reference) {
        throw new ApiError(409, 'REQUEST_KEY_CONFLICT', 'This key belongs to a different payment.')
      }
      return { status: 200, body: await load(tx, id) }
    }
    const purchase = await lockPurchase(tx, id)
    if (purchase.voidedAt) throw new ApiError(409, 'PURCHASE_VOID', 'This purchase is void.')
    if (purchase.paid.plus(data.amount).greaterThan(purchase.total)) throw new ApiError(409, 'OVERPAYMENT', 'Payment exceeds the outstanding amount.')
    await tx.supplierPayment.create({ data: { ...data, purchaseId: id, userId: res.locals.user.id } })
    await tx.purchase.update({ where: { id }, data: { paid: { increment: data.amount } } })
    return { status: 201, body: await load(tx, id) }
  })
  res.status(result.status).json(result.body)
})

purchasing.post('/purchases/:id/void', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const { reason } = z.strictObject({ reason: text(400) }).parse(req.body)
  const userId: string = res.locals.user.id
  res.json(await db.$transaction(async tx => {
    const purchase = await lockPurchase(tx, id)
    if (purchase.voidedAt) return view(purchase)
    if (purchase.payments.some(payment => !payment.reversal)) throw new ApiError(409, 'PURCHASE_HAS_PAYMENTS', 'A purchase with active payments cannot be voided. Reverse them first.')
    const products = await lockProducts(tx, purchase.items.map(i => i.productId))
    for (const item of purchase.items) {
      const product = products.get(item.productId)!
      const after = product.currentStock - item.quantity
      if (after < 0) throw new ApiError(409, 'INSUFFICIENT_STOCK', `${product.name} has already been sold or removed; this purchase cannot be voided.`)
      await tx.product.update({ where: { id: product.id }, data: {
        currentStock: after, ...(product.purchasePrice.equals(item.newCost) && { purchasePrice: item.previousCost }),
      } })
      await tx.inventoryMovement.create({ data: {
        productId: product.id, userId, purchaseId: id, type: 'PURCHASE_VOID', reason,
        previousQuantity: product.currentStock, quantityChange: -item.quantity, newQuantity: after,
      } })
    }
    await tx.purchase.update({ where: { id }, data: { voidedAt: new Date(), voidedById: userId, voidReason: reason } })
    return load(tx, id)
  }, { timeout: 15_000 }))
})

purchasing.post('/purchases/:id/payments/:paymentId/reverse', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id), paymentId = idSchema.parse(req.params.paymentId)
  const { reason } = z.strictObject({ reason: text(400) }).parse(req.body)
  res.json(await db.$transaction(async tx => {
    const purchase = await lockPurchase(tx, id)
    const payment = purchase.payments.find(row => row.id === paymentId)
    if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Payment not found.')
    if (!payment.reversal) {
      await tx.paymentReversal.create({ data: { paymentId, reason, userId: res.locals.user.id } })
      await tx.purchase.update({ where: { id }, data: { paid: { decrement: payment.amount } } })
    }
    return load(tx, id)
  }))
})
