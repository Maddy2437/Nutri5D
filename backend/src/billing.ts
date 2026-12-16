import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { billingSettingsSchema, checkoutSchema, phoneSchema } from './billing-schema.js'
import { checkout, customerFields, getBillingSettings, invoiceFields, saleFields } from './checkout.js'
import { db } from './db.js'
import { idSchema, pageQuery } from './inventory-schema.js'

export const billing = Router()

billing.get('/billing/settings', async (_req, res) => {
  res.json(await getBillingSettings())
})

billing.put('/billing/settings', requireAdmin, async (req, res) => {
  const data = billingSettingsSchema.parse(req.body)
  const { id: _id, createdAt: _created, updatedAt: _updated, ...settings } = await db.businessSettings.upsert({
    where: { id: 1 }, create: { id: 1, ...data }, update: data,
  })
  res.json(settings)
})

billing.post('/billing/customers/lookup', async (req, res) => {
  const { phone } = z.strictObject({ phone: phoneSchema }).parse(req.body)
  const customer = await db.customer.findUnique({ where: { phone }, select: customerFields })
  res.json({ customer, phone })
})

billing.post('/billing/checkout', async (req, res) => {
  const { invoice, created } = await checkout(checkoutSchema.parse(req.body), res.locals.user)
  res.location(`/api/sales/${invoice.id}`).status(created ? 201 : 200).json(invoice)
})

billing.get('/sales', async (req, res) => {
  const { page, limit } = z.strictObject(pageQuery).parse(req.query)
  const [items, total] = await db.$transaction([
    db.invoice.findMany({
      select: saleFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit,
    }),
    db.invoice.count(),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  res.json({ items, total, page, limit })
})

billing.get('/sales/:id', async (req, res) => {
  const invoice = await db.invoice.findUniqueOrThrow({ where: { id: idSchema.parse(req.params.id) }, select: invoiceFields })
  res.json(invoice)
})
