# Nutri5D

Nutri5D is a private billing, inventory and shop-management web application for one shop, used by an owner (administrator) and authorised staff. It is **not** an accounting package, a GST filing tool or a Tally replacement.

> **Status.** Feature-complete for the scope below. The test results and the items that have **not** been verified (the native Prisma engine, a live deployment and a restore on your own hosting) are listed under [Verification status](#verification-status). Read that section before trusting the system with real money.

## Features

| Area | What it does |
| --- | --- |
| Accounts | Sign-in only (no public registration). Administrators create, edit, disable and reactivate staff, reset passwords and change their own. Disabling or changing a password signs the person out everywhere. |
| Inventory | Products, categories, stock adjustments with reasons, full stock-movement history, low-stock and valuation summary, archiving, one optional expiry date per product. |
| Billing (POS) | Customer lookup by mobile, guest bills (optional), discounts, GST (inclusive/exclusive, CGST+SGST or IGST), split payments, replay-safe checkout, invoice numbers, A4 PDF. |
| Sales protection | A bill can never exceed MRP including GST. Expired products cannot be sold (sellable through the expiry date, India time). |
| Customers | Directory, profiles, purchase history, invoice search with date, payment-method and status filters. |
| Invoice cancellation | Administrator-only, whole invoice, mandatory reason. Stock is restored and refunds are recorded per original payment. The invoice is never deleted. A refund counts as paid out only when an administrator records the payout. |
| Suppliers and purchases | Supplier create/edit/archive, multi-product purchases with bill number, discounts and tax, stock increase and cost snapshot, supplier payments (partial/full), outstanding dues, administrator-only payment reversal and purchase voiding with reasons. |
| Daily closing | Daily sales, payment-method, refund and supplier-payment summary; cash reconciliation with opening cash, expenses/adjustments (mandatory notes), counted cash and variance. A day can be closed once and the record is kept. |
| CSV exports | 12 administrator-only exports, full datasets with date and list filters, formula-injection protection. |
| Backup and restore | `pg_dump`/`pg_restore` scripts with checksum, restore only into an empty database, and a restore comparison. |

## Technology and architecture

React, TypeScript, Vite and Tailwind CSS (`frontend/`); Express 5, TypeScript, Prisma 6.19.3, Zod and PDFKit (`backend/`); PostgreSQL; Vitest, Supertest and Playwright for tests. npm workspaces manage both packages.

One Node process serves the API (`/api`) and the built frontend from the **same origin**. Sessions are opaque tokens whose hashes are stored in PostgreSQL, sent in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` when `NODE_ENV=production`). Do not split the frontend and API across different domains: the cookie settings and the `X-Nutri5D-Request` header rule assume one origin.

Money is held as exact decimals in PostgreSQL and computed in integer paise. Every financial or stock change runs in a database transaction; operations that can be retried carry a request key so they cannot be applied twice. All business dates use **Asia/Kolkata**.

## Prerequisites

Node.js 22.13+ (22.x) or 24+, npm, and PostgreSQL (verified here on 16; the earlier author used 18). The `20261216020000_history_search` migration needs the `pg_trgm` extension to be available to the migration role. Backups need the PostgreSQL client tools (`pg_dump`, `pg_restore`, `psql`) of the **same major version as the server or newer**.

## Install and run locally

```sh
npm ci
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
# edit .env: DATABASE_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (12-128 characters)
npm run db:generate           # generate the Prisma client
npm run db:deploy             # apply all migrations (use db:migrate only when changing the schema)
npm run db:seed               # create the first administrator and default settings
npm run dev                   # http://localhost:5173 (API on 3001)
```

A local PostgreSQL can be started with Docker: `docker run --name nutri5d-postgres -e POSTGRES_USER=nutri5d -e POSTGRES_PASSWORD=local_dev_password -e POSTGRES_DB=nutri5d -p 127.0.0.1:5432:5432 -v nutri5d-pgdata:/var/lib/postgresql postgres:16`.

Production-style run: `npm run build` then `NODE_ENV=production npm start` (port 3001, or `PORT`).

Rerunning the seed keeps existing passwords, settings and balances. It never resets a password: use `npm run reset-password -w backend` (below) for that.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string with `?schema=public` (add `&sslmode=require` if your host needs it). URL-encode special characters in passwords. |
| `NODE_ENV` | in production | `production` turns on `Secure` cookies and HSTS. |
| `PORT` | no | Default 3001. Most hosts set it for you. |
| `TRUST_PROXY_HOPS` | behind a proxy | Integer 0-3: the number of reverse proxies in front of the app. `0` ignores forwarded headers. See [Security](#security-considerations). |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | when seeding | First administrator. |
| `SEED_STAFF_EMAIL`, `SEED_STAFF_PASSWORD` | optional | A first staff account (set both). |
| `SEED_SAMPLE_DATA` | optional | `true` adds demo products; leave `false` for a real shop. |
| `BACKUP_DIR` | optional | Where backups are written (default `./backups`). |
| `RESTORE_DATABASE_URL` | restore only | A **new, empty** database to restore into. |
| `TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` | tests only | Disposable databases and a test administrator. |

Never commit `.env`, passwords or backups. `.gitignore` already excludes `.env`, `backups/` and `*.dump`.

## Database, migrations and seeding

Migrations live in `backend/prisma/migrations` and only ever **add** to the schema. The Day 4-5 migrations are `20261217000000_purchases`, `..._payment_reversal`, `..._invoice_cancellation`, `..._accounts_refund_payouts` and `..._daily_closing`. Some integrity rules (check constraints and a partial unique index on supplier bill numbers) exist only in the migration SQL, so always deploy with `npm run db:deploy`, never `prisma db push`. **Take a backup before every `db:deploy`.**

Locked-out administrator (needs server access): `RESET_EMAIL=owner@example.com RESET_PASSWORD='a-new-12+char-password' npm run reset-password -w backend`. It also reactivates the account and signs it out everywhere.

## Backup and restore

```sh
npm run db:backup                                   # writes backups/nutri5d-<time>.dump and a .sha256 file
RESTORE_DATABASE_URL=postgresql://user:pw@host/new_empty_db npm run db:restore backups/nutri5d-<time>.dump
```

`backup` records a custom-format dump (owner-only permissions), confirms it can be read, and writes a checksum. `restore` refuses a damaged file and refuses any database that already has tables, so live data can never be overwritten; it then prints the restored row counts and compares every table with `DATABASE_URL`. A backup is not trustworthy until it has been restored: do a restore test after setting up and at least every quarter. Store copies outside the hosting provider, encrypted. Full procedure: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Tests

Create disposable databases whose names end in `_tests` and `_e2e` and export `TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`.

```sh
npm run db:generate
DATABASE_URL="$TEST_DATABASE_URL" npm run db:deploy
npm test                       # backend (runs one file at a time) + frontend unit tests
DATABASE_URL="$E2E_DATABASE_URL" npm run db:deploy
DATABASE_URL="$E2E_DATABASE_URL" SEED_ADMIN_EMAIL="$E2E_ADMIN_EMAIL" SEED_ADMIN_PASSWORD="$E2E_ADMIN_PASSWORD" npm run db:seed
npm run build && npx playwright install chromium && npm run test:e2e
```

The tests refuse to run against a database that is not named like a test database, and they delete the data in it.

## Security considerations

- No public registration; roles are enforced by the API on every route (hiding buttons is only cosmetic). Staff cannot read supplier, purchase, cash, export or account data.
- Passwords are hashed with scrypt; sessions are server-side and revocable; disabling an account or changing a password ends all its sessions. Passwords must be 12-128 characters.
- State-changing requests need the `X-Nutri5D-Request` header (CSRF defence with `SameSite=Strict`). Helmet sets security headers; HSTS is on in production.
- Login throttling: 10 failed attempts per account **per network address**, plus 100 per address. Set `TRUST_PROXY_HOPS` to the real number of proxies. Too low, and everyone behind the proxy shares one address; too high, and a client can forge its address. **Limitation:** an attacker using many different addresses is not limited per account, so the 12-character minimum matters; consider hosting-level protection.
- Errors log only the error type, never passwords, tokens or customer data.
- Backups and CSV exports contain customer and business data: keep them private and encrypted. A restored backup also restores login sessions; reset passwords if a backup was exposed.

## Verification status

Results of the final run (sandbox with PostgreSQL 16 tools):

| Check | Result |
| --- | --- |
| Backend tests | 68 of 68 passed |
| Frontend unit tests | 3 of 3 passed |
| Browser (Playwright) tests | 13 of 13 passed, including CSV downloads |
| Production build | passed (backend and frontend) |
| Production-mode start, health, headers, cookies | checked by hand with curl |
| Upgrade of an original-schema database with data | all 12 original tables identical in rows and contents after the five new migrations |
| Backup and restore into a separate database | all 21 tables matched; reuse of a non-empty target and a damaged file were refused |

**Not verified, and why it matters:**

1. **The native Prisma engine was not available** in the sandbox (its download host was blocked). The backend and browser tests ran through Prisma's WebAssembly client with a PostgreSQL driver, and migrations were applied with `psql`. `npm run db:generate`, `npm run db:deploy` and a schema drift check have **not** been run here. Run the commands in [Tests](#tests) on your machine and fix anything that appears before go-live.
2. **No live deployment, domain or HTTPS** was tested, and the right `TRUST_PROXY_HOPS` value for your host is unconfirmed.
3. **No restore from your own hosting provider's backup**, and no independent backup storage, has been tested.
4. Windows/macOS use of the backup script, and the owner's real workflow (a trial period with real bills), have not been tested.

The earlier duplicate-SKU test failure was a test-environment artifact: the substitute engine reports the violated field in a different place, so the error mapper fell back to a wrong default. The mapper now reads both shapes and has a direct test.

## Known limitations

- No partial returns, customer credit or outstanding customer balances; cancellation is whole-invoice and cannot be undone. A wrong refund payout or closing record cannot be edited.
- GST: only the configured billing scenarios (inclusive/exclusive, CGST+SGST or IGST chosen by the cashier) are supported. There is no HSN code, place-of-supply, buyer GSTIN, e-invoicing or GST filing; invoice numbers restart each calendar year, not each financial year; an odd paisa goes to CGST. Have an accountant confirm the invoice format for your shop.
- Cash reconciliation counts refunds only when paid out, and a supplier-payment reversal counts on the day it is recorded. Dates can be closed out of order.
- Single shop, single time zone, online only; no batch/lot tracking, one expiry date per product; the Payments menu item is an information page.
- Excel can drop leading zeros from barcodes and SKUs in CSV files.
- Backups are manual unless you schedule them.

## Guides

- [Shopkeeper guide](docs/USER_GUIDE.md)
- [Deployment and backup guide](docs/DEPLOYMENT.md)
