import { z } from 'zod'
import { idSchema, MAX_STOCK } from './inventory-schema.js'

export const taxTreatments = ['NONE', 'CGST_SGST', 'IGST'] as const
export const pricingModes = ['EXCLUSIVE', 'INCLUSIVE'] as const
export const paymentMethods = ['CASH', 'CARD', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const
export const taxTreatmentSchema = z.enum(taxTreatments)
export const pricingModeSchema = z.enum(pricingModes)
export type TaxTreatment = z.infer<typeof taxTreatmentSchema>
export type PricingMode = z.infer<typeof pricingModeSchema>
export type PaymentMethod = typeof paymentMethods[number]

const money = z.string().trim().regex(/^\d{1,24}(\.\d{1,2})?$/, 'Enter an amount with up to two decimal places.')
const unitPrice = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter a unit price with up to two decimal places.')
const percent = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage with up to two decimal places.')
  .refine(value => Number(value) <= 100, 'Discount cannot exceed 100%.')
const text = (limit: number) => z.string().trim().min(1).max(limit)
const optionalText = (limit: number) => text(limit).nullable().default(null)

export const phoneSchema = z.string().trim().max(30).regex(/^\+?[\d ().-]+$/, 'Enter an Indian mobile number.')
  .transform(value => value.replace(/[ ().-]/g, '').replace(/^(?:\+91|0091|91|0)(?=[6-9]\d{9}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.'))
  .transform(value => `+91${value}`)

export const newCustomerSchema = z.strictObject({
  kind: z.literal('new'),
  phone: phoneSchema,
  name: text(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()).nullable().default(null),
  address: optionalText(500),
})

const customer = z.discriminatedUnion('kind', [
  newCustomerSchema,
  z.strictObject({ kind: z.literal('existing'), id: idSchema }),
  z.strictObject({ kind: z.literal('guest') }),
])

export const discountSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('FIXED'), value: money }),
  z.strictObject({ kind: z.literal('PERCENT'), value: percent }),
])
export type Discount = z.infer<typeof discountSchema>

const quantity = z.number().int().min(1).max(MAX_STOCK)
export const checkoutKeySchema = z.uuidv4().transform(value => value.toLowerCase())
export const checkoutSchema = z.strictObject({
  requestKey: checkoutKeySchema,
  customer,
  taxTreatment: taxTreatmentSchema,
  expectedTotal: money,
  cartDiscount: discountSchema.nullable().default(null),
  items: z.array(z.strictObject({
    productId: idSchema,
    quantity,
    discount: discountSchema.nullable().default(null),
    priceOverride: unitPrice.nullable().default(null),
  })).min(1).max(100).refine(items => new Set(items.map(item => item.productId)).size === items.length, 'A product can appear only once.'),
  payments: z.array(z.strictObject({
    method: z.enum(paymentMethods),
    amount: money.refine(value => /[1-9]/.test(value), 'Payment must be greater than zero.'),
    reference: optionalText(120),
  })).max(10),
})
export type CheckoutInput = z.input<typeof checkoutSchema>
export type Checkout = z.output<typeof checkoutSchema>

export const billingSettingsSchema = z.strictObject({
  name: text(120),
  address: optionalText(500),
  phone: optionalText(30),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, 'Enter a 15-character GSTIN.').nullable().default(null),
  taxTreatment: taxTreatmentSchema,
  pricingMode: pricingModeSchema,
  roundToRupee: z.boolean(),
  allowGuest: z.boolean(),
  allowDiscounts: z.boolean(),
  allowPriceOverrides: z.boolean(),
})
export type BillingSettings = z.output<typeof billingSettingsSchema>
