import { createHash } from 'node:crypto'
import { Prisma, type Role } from '@prisma/client'
import { calculateBill, CalculationError, decimal, paise } from './billing-calculation.js'
import type { BillingSettings, Checkout } from './billing-schema.js'
import { db } from './db.js'
import { ApiError } from './errors.js'

const settingsDefaults = {
  name: 'Nutri5D', address: null, phone: null, gstin: null,
  timeZone: 'Asia/Kolkata', currency: 'INR', taxTreatment: 'NONE', pricingMode: 'EXCLUSIVE',
  roundToRupee: false, allowGuest: false, allowDiscounts: true, allowPriceOverrides: false,
} satisfies BillingSettings & { timeZone: string; currency: string }

export async function getBillingSettings(client: Pick<Prisma.TransactionClient, 'businessSettings'> = db) {
  const row = await client.businessSettings.findUnique({ where: { id: 1 } })
  if (!row) return settingsDefaults
  const { id: _id, createdAt: _created, updatedAt: _updated, ...settings } = row
  return settings
}

export const customerFields = { id: true, name: true, phone: true, email: true, address: true } as const

const paymentFields = { method: true, amount: true, reference: true, status: true, paidAt: true } as const
export const saleFields = {
  id: true, number: true, customerName: true, customerPhone: true, createdAt: true, currency: true,
  businessTimeZone: true, grandTotal: true, paymentStatus: true,
  cancellation: { select: { reason: true, createdAt: true, refunds: { select: { paymentId: true, method: true, amount: true, disbursement: { select: { paidAt: true, reference: true } } } } } },
  payments: { select: paymentFields, orderBy: { position: 'asc' } },
} satisfies Prisma.InvoiceSelect

export const invoiceFields = {
  ...saleFields,
  customerEmail: true, customerAddress: true,
  businessName: true, businessAddress: true, businessPhone: true, businessGstin: true,
  taxTreatment: true, pricingMode: true,
  subtotal: true, itemDiscount: true, cartDiscount: true, taxableAmount: true,
  taxAmount: true, cgst: true, sgst: true, igst: true, rounding: true, amountPaid: true,
  items: { orderBy: { position: 'asc' }, select: {
    id: true, productId: true, productName: true, sku: true, quantity: true, unitPrice: true,
    subtotal: true, itemDiscount: true, cartDiscount: true, taxableAmount: true,
    taxRate: true, taxAmount: true, cgst: true, sgst: true, igst: true, lineTotal: true,
  } },
} satisfies Prisma.InvoiceSelect

async function resolveCustomer(tx: Prisma.TransactionClient, input: Checkout['customer'], allowGuest: boolean) {
  if (input.kind === 'guest') {
    if (!allowGuest) throw new ApiError(403, 'GUEST_DISABLED', 'Guest billing is disabled.')
    return null
  }
  if (input.kind === 'existing') {
    const customer = await tx.customer.findUnique({ where: { id: input.id }, select: customerFields })
    if (!customer) throw new ApiError(404, 'CUSTOMER_NOT_FOUND', 'The selected customer could not be found.')
    return customer
  }
  const { kind: _kind, ...details } = input
  const inserted = await tx.customer.createMany({ data: [details], skipDuplicates: true })
  if (!inserted.count) {
    throw new ApiError(409, 'CUSTOMER_EXISTS', 'This mobile number already belongs to a customer. Look up the saved profile.')
  }
  return tx.customer.findUniqueOrThrow({ where: { phone: details.phone }, select: customerFields })
}

type LockedProduct = {
  id: string
  name: string
  sku: string
  purchasePrice: Prisma.Decimal
  sellingPrice: Prisma.Decimal
  mrp: Prisma.Decimal
  gstRate: Prisma.Decimal
  currentStock: number
  expiryDate: Date | null
  archivedAt: Date | null
}

export async function checkout(input: Checkout, seller: { id: string; role: Role }) {
  const items = [...input.items].sort((a, b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)
  // The browser may reorder the catalog. The same cart must still hash identically.
  const requestHash = createHash('sha256').update(JSON.stringify({ ...input, items })).digest('hex')

  return db.$transaction(async tx => {
    // Concurrent requests with the same key wait for the original checkout to commit or roll back.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${input.requestKey}::text, 0))`
    const prior = await tx.invoice.findUnique({
      where: { requestKey: input.requestKey }, select: { id: true, sellerId: true, requestHash: true },
    })
    if (prior) {
      if (prior.sellerId !== seller.id || prior.requestHash !== requestHash) {
        throw new ApiError(409, 'CHECKOUT_KEY_CONFLICT', 'This checkout key is already linked to a different sale.')
      }
      const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: prior.id }, select: invoiceFields })
      return { invoice, created: false }
    }

    const settings = await getBillingSettings(tx)
    if ((settings.taxTreatment === 'NONE') !== (input.taxTreatment === 'NONE')) {
      throw new ApiError(409, 'TAX_CONFIGURATION_CHANGED', 'The business GST settings changed. Review the bill before checkout.')
    }
    if (!settings.allowDiscounts && (input.cartDiscount || items.some(item => item.discount))) {
      throw new ApiError(403, 'DISCOUNTS_DISABLED', 'Discounts are disabled in Billing settings.')
    }
    if (items.some(item => item.priceOverride !== null) && (!settings.allowPriceOverrides || seller.role !== 'ADMIN')) {
      throw new ApiError(403, 'PRICE_OVERRIDE_FORBIDDEN', 'Price overrides require an administrator and must be enabled in Billing settings.')
    }

    const customer = await resolveCustomer(tx, input.customer, settings.allowGuest)
    // All checkouts acquire product locks in the same database order.
    const locked = await tx.$queryRaw<LockedProduct[]>`
      SELECT "id", "name", "sku", "purchasePrice", "sellingPrice", "mrp", "gstRate", "currentStock", "expiryDate", "archivedAt"
      FROM "Product" WHERE "id" IN (${Prisma.join(items.map(item => item.productId))})
      ORDER BY "id" FOR UPDATE
    `
    const products = new Map(locked.map(product => [product.id, product]))
    // Expiry dates are plain calendar dates; a product stays sellable through that day in the shop's timezone.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
    const saleLines = items.map(item => {
      const product = products.get(item.productId)
      if (!product || product.archivedAt) throw new ApiError(409, 'PRODUCT_UNAVAILABLE', 'A product in the bill is unavailable.')
      if (product.expiryDate && product.expiryDate.toISOString().slice(0, 10) < today) {
        throw new ApiError(409, 'PRODUCT_EXPIRED', `${product.name} has expired and cannot be sold.`)
      }
      if (item.quantity > product.currentStock) {
        throw new ApiError(409, 'INSUFFICIENT_STOCK', `Only ${product.currentStock} units of ${product.name} remain in stock.`)
      }
      return { item, product, unitPrice: item.priceOverride ?? product.sellingPrice.toFixed(2) }
    })

    let totals: ReturnType<typeof calculateBill>
    try {
      totals = calculateBill(saleLines.map(({ item, product, unitPrice }) => ({
        quantity: item.quantity, discount: item.discount, gstRate: product.gstRate.toFixed(2), unitPrice,
      })), {
        cartDiscount: input.cartDiscount, taxTreatment: input.taxTreatment,
        pricingMode: settings.pricingMode, roundToRupee: settings.roundToRupee,
      })
    } catch (error) {
      if (error instanceof CalculationError) throw new ApiError(400, 'INVALID_DISCOUNT', error.message)
      throw error
    }
    // MRP includes all taxes, so compare it with what the customer actually pays.
    let ceiling = 0n
    saleLines.forEach(({ item, product }, index) => {
      const maximum = paise(product.mrp.toFixed(2)) * BigInt(item.quantity)
      ceiling += maximum
      if (totals.lines[index].lineTotal > maximum) {
        throw new ApiError(409, 'PRICE_ABOVE_MRP', `${product.name} would be billed above its MRP. An administrator must correct the price.`)
      }
    })
    if (totals.grandTotal > ceiling) throw new ApiError(409, 'PRICE_ABOVE_MRP', 'Rounding would take this bill above MRP.')
    if (totals.grandTotal !== paise(input.expectedTotal)) {
      throw new ApiError(409, 'TOTAL_CHANGED', 'The bill total changed. Refresh the cart and review the amount before retrying.')
    }

    const amountPaid = input.payments.reduce((sum, payment) => sum + paise(payment.amount), 0n)
    if (amountPaid !== totals.grandTotal) {
      throw new ApiError(400, 'PAYMENT_TOTAL_MISMATCH', 'Recorded payments must equal the final payable amount.')
    }

    const now = new Date()
    const year = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: settings.timeZone }).format(now))
    const [sequence] = await tx.$queryRaw<{ lastNumber: number }[]>`
      INSERT INTO "InvoiceSequence" ("year", "lastNumber") VALUES (${year}::integer, 1)
      ON CONFLICT ("year") DO UPDATE SET "lastNumber" = "InvoiceSequence"."lastNumber" + 1
      RETURNING "lastNumber"
    `
    const invoice = await tx.invoice.create({
      data: {
        number: `N5D-${year}-${String(sequence.lastNumber).padStart(6, '0')}`,
        requestKey: input.requestKey, requestHash, sellerId: seller.id,
        customerId: customer?.id, customerName: customer?.name, customerPhone: customer?.phone,
        customerEmail: customer?.email, customerAddress: customer?.address,
        businessName: settings.name, businessAddress: settings.address, businessPhone: settings.phone,
        businessGstin: settings.gstin, businessTimeZone: settings.timeZone, currency: settings.currency,
        taxTreatment: input.taxTreatment, pricingMode: settings.pricingMode,
        subtotal: decimal(totals.subtotal), itemDiscount: decimal(totals.itemDiscount), cartDiscount: decimal(totals.cartDiscount),
        taxableAmount: decimal(totals.taxableAmount), taxAmount: decimal(totals.taxAmount),
        cgst: decimal(totals.cgst), sgst: decimal(totals.sgst), igst: decimal(totals.igst), rounding: decimal(totals.rounding),
        grandTotal: decimal(totals.grandTotal), amountPaid: decimal(amountPaid), paymentStatus: 'PAID', createdAt: now,
        items: { create: saleLines.map(({ product, item, unitPrice }, position) => {
          const line = totals.lines[position]
          return {
            productId: product.id, productName: product.name, sku: product.sku, position, quantity: item.quantity,
            unitPrice, catalogPrice: product.sellingPrice, unitCost: product.purchasePrice, mrp: product.mrp,
            taxRate: input.taxTreatment === 'NONE' ? '0' : product.gstRate,
            subtotal: decimal(line.subtotal), itemDiscount: decimal(line.itemDiscount), cartDiscount: decimal(line.cartDiscount),
            taxableAmount: decimal(line.taxableAmount), taxAmount: decimal(line.taxAmount),
            cgst: decimal(line.cgst), sgst: decimal(line.sgst), igst: decimal(line.igst), lineTotal: decimal(line.lineTotal),
          }
        }) },
        payments: { create: input.payments.map((payment, position) => ({ ...payment, position, paidAt: now })) },
      },
      select: invoiceFields,
    })

    const deductions = saleLines.map(({ item }) => Prisma.sql`(${item.productId}::text, ${item.quantity}::integer)`)
    const updated = await tx.$executeRaw`
      UPDATE "Product" AS product
      SET "currentStock" = product."currentStock" - sale.quantity, "updatedAt" = ${now}
      FROM (VALUES ${Prisma.join(deductions)}) AS sale(id, quantity)
      WHERE product.id = sale.id AND product."currentStock" >= sale.quantity AND product."archivedAt" IS NULL
    `
    if (updated !== saleLines.length) throw new ApiError(409, 'INSUFFICIENT_STOCK', 'Stock changed while processing this checkout.')

    await tx.inventoryMovement.createMany({
      data: invoice.items.map(line => {
        const product = products.get(line.productId)!
        return {
          productId: product.id, invoiceItemId: line.id, userId: seller.id, type: 'SALE', reason: 'Sale',
          previousQuantity: product.currentStock, quantityChange: -line.quantity, newQuantity: product.currentStock - line.quantity,
          createdAt: now,
        }
      }),
    })
    return { invoice, created: true }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 7_000, timeout: 15_000 })
}
