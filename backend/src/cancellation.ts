import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { invoiceFields } from './checkout.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { idSchema, MAX_STOCK } from './inventory-schema.js'

export const cancellation = Router()

cancellation.post('/sales/:id/cancel', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const { reason } = z.strictObject({ reason: z.string().trim().min(1).max(400) }).parse(req.body)
  const userId: string = res.locals.user.id
  res.json(await db.$transaction(async tx => {
    // The row lock makes a concurrent request wait, then see the finished cancellation.
    await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id} FOR UPDATE`
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, payments: true, cancellation: true } })
    if (!invoice.cancellation) {
      await tx.invoiceCancellation.create({ data: {
        invoiceId: id, reason, userId,
        refunds: { create: invoice.payments.map(({ id: paymentId, method, amount }) => ({ paymentId, method, amount })) },
      } })
      const ids = invoice.items.map(item => item.productId)
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`
      for (const item of invoice.items) {
        const product = await tx.product.findUniqueOrThrow({ where: { id: item.productId } })
        const after = product.currentStock + item.quantity
        if (after > MAX_STOCK) throw new ApiError(409, 'INVALID_STOCK_BALANCE', 'Restoring this stock would exceed the supported range.')
        await tx.product.update({ where: { id: product.id }, data: { currentStock: after } })
        await tx.inventoryMovement.create({ data: {
          productId: product.id, userId, cancelledInvoiceId: id, type: 'SALE_CANCEL', reason,
          previousQuantity: product.currentStock, quantityChange: item.quantity, newQuantity: after,
        } })
      }
    }
    return tx.invoice.findUniqueOrThrow({ where: { id }, select: invoiceFields })
  }, { timeout: 15_000 }))
})

// A refund is money owed. It counts as paid out only once an administrator records the payout.
cancellation.post('/sales/:id/refunds/:paymentId/paid', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id), paymentId = idSchema.parse(req.params.paymentId)
  const { reference } = z.strictObject({ reference: z.string().trim().max(120).nullable().default(null) }).parse(req.body)
  await db.refund.findFirstOrThrow({ where: { paymentId, invoiceId: id } })
  await db.refundDisbursement.createMany({ data: [{ paymentId, reference: reference || null, userId: res.locals.user.id }], skipDuplicates: true })
  res.json(await db.invoice.findUniqueOrThrow({ where: { id }, select: invoiceFields }))
})
