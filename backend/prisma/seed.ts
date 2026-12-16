import { z } from 'zod'
import { db } from '../src/db.js'
import { hashPassword } from '../src/passwords.js'

const seedEnvironment = z.object({
  SEED_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  SEED_ADMIN_PASSWORD: z.string().min(12).max(128),
  SEED_STAFF_EMAIL: z.string().trim().toLowerCase().pipe(z.union([z.email(), z.literal('')])).default(''),
  SEED_STAFF_PASSWORD: z.union([z.string().min(12).max(128), z.literal('')]).default(''),
  SEED_SAMPLE_DATA: z.enum(['true', 'false']).default('false'),
})

const products = [
  { sku: 'DEMO-WHEY-01', name: 'Whey Protein · Chocolate', category: 'Protein', purchasePrice: '1500.00', sellingPrice: '1900.00', mrp: '2200.00', stock: 20, threshold: 5 },
  { sku: 'DEMO-PEA-01', name: 'Plant Protein · Vanilla', category: 'Protein', purchasePrice: '1025.50', sellingPrice: '1399.00', mrp: '1599.00', stock: 3, threshold: 5 },
  { sku: 'DEMO-CRTN-01', name: 'Creatine Monohydrate', category: 'Sports Nutrition', purchasePrice: '540.25', sellingPrice: '749.00', mrp: '899.00', stock: 14, threshold: 4 },
  { sku: 'DEMO-ELCT-01', name: 'Electrolyte Mix · Lemon', category: 'Hydration', purchasePrice: '210.10', sellingPrice: '319.00', mrp: '369.00', stock: 0, threshold: 8 },
  { sku: 'DEMO-SHAK-01', name: 'Shaker Bottle · 600 ml', category: 'Accessories', purchasePrice: '99.95', sellingPrice: '179.00', mrp: '219.00', stock: 30, threshold: 6 },
]

try {
  const env = seedEnvironment.safeParse(process.env)
  if (!env.success) {
    throw new Error('Check the seed emails and use passwords between 12 and 128 characters. SEED_SAMPLE_DATA accepts true or false.')
  }

  const config = env.data
  if (Boolean(config.SEED_STAFF_EMAIL) !== Boolean(config.SEED_STAFF_PASSWORD)) {
    throw new Error('Set both SEED_STAFF_EMAIL and SEED_STAFF_PASSWORD to provision a cashier.')
  }
  if (config.SEED_STAFF_EMAIL === config.SEED_ADMIN_EMAIL) {
    throw new Error('Use a different email for the cashier and administrator.')
  }

  const passwordHash = await hashPassword(config.SEED_ADMIN_PASSWORD)
  const staffPasswordHash = config.SEED_STAFF_PASSWORD ? await hashPassword(config.SEED_STAFF_PASSWORD) : null
  await db.$transaction(async tx => {
    const admin = await tx.user.upsert({
      where: { email: config.SEED_ADMIN_EMAIL },
      update: {},
      create: { email: config.SEED_ADMIN_EMAIL, name: 'Nutri5D Admin', role: 'ADMIN', passwordHash },
    })
    if (admin.role !== 'ADMIN') throw new Error('The configured seed email already belongs to a staff account.')
    if (staffPasswordHash) {
      const staff = await tx.user.upsert({
        where: { email: config.SEED_STAFF_EMAIL },
        update: {},
        create: { email: config.SEED_STAFF_EMAIL, name: 'Nutri5D Cashier', role: 'STAFF', passwordHash: staffPasswordHash },
      })
      if (staff.role !== 'STAFF') throw new Error('The configured cashier email already belongs to an administrator.')
    }
    await tx.businessSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } })

    if (config.SEED_SAMPLE_DATA === 'true') {
      const supplier = await tx.supplier.upsert({
        where: { id: 'demo-wholesaler' },
        update: {},
        create: { id: 'demo-wholesaler', name: 'Demo Nutrition Supply' },
      })
      for (const demo of products) {
        const { category, stock, threshold, ...pricesAndDetails } = demo
        const nameKey = category.toLowerCase()
        const group = await tx.category.upsert({
          where: { nameKey }, update: {}, create: { nameKey, name: category },
        })
        await tx.product.upsert({
          where: { sku: demo.sku }, update: {},
          create: {
            ...pricesAndDetails, categoryId: group.id, supplierId: supplier.id, gstRate: '0.00',
            initialStock: stock, currentStock: stock, minStock: threshold,
            movements: stock > 0 ? { create: {
              userId: admin.id, type: 'INITIAL', previousQuantity: 0, quantityChange: stock,
              newQuantity: stock, reason: 'Opening stock (sample data)',
            } } : undefined,
          },
        })
      }
    }
  })
  console.log('Admin and business settings are ready. Sample data is optional.')
} finally {
  await db.$disconnect()
}
