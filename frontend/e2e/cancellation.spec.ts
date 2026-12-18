import { expect, test } from '@playwright/test'

test('admin cancels an invoice from its page', async ({ page }) => {
  const tag = Date.now().toString()
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api${path}`, { data, headers: { 'X-Nutri5D-Request': '1' } })
    expect(response.ok(), await response.text()).toBeTruthy()
    return response.json()
  }
  const category = await post('/categories', { name: `Cancel ${tag}` })
  const product = await post('/products', { name: `C ${tag}`, sku: `C-${tag}`, categoryId: category.id, purchasePrice: '1', sellingPrice: '100', mrp: '100', gstRate: '0', minStock: 0, initialStock: 3 })
  const settings = await (await page.request.get('/api/billing/settings')).json()
  const sale = await post('/billing/checkout', {
    requestKey: crypto.randomUUID(), customer: { kind: 'new', name: 'Cancel E2E', phone: `9${tag.slice(-9)}` },
    taxTreatment: settings.taxTreatment, expectedTotal: '100.00', items: [{ productId: product.id, quantity: 1 }], payments: [{ method: 'CASH', amount: '100.00' }],
  })
  await page.goto(`/sales/${sale.id}`)
  await page.getByLabel('Cancellation reason').fill('billed twice')
  await page.getByLabel('The goods have been returned').check()
  await page.getByRole('button', { name: 'Cancel invoice' }).click()
  await expect(page.getByRole('region', { name: 'Cancellation' })).toContainText('billed twice')
  await expect(page.getByRole('button', { name: 'Cancel invoice' })).toBeHidden()
  await expect(page.getByText('owed to customer')).toBeVisible()
  await page.getByLabel(/I have given back/).check()
  await page.getByRole('button', { name: /payout/ }).click()
  await expect(page.getByRole('region', { name: 'Cancellation' })).toContainText('paid out')
  expect((await (await page.request.get(`/api/products/${product.id}`)).json()).currentStock).toBe(3)
})
