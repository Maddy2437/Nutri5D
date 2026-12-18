import { expect, test } from '@playwright/test'

test('admin downloads CSV files from the reports page', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await page.goto('/reports')
  const panel = page.getByRole('region', { name: 'CSV exports' })
  for (const [label, header] of [['Products', 'Product ID'], ['Invoices', 'Invoice ID'], ['Daily summaries', 'Business date']] as const) {
    const download = page.waitForEvent('download')
    await panel.getByRole('link', { name: label, exact: true }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^nutri5d-.*\.csv$/)
    const stream = await file.createReadStream()
    let body = ''
    for await (const chunk of stream) body += chunk
    expect(body.startsWith('\uFEFF"' + header)).toBe(true)
  }
})
