import { Prisma } from '@prisma/client'
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from './auth.js'
import { db } from './db.js'
import { ApiError } from './errors.js'
import {
  categorySchema, idSchema, MAX_STOCK, pageQuery, productCreateSchema, productQuery,
  productUpdateSchema, stockAdjustmentSchema, type UpdateProduct,
} from './inventory-schema.js'

const relations = {
  category: { select: { id: true, name: true } },
  supplier: { select: { id: true, name: true } },
} satisfies Prisma.ProductInclude
type Product = Prisma.ProductGetPayload<{ include: typeof relations }>

function productResponse(product: Product) {
  const { purchasePrice, sellingPrice, mrp, gstRate, ...fields } = product
  let stockStatus = 'in-stock'
  if (product.archivedAt) stockStatus = 'archived'
  else if (product.currentStock === 0) stockStatus = 'out-of-stock'
  else if (product.currentStock <= product.minStock) stockStatus = 'low-stock'

  return {
    ...fields, stockStatus,
    expiryDate: fields.expiryDate?.toISOString().slice(0, 10) ?? null,
    purchasePrice: purchasePrice.toFixed(2),
    sellingPrice: sellingPrice.toFixed(2),
    mrp: mrp.toFixed(2),
    gstRate: gstRate.toFixed(2),
  }
}

function productData({ expiryDate, ...fields }: UpdateProduct) {
  return {
    ...fields,
    barcode: fields.barcode ?? null,
    brand: fields.brand ?? null,
    description: fields.description ?? null,
    supplierId: fields.supplierId ?? null,
    expiryDate: expiryDate ? new Date(`${expiryDate}T00:00:00.000Z`) : null,
  }
}

const movementDetails = {
  user: { select: { id: true, name: true } },
  invoiceItem: { select: { invoice: { select: { id: true, number: true } } } },
} as const

export const inventory = Router()

inventory.get('/products', async (req, res) => {
  const { search, categoryId, status, sort, page, limit } = productQuery.parse(req.query)
  const where: Prisma.ProductWhereInput = {
    categoryId,
    archivedAt: status === 'archived' ? { not: null } : null,
  }
  if (search) {
    const literal = search.replace(/[\\%_]/g, '\\$&')
    where.OR = [
      { name: { contains: literal, mode: 'insensitive' } },
      { sku: { contains: literal, mode: 'insensitive' } },
    ]
  }
  if (status === 'out-of-stock') where.currentStock = 0
  if (status === 'low-stock') where.currentStock = { gt: 0, lte: db.product.fields.minStock }
  if (status === 'in-stock') where.currentStock = { gt: db.product.fields.minStock }

  const orderBy = {
    name: { name: 'asc' },
    newest: { createdAt: 'desc' },
    'price-asc': { sellingPrice: 'asc' },
    'price-desc': { sellingPrice: 'desc' },
    'quantity-asc': { currentStock: 'asc' },
    'quantity-desc': { currentStock: 'desc' },
  } satisfies Record<typeof sort, Prisma.ProductOrderByWithRelationInput>
  const [products, total] = await db.$transaction([
    db.product.findMany({
      where, orderBy: [orderBy[sort], { id: 'asc' }], include: relations, skip: (page - 1) * limit, take: limit,
    }),
    db.product.count({ where }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  res.json({ items: products.map(productResponse), total, page, limit })
})

inventory.post('/products', requireAdmin, async (req, res) => {
  const { initialStock, ...fields } = productCreateSchema.parse(req.body)
  const product = await db.product.create({
    data: {
      ...productData(fields), initialStock, currentStock: initialStock,
      movements: initialStock > 0 ? { create: {
        type: 'INITIAL', previousQuantity: 0, quantityChange: initialStock, newQuantity: initialStock,
        reason: 'Opening stock', userId: res.locals.user.id,
      } } : undefined,
    },
    include: relations,
  })
  res.location(`/api/products/${product.id}`).status(201).json(productResponse(product))
})

inventory.get('/products/:id', async (req, res) => {
  const product = await db.product.findUniqueOrThrow({ where: { id: idSchema.parse(req.params.id) }, include: relations })
  res.json(productResponse(product))
})

inventory.put('/products/:id', requireAdmin, async (req, res) => {
  const product = await db.product.update({
    where: { id: idSchema.parse(req.params.id), archivedAt: null },
    data: productData(productUpdateSchema.parse(req.body)),
    include: relations,
  })
  res.json(productResponse(product))
})

inventory.post('/products/:id/archive', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const product = await db.$transaction(async tx => {
    await tx.product.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } })
    return tx.product.findUniqueOrThrow({ where: { id }, include: relations })
  })
  res.json(productResponse(product))
})

inventory.post('/products/:id/adjustments', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  const { change, reason } = stockAdjustmentSchema.parse(req.body)
  const userId: string = res.locals.user.id
  const result = await db.$transaction(async tx => {
    // Serialize all stock writers for this product before reading its balance.
    const [current] = await tx.$queryRaw<{ currentStock: number; archivedAt: Date | null }[]>`
      SELECT "currentStock", "archivedAt" FROM "Product" WHERE "id" = ${id} FOR UPDATE
    `
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'The requested product was not found.')
    if (current.archivedAt) throw new ApiError(409, 'ARCHIVED_PRODUCT', 'An archived product cannot be adjusted.')

    const newQuantity = current.currentStock + change
    if (newQuantity < 0 || newQuantity > MAX_STOCK) {
      throw new ApiError(409, 'INVALID_STOCK_BALANCE', 'The adjustment would take stock outside the supported range.')
    }

    const product = await tx.product.update({
      where: { id }, data: { currentStock: newQuantity }, include: relations,
    })
    const movement = await tx.inventoryMovement.create({
      data: {
        productId: id, userId, type: 'ADJUSTMENT', previousQuantity: current.currentStock,
        quantityChange: change, newQuantity, reason,
      },
      include: movementDetails,
    })
    return { product: productResponse(product), movement }
  })
  res.status(201).json(result)
})

inventory.get('/products/:id/movements', async (req, res) => {
  const productId = idSchema.parse(req.params.id)
  const { page, limit } = z.strictObject(pageQuery).parse(req.query)
  const [, items, total] = await db.$transaction([
    db.product.findUniqueOrThrow({ where: { id: productId }, select: { id: true } }),
    db.inventoryMovement.findMany({
      where: { productId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit, take: limit, include: movementDetails,
    }),
    db.inventoryMovement.count({ where: { productId } }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  res.json({ items, total, page, limit })
})

const categoryFields = { id: true, name: true, _count: { select: { products: true } } } as const

inventory.get('/categories', async (_req, res) => {
  res.json(await db.category.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }], select: categoryFields }))
})

inventory.post('/categories', requireAdmin, async (req, res) => {
  const { name } = categorySchema.parse(req.body)
  const category = await db.category.create({ data: { name, nameKey: name.toLowerCase() }, select: categoryFields })
  res.status(201).json(category)
})

inventory.put('/categories/:id', requireAdmin, async (req, res) => {
  const { name } = categorySchema.parse(req.body)
  const category = await db.category.update({
    where: { id: idSchema.parse(req.params.id) }, data: { name, nameKey: name.toLowerCase() }, select: categoryFields,
  })
  res.json(category)
})

inventory.delete('/categories/:id', requireAdmin, async (req, res) => {
  const id = idSchema.parse(req.params.id)
  await db.$transaction(async tx => {
    // Prevent a new product from referencing the category during the emptiness check.
    const [category] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Category" WHERE "id" = ${id} FOR UPDATE
    `
    if (!category) throw new ApiError(404, 'NOT_FOUND', 'The requested category was not found.')
    const removed = await tx.category.deleteMany({ where: { id, products: { none: {} } } })
    if (!removed.count) throw new ApiError(409, 'CATEGORY_IN_USE', 'Products still use this category.')
  })
  res.status(204).end()
})

inventory.get('/suppliers', async (_req, res) => {
  res.json(await db.supplier.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true } }))
})

type SummaryRow = {
  totalProducts: bigint
  totalUnits: bigint
  lowStockProducts: bigint
  outOfStockProducts: bigint
  inventoryValue: Prisma.Decimal
}

inventory.get('/inventory/summary', async (_req, res) => {
  const [summaryRows, recent] = await db.$transaction([
    db.$queryRaw<SummaryRow[]>`
      SELECT COUNT(*) AS "totalProducts",
        COALESCE(SUM("currentStock"), 0) AS "totalUnits",
        COUNT(*) FILTER (WHERE "currentStock" > 0 AND "currentStock" <= "minStock") AS "lowStockProducts",
        COUNT(*) FILTER (WHERE "currentStock" = 0) AS "outOfStockProducts",
        COALESCE(SUM("purchasePrice" * "currentStock"), 0) AS "inventoryValue"
      FROM "Product" WHERE "archivedAt" IS NULL
    `,
    db.product.findMany({
      where: { archivedAt: null }, include: relations, take: 5, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const [summary] = summaryRows
  res.json({
    totalProducts: Number(summary.totalProducts),
    totalUnits: summary.totalUnits.toString(),
    lowStockProducts: Number(summary.lowStockProducts),
    outOfStockProducts: Number(summary.outOfStockProducts),
    inventoryValue: summary.inventoryValue.toFixed(2),
    recentProducts: recent.map(productResponse),
  })
})
