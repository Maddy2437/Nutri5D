import { z } from 'zod'

export const MAX_STOCK = 2_147_483_647
export const idSchema = z.string().trim().min(1).max(64)
const text = (limit: number) => z.string().trim().min(1).max(limit)
const optionalText = (limit: number) => text(limit).nullable().optional()
const money = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter a non-negative amount with up to two decimal places.')
const taxRate = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage with up to two decimal places.')
  .refine(value => Number(value) <= 100, 'GST cannot exceed 100%.')
const stock = z.number().int().min(0).max(MAX_STOCK)

const productMetadata = {
  name: text(120),
  sku: text(64).transform(value => value.toUpperCase()).pipe(z.string().max(64)),
  barcode: optionalText(64),
  categoryId: idSchema,
  brand: optionalText(120),
  description: optionalText(2000),
  purchasePrice: money,
  sellingPrice: money,
  mrp: money,
  gstRate: taxRate,
  minStock: stock,
  supplierId: idSchema.nullable().optional(),
  expiryDate: z.iso.date().refine(value => !value.startsWith('0000-'), 'Enter a valid year.').nullable().optional(),
}

export const productCreateSchema = z.strictObject({ ...productMetadata, initialStock: stock })
export const productUpdateSchema = z.strictObject(productMetadata)
export const categorySchema = z.strictObject({ name: text(80) })
export const stockAdjustmentSchema = z.strictObject({
  change: z.number().int().min(-MAX_STOCK).max(MAX_STOCK).refine(value => value !== 0, 'Enter a non-zero adjustment.'),
  reason: text(400),
})

const positiveIntQuery = (max: number) => z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(max))
export const pageQuery = {
  page: positiveIntQuery(1_000_000).optional().transform(value => value ?? 1),
  limit: positiveIntQuery(100).optional().transform(value => value ?? 20),
}

export const stockFilters = ['all', 'in-stock', 'low-stock', 'out-of-stock', 'archived'] as const
export const productSorts = ['name', 'newest', 'price-asc', 'price-desc', 'quantity-asc', 'quantity-desc'] as const

export const productQuery = z.strictObject({
  ...pageQuery,
  search: z.string().trim().max(120).optional(),
  categoryId: idSchema.optional(),
  status: z.enum(stockFilters).optional().transform(value => value ?? 'all'),
  sort: z.enum(productSorts).optional().transform(value => value ?? 'name'),
})

export type CreateProduct = z.output<typeof productCreateSchema>
export type UpdateProduct = z.output<typeof productUpdateSchema>
