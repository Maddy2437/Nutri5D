import { expect, test, type Page } from '@playwright/test'

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

test('admin creates and disables staff, and staff changes their password', async ({ page, browser }) => {
  const email = `clerk-${Date.now()}@example.com`
  await page.goto('/')
  await signIn(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!)
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await page.goto('/settings')
  const add = page.getByRole('form', { name: 'Add account' })
  await add.getByLabel('Name').fill('Clerk')
  await add.getByLabel('Email').fill(email)
  await add.getByLabel('Initial password').fill('first-password-1')
  await add.getByRole('button').click()
  await expect(page.getByText('Account created.')).toBeVisible()

  const staff = await (await browser.newContext()).newPage()
  await staff.goto('/')
  await signIn(staff, email, 'first-password-1')
  await expect(staff.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await staff.goto('/settings')
  await expect(staff.getByRole('heading', { name: 'Staff accounts' })).toBeHidden()
  await staff.getByLabel('Current password').fill('first-password-1')
  await staff.getByLabel('New password').fill('second-password-2')
  await staff.getByRole('button', { name: 'Change password and sign out' }).click()
  await signIn(staff, email, 'second-password-2')
  await expect(staff.getByRole('button', { name: 'Sign out' }).first()).toBeVisible()

  await page.getByRole('button', { name: `Edit ${email}` }).click()
  const edit = page.getByRole('form', { name: 'Edit account' })
  await edit.getByLabel('Access').selectOption('false')
  await edit.getByRole('button').click()
  await expect(page.getByText('Account saved.')).toBeVisible()
  await staff.reload()
  await expect(staff.getByRole('button', { name: 'Sign in' })).toBeVisible()
})
