import { defineConfig, devices } from '@playwright/test'

const database = process.env.E2E_DATABASE_URL
if (!database || !/_e2e$/.test(decodeURIComponent(new URL(database).pathname))) {
  throw new Error('Set E2E_DATABASE_URL to a dedicated PostgreSQL database ending in _e2e.')
}
if (!process.env.E2E_ADMIN_EMAIL || !process.env.E2E_ADMIN_PASSWORD) {
  throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to the seeded E2E administrator credentials.')
}

export default defineConfig({
  testDir: './frontend/e2e',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run start',
    env: { DATABASE_URL: database, PORT: '4173', NODE_ENV: 'test' },
    url: 'http://127.0.0.1:4173/api/health',
    timeout: 30_000,
  },
})
