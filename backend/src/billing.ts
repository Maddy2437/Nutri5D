import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { billingSettingsSchema, checkoutSchema, phoneSchema } from './billing-schema.js'
import { checkout, customerFields, getBillingSettings } from './checkout.js'
import { db } from './db.js'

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
