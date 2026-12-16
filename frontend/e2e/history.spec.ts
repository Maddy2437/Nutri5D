import { randomInt, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('customer search, profile editing, historical invoice filters, and PDF download', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()

  const headers = { 'X-Nutri5D-Request': '1' }
  const suffix = randomUUID().slice(0, 8)
  const phone = `9${randomInt(100000000, 1000000000)}`
  const category = await page.request.post('/api/categories', { headers, data: { name: `History ${suffix}` } })
  const { id: categoryId } = await category.json()
  const product = await page.request.post('/api/products', { headers, data: {
    name: 'History fixture', sku: `HISTORY-${suffix}`, categoryId, purchasePrice: '20.00', sellingPrice: '45.00',
    mrp: '50.00', gstRate: '0', initialStock: 10, minStock: 2,
  } })
  const { id: productId } = await product.json()
  const name = `History Customer ${suffix}`
  const checkout = await page.request.post('/api/billing/checkout', { headers, data: {
    requestKey: randomUUID(), customer: { kind: 'new', name, phone }, taxTreatment: 'NONE', expectedTotal: '90.00',
    items: [{ productId, quantity: 2 }], payments: [{ method: 'CARD', amount: '90.00' }],
  } })
  expect(checkout.status()).toBe(201)
  const { number } = await checkout.json()

  await page.getByRole('link', { name: 'Customers', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Customer search' }).fill(phone.slice(-6))
  await page.getByRole('button', { name: 'Search customers' }).click()
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(page.locator('.metric-card').filter({ hasText: 'Lifetime spending' })).toContainText('₹90.00')
  await expect(page.getByRole('link', { name: 'Call customer' })).toHaveAttribute('href', `tel:+91${phone}`)
  await page.getByRole('button', { name: 'Edit profile' }).click()
  await page.getByLabel('Full name').fill(`Updated ${suffix}`)
  await page.getByRole('button', { name: 'Review changes' }).click()
  await page.getByRole('button', { name: 'Save customer' }).click()
  await expect(page.getByRole('heading', { name: `Updated ${suffix}` })).toBeVisible()

  await page.getByRole('link', { name: number, exact: true }).click()
  await expect(page.getByRole('article', { name: `Invoice ${number}` })).toContainText(name)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download PDF' }).click()
  expect((await download).suggestedFilename()).toBe(`${number}.pdf`)

  await page.getByRole('link', { name: 'Invoices', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Invoice search' }).fill(number)
  await page.getByRole('combobox', { name: 'Payment method' }).selectOption('CARD')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByRole('link', { name: number, exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Payment method' }).selectOption('CASH')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByText('No matching invoices')).toBeVisible()
})

test('customer directory handles a temporary loading failure and retries', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()

  let finishRequest!: () => void
  const release = new Promise<void>(resolve => { finishRequest = resolve })
  await page.route('**/api/customers?*', async route => {
    await release
    await route.fulfill({ status: 503, json: { error: { message: 'Temporary directory error' } } })
  }, { times: 1 })
  await page.getByRole('link', { name: 'Customers', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Loading…')
  finishRequest()
  await expect(page.getByRole('alert')).toHaveText('Temporary directory error')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveCount(0)
})
