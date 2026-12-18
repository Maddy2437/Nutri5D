import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { getBillingSettings } from './checkout.js'
import { summarise } from './daily.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import { phoneSearch } from './history.js'

const text = z.string().trim().max(120)
const date = z.iso.date()
const filterShape = {
  search: text, start: date, end: date, method: z.enum(['CASH', 'CARD', 'UPI', 'BANK_TRANSFER', 'OTHER']),
  status: text, categoryId: text, productId: text, supplierId: text,
}
type Filters = Partial<Record<keyof typeof filterShape, string>>
type Tx = Prisma.TransactionClient
const like = (value: string) => '%' + value.replace(/[\\%_]/g, '\\$&') + '%'
const and = (parts: (Prisma.Sql | false | '' | undefined)[]) => {
  const used = parts.filter((part): part is Prisma.Sql => !!part)
  return used.length ? Prisma.sql`WHERE ${Prisma.join(used, ' AND ')}` : Prisma.empty
}

/** Timestamps are stored in UTC; show and filter them in the shop's timezone. */
function clock(tz: string, f: Filters) {
  return {
    local: (column: string) => Prisma.sql`to_char((${Prisma.raw(column)} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD HH24:MI:SS')`,
    between: (column: string) => and2([
      f.start && Prisma.sql`${Prisma.raw(column)} >= (${f.start}::date::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC'`,
      f.end && Prisma.sql`${Prisma.raw(column)} < ((${f.end}::date + 1)::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC'`,
    ]),
  }
}
const and2 = (parts: (Prisma.Sql | '' | undefined)[]) => {
  const used = parts.filter((part): part is Prisma.Sql => !!part)
  return used.length ? Prisma.join(used, ' AND ') : Prisma.sql`TRUE`
}
const days = (column: string, f: Filters) => and2([
  f.start && Prisma.sql`${Prisma.raw(column)} >= ${f.start}::date`, f.end && Prisma.sql`${Prisma.raw(column)} <= ${f.end}::date`,
])

type Clock = ReturnType<typeof clock>
type Dataset = { allow: (keyof Filters)[]; columns: string[]; query: (f: Filters, t: Clock) => Prisma.Sql }
const range: (keyof Filters)[] = ['start', 'end']
const cancelled = Prisma.sql`EXISTS (SELECT 1 FROM "InvoiceCancellation" c WHERE c."invoiceId" = i."id")`

const datasets: Record<string, Dataset> = {
  products: {
    allow: ['search', 'categoryId', 'status'],
    columns: ['Product ID', 'SKU', 'Barcode', 'Name', 'Category', 'Stock', 'Minimum stock', 'Purchase price (INR)', 'Selling price (INR)', 'MRP (INR)', 'GST %', 'Expiry date', 'Archived'],
    query: f => Prisma.sql`SELECT p."id", p."sku", p."barcode", p."name", g."name", p."currentStock", p."minStock", p."purchasePrice"::text, p."sellingPrice"::text, p."mrp"::text, p."gstRate"::text, p."expiryDate"::text, CASE WHEN p."archivedAt" IS NULL THEN 'No' ELSE 'Yes' END
      FROM "Product" p JOIN "Category" g ON g."id" = p."categoryId" ${and([
        f.status === 'archived' ? Prisma.sql`p."archivedAt" IS NOT NULL` : Prisma.sql`p."archivedAt" IS NULL`,
        f.status === 'out-of-stock' && Prisma.sql`p."currentStock" = 0`,
        f.status === 'low-stock' && Prisma.sql`p."currentStock" > 0 AND p."currentStock" <= p."minStock"`,
        f.status === 'in-stock' && Prisma.sql`p."currentStock" > p."minStock"`,
        f.categoryId && Prisma.sql`p."categoryId" = ${f.categoryId}`,
        f.search && Prisma.sql`(p."name" ILIKE ${like(f.search)} OR p."sku" ILIKE ${like(f.search)})`,
      ])} ORDER BY p."name", p."id"`,
  },
  movements: {
    allow: [...range, 'productId'],
    columns: ['Movement ID', 'Date (IST)', 'Product ID', 'SKU', 'Product', 'Type', 'Before', 'Change', 'After', 'Reason', 'User ID', 'Invoice item ID', 'Purchase ID', 'Cancelled invoice ID'],
    query: (f, t) => Prisma.sql`SELECT m."id", ${t.local('m."createdAt"')}, p."id", p."sku", p."name", m."type"::text, m."previousQuantity", m."quantityChange", m."newQuantity", m."reason", m."userId", m."invoiceItemId", m."purchaseId", m."cancelledInvoiceId"
      FROM "InventoryMovement" m JOIN "Product" p ON p."id" = m."productId" ${and([t.between('m."createdAt"'), f.productId && Prisma.sql`p."id" = ${f.productId}`])} ORDER BY m."createdAt", m."id"`,
  },
  sales: {
    allow: [...range, 'search', 'method', 'status'],
    columns: ['Invoice ID', 'Invoice number', 'Date (IST)', 'Customer ID', 'Customer', 'Mobile', 'Subtotal (INR)', 'Item discount (INR)', 'Cart discount (INR)', 'Taxable (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total (INR)', 'Status', 'Payments'],
    query: (f, t) => {
      const digits = f.search ? phoneSearch(f.search) : ''
      return Prisma.sql`SELECT i."id", i."number", ${t.local('i."createdAt"')}, i."customerId", i."customerName", i."customerPhone", i."subtotal"::text, i."itemDiscount"::text, i."cartDiscount"::text, i."taxableAmount"::text, i."cgst"::text, i."sgst"::text, i."igst"::text, i."grandTotal"::text,
        CASE WHEN ${cancelled} THEN 'CANCELLED' ELSE i."paymentStatus"::text END,
        (SELECT string_agg(y."method"::text || ' ' || y."amount"::text, '; ' ORDER BY y."position") FROM "Payment" y WHERE y."invoiceId" = i."id")
        FROM "Invoice" i ${and([
          t.between('i."createdAt"'),
          f.status && Prisma.sql`i."paymentStatus"::text = ${f.status} AND NOT ${cancelled}`,
          f.method && Prisma.sql`EXISTS (SELECT 1 FROM "Payment" y WHERE y."invoiceId" = i."id" AND y."method"::text = ${f.method})`,
          f.search && Prisma.sql`(i."number" ILIKE ${like(f.search)} OR i."customerName" ILIKE ${like(f.search)} ${digits ? Prisma.sql`OR i."customerPhone" ILIKE ${like(digits)}` : Prisma.empty})`,
        ])} ORDER BY i."createdAt", i."id"`
    },
  },
  'sale-items': {
    allow: range,
    columns: ['Invoice ID', 'Invoice number', 'Date (IST)', 'Item ID', 'Product ID', 'SKU', 'Product', 'Quantity', 'Unit price (INR)', 'Tax %', 'Tax (INR)', 'Line total (INR)', 'Invoice cancelled'],
    query: (_f, t) => Prisma.sql`SELECT i."id", i."number", ${t.local('i."createdAt"')}, l."id", l."productId", l."sku", l."productName", l."quantity", l."unitPrice"::text, l."taxRate"::text, l."taxAmount"::text, l."lineTotal"::text, CASE WHEN ${cancelled} THEN 'Yes' ELSE 'No' END
      FROM "InvoiceItem" l JOIN "Invoice" i ON i."id" = l."invoiceId" WHERE ${t.between('i."createdAt"')} ORDER BY i."createdAt", i."id", l."position"`,
  },
  customers: {
    allow: ['search'],
    columns: ['Customer ID', 'Name', 'Mobile', 'Email', 'Address', 'Created (IST)', 'Purchases', 'Total spent (INR)'],
    query: (f, t) => {
      const digits = f.search ? phoneSearch(f.search) : ''
      return Prisma.sql`SELECT u."id", u."name", u."phone", u."email", u."address", ${t.local('u."createdAt"')}, COUNT(i."id"), COALESCE(SUM(i."grandTotal"), 0.00)::text
        FROM "Customer" u LEFT JOIN "Invoice" i ON i."customerId" = u."id" AND NOT ${cancelled}
        ${and([f.search && Prisma.sql`(u."name" ILIKE ${like(f.search)} ${digits ? Prisma.sql`OR u."phone" ILIKE ${like(digits)}` : Prisma.empty})`])} GROUP BY u."id" ORDER BY u."name", u."id"`
    },
  },
  suppliers: {
    allow: ['search'],
    columns: ['Supplier ID', 'Name', 'Phone', 'Email', 'Address', 'GSTIN', 'Outstanding (INR)', 'Archived'],
    query: f => Prisma.sql`SELECT s."id", s."name", s."phone", s."email", s."address", s."gstin", (SELECT COALESCE(SUM(p."total" - p."paid"), 0.00)::text FROM "Purchase" p WHERE p."supplierId" = s."id" AND p."voidedAt" IS NULL), CASE WHEN s."archivedAt" IS NULL THEN 'No' ELSE 'Yes' END
      FROM "Supplier" s ${and([f.search && Prisma.sql`(s."name" ILIKE ${like(f.search)} OR s."phone" ILIKE ${like(f.search)})`])} ORDER BY s."name", s."id"`,
  },
  purchases: {
    allow: [...range, 'supplierId'],
    columns: ['Purchase ID', 'Bill number', 'Bill date', 'Supplier ID', 'Supplier', 'Subtotal (INR)', 'Discount (INR)', 'Tax (INR)', 'Total (INR)', 'Paid (INR)', 'Due (INR)', 'Void reason'],
    query: f => Prisma.sql`SELECT p."id", p."reference", p."date"::text, s."id", s."name", p."subtotal"::text, p."discount"::text, p."tax"::text, p."total"::text, p."paid"::text, CASE WHEN p."voidedAt" IS NULL THEN (p."total" - p."paid")::text ELSE '0.00' END, p."voidReason"
      FROM "Purchase" p JOIN "Supplier" s ON s."id" = p."supplierId" ${and([days('p."date"', f), f.supplierId && Prisma.sql`s."id" = ${f.supplierId}`])} ORDER BY p."date", p."id"`,
  },
  'purchase-items': {
    allow: range,
    columns: ['Purchase ID', 'Bill number', 'Bill date', 'Item ID', 'Product ID', 'Product', 'Quantity', 'Unit cost (INR)', 'Discount (INR)', 'Tax (INR)', 'Line total (INR)', 'Purchase void'],
    query: f => Prisma.sql`SELECT p."id", p."reference", p."date"::text, l."id", l."productId", l."productName", l."quantity", l."unitCost"::text, l."discount"::text, l."tax"::text, l."lineTotal"::text, CASE WHEN p."voidedAt" IS NULL THEN 'No' ELSE 'Yes' END
      FROM "PurchaseItem" l JOIN "Purchase" p ON p."id" = l."purchaseId" WHERE ${days('p."date"', f)} ORDER BY p."date", p."id", l."id"`,
  },
  'supplier-payments': {
    allow: [...range, 'supplierId'],
    columns: ['Event', 'Date (IST)', 'Payment ID', 'Purchase ID', 'Bill number', 'Supplier ID', 'Supplier', 'Method', 'Amount (INR)', 'Reference or reason', 'User ID'],
    query: (f, t) => Prisma.sql`SELECT e.kind, ${t.local('e.at')}, y."id", p."id", p."reference", s."id", s."name", y."method"::text, y."amount"::text, e.note, e.actor
      FROM (SELECT 'PAYMENT' AS kind, "id" AS payment, "createdAt" AS at, "reference" AS note, "userId" AS actor FROM "SupplierPayment"
        UNION ALL SELECT 'REVERSAL', "paymentId", "createdAt", "reason", "userId" FROM "PaymentReversal") e
      JOIN "SupplierPayment" y ON y."id" = e.payment JOIN "Purchase" p ON p."id" = y."purchaseId" JOIN "Supplier" s ON s."id" = p."supplierId"
      ${and([t.between('e.at'), f.supplierId && Prisma.sql`s."id" = ${f.supplierId}`])} ORDER BY e.at, y."id"`,
  },
  refunds: {
    allow: range,
    columns: ['Event', 'Date (IST)', 'Payment ID', 'Invoice ID', 'Invoice number', 'Method', 'Amount (INR)', 'Reason or reference', 'User ID'],
    query: (_f, t) => Prisma.sql`SELECT e.kind, ${t.local('e.at')}, r."paymentId", i."id", i."number", r."method"::text, r."amount"::text, e.note, e.actor
      FROM (SELECT 'RECORDED' AS kind, r."paymentId" AS payment, c."createdAt" AS at, c."reason" AS note, c."userId" AS actor FROM "Refund" r JOIN "InvoiceCancellation" c ON c."invoiceId" = r."invoiceId"
        UNION ALL SELECT 'PAID_OUT', "paymentId", "paidAt", "reference", "userId" FROM "RefundDisbursement") e
      JOIN "Refund" r ON r."paymentId" = e.payment JOIN "Invoice" i ON i."id" = r."invoiceId" WHERE ${t.between('e.at')} ORDER BY e.at, r."paymentId"`,
  },
  'cash-entries': {
    allow: range,
    columns: ['Entry ID', 'Business date', 'Type', 'Amount (INR)', 'Note', 'User ID', 'Recorded (IST)'],
    query: (f, t) => Prisma.sql`SELECT "id", "date"::text, "kind", "amount"::text, "note", "userId", ${t.local('"createdAt"')} FROM "CashEntry" WHERE ${days('"date"', f)} ORDER BY "date", "createdAt", "id"`,
  },
}

const dailyColumns = ['Business date', 'Invoices', 'Gross (INR)', 'Discounts (INR)', 'Billed (INR)', 'Cancelled invoices', 'Cancelled (INR)', 'Net sales (INR)', 'Tax (INR)', 'Sales by method', 'Refunds recorded', 'Refunds paid out', 'Supplier payments', 'Supplier reversals', 'Cash movement (INR)', 'Opening cash (INR)', 'Expected cash (INR)', 'Counted cash (INR)', 'Difference (INR)', 'Closing note', 'Closed by']

async function dailyRows(tx: Tx, f: Filters, tz: string) {
  const active = await tx.$queryRaw<{ day: string }[]>`
    SELECT DISTINCT d::text AS day FROM (
      SELECT ((at AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date AS d FROM (
        SELECT "createdAt" AS at FROM "Invoice" UNION ALL SELECT "createdAt" FROM "InvoiceCancellation" UNION ALL SELECT "paidAt" FROM "RefundDisbursement"
        UNION ALL SELECT "createdAt" FROM "SupplierPayment" UNION ALL SELECT "createdAt" FROM "PaymentReversal") events
      UNION SELECT "date" FROM "CashEntry" UNION SELECT "date" FROM "DailyClosing") all_days
    WHERE ${days('d', f)} ORDER BY day`
  const list = (values: Record<string, string>) => Object.entries(values).map(([method, amount]) => `${method} ${amount}`).join('; ')
  const rows: unknown[][] = []
  for (const { day } of active) {
    const s = await summarise(tx, day, tz)
    const c = await tx.dailyClosing.findUnique({ where: { date: new Date(day) } })
    rows.push([day, s.invoiceCount, s.grossSales, s.discounts, s.billedTotal, s.cancelledCount, s.cancelledTotal, s.netSales, s.taxCollected,
      list(s.salesByMethod), list(s.refundsRecorded), list(s.refundsPaidOut), list(s.supplierPayments), list(s.supplierReversals), s.cashMovement,
      c?.openingCash.toFixed(2), c?.expectedCash.toFixed(2), c?.countedCash.toFixed(2), c?.variance.toFixed(2), c?.note, c?.userId])
  }
  return rows
}

/** Spreadsheet programs run cells that start like formulas, so those are prefixed; plain numbers are left alone. */
export function csvCell(value: unknown) {
  let cell = value == null ? '' : String(value)
  if (/^[\s]*[=+\-@＝＋－＠]|^[\t\r\n]/.test(cell) && !/^-?\d+(\.\d+)?$/.test(cell)) cell = "'" + cell
  return `"${cell.replaceAll('"', '""')}"`
}
const lines = (rows: unknown[][]) => rows.map(row => row.map(csvCell).join(',') + '\r\n').join('')

export const exportsRouter = Router()

exportsRouter.get('/exports/:name', requireAdmin, async (req, res) => {
  const name = String(req.params.name)
  const dataset = Object.hasOwn(datasets, name) ? datasets[name] : undefined
  if (!dataset && name !== 'daily') throw new ApiError(404, 'NOT_FOUND', 'This export does not exist.')
  const allow = dataset?.allow ?? range
  // Unsupported filters are rejected, never silently ignored.
  const filters: Filters = z.strictObject(Object.fromEntries(allow.map(key => [key, filterShape[key].optional()]))).parse(
    Object.fromEntries(Object.entries(req.query).filter(([, value]) => value !== '' && value !== 'all')))
  const { timeZone } = await getBillingSettings()

  // Built on disk first: memory stays flat and a failed export never looks like a complete file.
  const folder = await mkdtemp(join(tmpdir(), 'nutri5d-export-'))
  const path = join(folder, 'export.csv')
  try {
    const file = await open(path, 'w', 0o600)
    try {
      await file.write('\uFEFF' + lines([dataset?.columns ?? dailyColumns]))
      await db.$transaction(async tx => {
        if (!dataset) return void await file.write(lines(await dailyRows(tx, filters, timeZone)))
        const cursor = Prisma.raw(`"export_${name}"`)
        await tx.$executeRaw`DECLARE ${cursor} NO SCROLL CURSOR FOR SELECT * FROM (${dataset.query(filters, clock(timeZone, filters))}) AS source(${Prisma.raw(dataset.columns.map((_column, i) => `c${i}`).join(', '))})`
        for (;;) {
          const rows = await tx.$queryRawUnsafe<object[]>(`FETCH FORWARD 500 FROM "export_${name}"`)
          if (!rows.length) break
          await file.write(lines(rows.map(row => dataset.columns.map((_column, i) => (row as Record<string, unknown>)[`c${i}`]))))
        }
      }, { isolationLevel: 'RepeatableRead', timeout: 120_000 })
    } finally { await file.close() }
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
  res.download(path, `nutri5d-${name}.csv`, () => void rm(folder, { recursive: true, force: true }))
})
