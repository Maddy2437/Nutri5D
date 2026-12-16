import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function signIn(page: Page) {
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

test('admin creates a category and product, adjusts stock, edits and archives the product', async ({ page }) => {
  const suffix = randomUUID().slice(0, 8)
  const category = `Test Supplements ${suffix}`
  const sku = `POWDER-${suffix.toUpperCase()}`
  await signIn(page)
  await page.getByRole('link', { name: 'Open inventory' }).click()
  await page.getByRole('link', { name: 'Categories' }).click()
  await page.getByRole('button', { name: 'Add category' }).click()
  await page.getByLabel('Category name').fill(category)
  await page.getByRole('button', { name: 'Save category' }).click()
  await expect(page.getByText('Category added.')).toBeVisible()

  await page.getByRole('main').getByRole('link', { name: 'Inventory' }).click()
  await page.getByRole('button', { name: 'Add product' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Product name').fill('Test Whey Protein')
  await dialog.getByLabel('SKU').fill(sku)
  await dialog.getByLabel('Category').selectOption({ label: category })
  await dialog.getByLabel('Purchase price').fill('15.10')
  await dialog.getByLabel('Selling price').fill('19.20')
  await dialog.getByLabel('MRP').fill('22.30')
  await dialog.getByLabel('Initial stock').fill('12')
  await dialog.getByLabel('Minimum stock threshold').fill('4')
  await dialog.getByRole('button', { name: 'Add product' }).click()
  await expect(page.getByText('Product added.')).toBeVisible()

  await page.getByRole('searchbox', { name: 'Search products' }).fill(sku)
  const row = page.getByRole('row').filter({ hasText: sku })
  await expect(row).toContainText('₹15.10')
  await expect(row).toContainText('₹19.20')
  await expect(row).toContainText('₹22.30')
  await row.getByRole('link', { name: 'View Test Whey Protein' }).click()
  await dialog.getByRole('button', { name: 'Adjust stock' }).click()
  await dialog.getByLabel('Quantity change').fill('-8')
  await dialog.getByLabel('Reason').fill('Recount correction')
  await dialog.getByRole('button', { name: 'Record adjustment' }).click()
  await expect(dialog.getByText('Low stock', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Recount correction')).toBeVisible()

  await dialog.getByRole('button', { name: 'Edit product' }).click()
  await dialog.getByLabel('Product name').fill('Updated Test Whey')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByRole('heading', { name: 'Updated Test Whey' })).toBeVisible()

  await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
  await dialog.getByRole('button', { name: 'Archive product' }).click()
  await expect(dialog.getByText('Archived', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()

  await page.getByLabel('Filter by stock status').selectOption('archived')
  await expect(row).toContainText('Updated Test Whey')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})

test('mobile can open navigation and reach the real inventory', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)

  const id = randomUUID().slice(0, 8)
  const headers = { 'X-Nutri5D-Request': '1' }
  const category = await page.request.post('/api/categories', { headers, data: { name: `Mobile inventory ${id}` } })
  expect(category.status()).toBe(201)
  const { id: categoryId } = await category.json()
  const sku = `MOBILE-${id}`.toUpperCase()
  const product = await page.request.post('/api/products', { headers, data: {
    name: 'Mobile stock fixture', sku, categoryId, purchasePrice: '5.00', sellingPrice: '8.00',
    mrp: '10.00', gstRate: '0', initialStock: 1, minStock: 1,
  } })
  expect(product.status()).toBe(201)

  await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Inventory' }).click()
  await expect(page.getByRole('heading', { name: 'Inventory' })).toBeVisible()
  await page.getByRole('searchbox').fill(sku)
  await expect(page.getByRole('row').filter({ hasText: sku })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
