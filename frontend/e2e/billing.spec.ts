import { randomInt, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const headers = { 'X-Nutri5D-Request': '1' }

async function signIn(page: Page) {
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

async function createProducts(page: Page) {
  const suffix = randomUUID().slice(0, 8)
  const categoryName = `POS E2E ${suffix}`
  const category = await page.request.post('/api/categories', { headers, data: { name: categoryName } })
  expect(category.status()).toBe(201)
  const { id: categoryId } = await category.json()
  const products = []
  for (const [label, sellingPrice] of [['Whey', '100.00'], ['Shaker', '50.00'], ['Empty', '20.00']]) {
    const name = `POS ${label} ${suffix}`
    const sku = `POS-${label}-${suffix}`.toUpperCase()
    const result = await page.request.post('/api/products', { headers, data: {
      name, sku, categoryId, purchasePrice: '12.50', sellingPrice, mrp: '150.00', gstRate: '0',
      initialStock: label === 'Empty' ? 0 : 10, minStock: 2,
    } })
    expect(result.status()).toBe(201)
    products.push({ name, sku, id: (await result.json()).id as string })
  }
  return { categoryName, products }
}

async function enterCustomer(page: Page) {
  const phone = `9${randomInt(100_000_000, 1_000_000_000)}`
  await page.getByLabel('Mobile number').fill(phone)
  await page.getByRole('button', { name: 'Find customer' }).click()
  await expect(page.getByText('No saved customer. Enter their details below.')).toBeVisible()
  await page.getByLabel('Customer name').fill('POS Browser Customer')
  await page.getByLabel('Customer email (optional)').fill('browser@example.test')
  return phone
}

test('cashier searches, adds items, adjusts quantities, discounts, records a split payment and verifies stock', async ({ page }) => {
  await signIn(page)
  const { categoryName, products: [whey, shaker, empty] } = await createProducts(page)
  await page.getByRole('link', { name: 'New Billing', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New Billing' })).toBeVisible()
  const phone = await enterCustomer(page)

  await page.getByLabel('Billing product category').selectOption({ label: categoryName })
  const search = page.getByRole('searchbox', { name: 'Search billing products' })
  await search.fill(empty.name)
  await expect(page.getByRole('button', { name: `Add ${empty.name}`, exact: true })).toBeDisabled()
  await search.fill(whey.sku.slice(3))
  const addWhey = page.getByRole('button', { name: `Add ${whey.name}`, exact: true })
  await addWhey.click()
  await addWhey.click()
  await search.fill(shaker.name)
  await page.getByRole('button', { name: `Add ${shaker.name}`, exact: true }).click()
  await page.getByRole('spinbutton', { name: `Quantity for ${shaker.name}` }).fill('2')
  await page.getByRole('button', { name: `Decrease ${shaker.name}` }).click()
  await expect(page.getByRole('spinbutton', { name: `Quantity for ${shaker.name}` })).toHaveValue('1')

  const wheyLine = page.locator('.pos-cart-line').filter({ hasText: whey.sku })
  await wheyLine.getByText('Line pricing', { exact: true }).click()
  await wheyLine.getByRole('combobox', { name: `Item discount for ${whey.name}`, exact: true }).selectOption('FIXED')
  await wheyLine.getByLabel(`Item discount for ${whey.name} value (₹)`).fill('5.00')
  await page.getByRole('combobox', { name: 'Cart discount', exact: true }).selectOption('PERCENT')
  await page.getByLabel('Cart discount value (%)').fill('10')

  await page.getByLabel('Payment amount 1 (₹)', { exact: true }).fill('100.00')
  await page.getByRole('button', { name: 'Split payment' }).click()
  await page.getByRole('combobox', { name: 'Payment method 2', exact: true }).selectOption('UPI')
  await expect(page.getByLabel('Payment amount 2 (₹)', { exact: true })).toHaveValue('120.50')
  await page.getByLabel('Reference 2 (optional)').fill('UPI-BROWSER-TEST')
  await page.getByRole('button', { name: 'Complete sale · ₹220.50' }).click()

  const invoice = page.getByRole('article', { name: /Invoice N5D-/ })
  await expect(invoice.getByRole('heading', { name: /^N5D-/ })).toBeVisible()
  await expect(invoice).toContainText(`+91${phone}`)
  await expect(invoice).toContainText('₹220.50')
  await expect(invoice).toContainText('UPI-BROWSER-TEST')
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(invoice).toBeVisible()
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeHidden()
  await page.emulateMedia({ media: 'screen' })

  await page.getByRole('link', { name: 'Sales History', exact: true }).last().click()
  await expect(page.getByRole('row').filter({ hasText: `+91${phone}` })).toContainText('Cash, UPI')
  await page.getByRole('link', { name: 'Inventory', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Search products' }).fill(whey.sku)
  const inventoryRow = page.getByRole('row').filter({ hasText: whey.sku })
  await expect(inventoryRow.getByRole('cell', { name: '8', exact: true })).toBeVisible()
  await inventoryRow.getByRole('link', { name: `View ${whey.name}` }).click()
  await expect(page.getByRole('dialog').getByRole('link', { name: /^N5D-/ })).toBeVisible()
})

test('checkout retry after a lost response and page reload reopens the original invoice', async ({ page }) => {
  await signIn(page)
  const { products: [whey] } = await createProducts(page)
  await page.getByRole('link', { name: 'New Billing', exact: true }).click()
  await enterCustomer(page)
  await page.getByRole('searchbox', { name: 'Search billing products' }).fill(whey.sku)
  await page.getByRole('button', { name: `Add ${whey.name}`, exact: true }).click()

  await page.route('**/api/billing/checkout', async route => {
    const committed = await route.fetch()
    expect(committed.status()).toBe(201)
    await route.fulfill({ status: 502, json: { error: { message: 'Response interrupted in test' } } })
  }, { times: 1 })
  await page.getByRole('button', { name: 'Complete sale · ₹100.00' }).click()
  await expect(page.getByText('The result is uncertain.', { exact: false })).toBeVisible()
  await page.reload()
  const replay = page.waitForResponse(response => response.url().endsWith('/api/billing/checkout'))
  await page.getByRole('button', { name: 'Retry checkout' }).click()
  expect((await replay).status()).toBe(200)
  await expect(page.getByRole('article', { name: /Invoice N5D-/ })).toBeVisible()

  const product = await page.request.get(`/api/products/${whey.id}`)
  expect((await product.json()).currentStock).toBe(9)
  const movements = await page.request.get(`/api/products/${whey.id}/movements`)
  expect((await movements.json()).items.filter((movement: { type: string }) => movement.type === 'SALE')).toHaveLength(1)
})

test('mobile POS keeps the catalog and cart inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'New Billing' }).click()
  await expect(page.getByRole('heading', { name: 'Product catalog' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Cart', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('administrator can configure GST and guest billing for the POS', async ({ page }) => {
  await signIn(page)
  const settings = await page.request.get('/api/billing/settings')
  const { currency: _currency, timeZone: _timeZone, ...original } = await settings.json()
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  try {
    await page.getByRole('combobox', { name: 'Default GST treatment' }).selectOption('IGST')
    await page.getByRole('combobox', { name: 'Catalog prices' }).selectOption('INCLUSIVE')
    await page.getByRole('checkbox', { name: 'Allow guest billing' }).check()
    await page.getByRole('button', { name: 'Save billing settings' }).click()
    await expect(page.getByText('Billing settings saved.')).toBeVisible()
    await page.getByRole('link', { name: 'New Billing', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: 'Guest bill' })).toBeVisible()
    const persisted = await page.request.get('/api/billing/settings')
    expect(await persisted.json()).toMatchObject({ taxTreatment: 'IGST', pricingMode: 'INCLUSIVE', allowGuest: true })
  } finally {
    const restored = await page.request.put('/api/billing/settings', { headers, data: original })
    expect(restored.status()).toBe(200)
  }
})
