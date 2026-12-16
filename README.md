# Nutri5D

Nutri5D is a retail management workspace with a PostgreSQL inventory catalog, stock movement history, and an inventory dashboard. Day 2 adds a point of sale, phone-based customer lookup, payment recording, and saved invoices. Day 3 adds customer profiles, purchase history, invoice search, and downloadable A4 PDFs.

## Stack and structure

| Path | Purpose |
| --- | --- |
| `frontend/` | React, TypeScript, Vite, Tailwind CSS, React Router, and accessible native forms and dialogs |
| `backend/src/` | Express API, Prisma client, Zod schemas, database sessions, inventory, and transactional checkout |
| `backend/prisma/` | PostgreSQL schema, migrations, and seed for administrators, cashiers, and sample data |
| `backend/test/` | Vitest and Supertest against a dedicated PostgreSQL database |
| `frontend/test/` | Vitest cart behavior tests |
| `frontend/e2e/` | Playwright POS and inventory workflows against the built app and a dedicated PostgreSQL database |

npm workspaces manage both packages. Vite proxies the API during development. The compiled Express server serves the built frontend and API from the same origin.

## Run locally

Install Node.js 22.13+ on the 22.x line or Node.js 24+, npm, and PostgreSQL. Local verification uses PostgreSQL 18.3. Use your own database credentials. For a disposable local PostgreSQL instance, one option is:

```sh
docker run --name nutri5d-postgres -e POSTGRES_USER=nutri5d \
  -e POSTGRES_PASSWORD=local_dev_password -e POSTGRES_DB=nutri5d \
  -p 127.0.0.1:5432:5432 -v nutri5d-pgdata:/var/lib/postgresql postgres:18
```

```sh
npm ci
cp .env.example .env
```

Set the variables in the root `.env` before running the commands below. On PowerShell, use `Copy-Item .env.example .env`.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string, including a database and schema. URL-encode special characters in passwords. |
| `PORT` | API port. Defaults to `3001`; Vite reads the same port for the proxy. |
| `SEED_ADMIN_EMAIL` | Email for the initial administrator. |
| `SEED_ADMIN_PASSWORD` | Private seed password, between 12 and 128 characters. Required for seeding. |
| `SEED_STAFF_EMAIL` / `SEED_STAFF_PASSWORD` | Optional separate cashier account. Supply both values, with a 12–128 character password. |
| `SEED_SAMPLE_DATA` | Set to `true` for demo products, categories, and a supplier. Defaults to `false`. |

```sh
npm run db:generate
npm run db:deploy
npm run db:seed
npm run dev
```

Open **http://localhost:5173** and sign in with the configured administrator or cashier. Rerunning the seed preserves existing account passwords, business settings, and seeded product balances. Use `npm run db:migrate` to create or apply migrations during schema development. For existing committed migrations and fresh installs, use `npm run db:deploy`.

To run a built application locally, run `npm run build`, then `npm start`, and open **http://localhost:3001**. In a hosted environment, set `NODE_ENV=production` and use HTTPS for secure session cookies.

## Database and inventory rules

| Model | Purpose |
| --- | --- |
| User and Session | Admin/staff roles, scrypt password hashes, hashed opaque session tokens, and expiry |
| Product | Unique normalized SKU, exact purchase price, selling price, MRP and GST, stock thresholds, supplier, expiry, timestamps, and archival |
| Category and Supplier | Product classification and optional supplier links |
| InventoryMovement | Product, operator, previous quantity, signed change, new quantity, reason, and time |
| BusinessSettings | Business identity, currency, time zone, GST, rounding, and checkout permissions |
| Customer | Unique normalized Indian mobile, name, optional email and address |
| Invoice and InvoiceSequence | Collision-safe yearly invoice numbers, seller, customer and business snapshots, exact totals, and replay key |
| InvoiceItem | Product name, SKU, unit cost, original catalog price, billed price, MRP, GST, discounts, and amounts captured at checkout |
| Payment | Method, amount, reference, timestamp, and status for each payment line |

- Admins manage inventory and billing settings. Staff can view inventory, run checkout, and open saved sales. Sessions last eight hours and logout revokes the stored session.
- Stock uses whole units. Opening stock is recorded on creation when positive. Later adjustments lock the affected PostgreSQL row and commit both the new balance and the movement in one transaction. Product edits have no stock fields.
- Low stock means positive stock at or below the minimum. Zero is grouped as out of stock. Summary counts and valuation cover active products. Valuation is current stock multiplied by the current purchase price, summed in PostgreSQL using decimals.
- Archiving preserves SKU, balance, and movement history. Archived products are visible through the archived filter and excluded from active reports. Restoration, supplier management, and batch/lot accounting remain outside this release. A product has one optional expiry date.
- Day 2 adds the migration `20261216010000_billing`. Run `npm run db:deploy` to upgrade a Day 1 database in place. Existing products, quantities, accounts, and stock movements are preserved.

## Billing workflow

1. Open **New Billing** and find the customer by mobile number. Select the saved profile or enter a name and contact details to create the customer at checkout. Indian mobile numbers are normalized to `+91` and a 10-digit local number. A guest bill is available when enabled in **Settings**.
2. Search by name or SKU, optionally filter by category, and add items. The cart starts at the current selling price and enforces stock limits. Staff can apply discounts when enabled. An administrator can override the selling price only when explicitly enabled.
3. Review discounts, tax and the final total. Record one or more received payments by cash, card, UPI, bank transfer, or other method. A reference is optional. Nutri5D records payment method and amount. Funds are collected or verified outside the application.
4. Select **Complete sale**. PostgreSQL stores the invoice, payment rows and stock movements in a single transaction. Open the invoice from **Sales History** or from its linked stock movement. **Download PDF** generates an A4 document from the saved invoice. **Print** opens the browser print dialog.
5. If the checkout response is interrupted, use **Retry checkout** in the same tab. The pending request is retained in browser session storage until a confirmed result. The backend uses its unique request key to return the same completed invoice without applying another payment or stock deduction.

Checkout locks product rows in a consistent order, calculates totals from current selling prices and GST, checks the expected total and payment sum, and allocates the invoice number in PostgreSQL. The sequence uses the year in the business time zone. Invoices retain the original product, price, cost, customer and business snapshots if the catalog or profile changes later.

### Taxes, discounts, and payments

- GST defaults to off. An administrator chooses the default treatment and inclusive or exclusive pricing under **Settings**. With GST enabled, cashiers choose CGST + SGST or IGST for the sale. Each product's configured GST rate is used.
- Multiply unit price by whole-unit quantity, apply each item discount, then allocate the cart discount proportionally to the remaining line values. Both discount levels support percentage and fixed amounts. The allocation distributes every paisa before calculating tax.
- The shared calculation uses integer paise, and PostgreSQL stores money in exact numeric columns. Tax is rounded half up per line. In split GST, an odd paisa goes to CGST so both components sum to the calculated tax. Optional whole-rupee rounding is shown separately. A zero-payable invoice uses zero payment rows.
- A sale is finalized only when payment rows sum to the grand total and every recorded amount is positive. Day 2 handles fully paid sales. Returns and outstanding balances are outside this release.

## Customers and invoices

- **Customers** searches by partial name or mobile on the server. Sort by name, total spending, purchase count, or last purchase. Profiles show live invoice aggregates, paginated purchase history, and call and copy actions. Administrators can confirm profile edits. Staff can read profiles and their purchase history.
- **Invoices** and **Sales History** share one list and detail workflow. Search the saved invoice number, customer name, or mobile. Date bounds include both selected days in the business time zone. Payment method matches any payment in a split. Dates, payment status, payment method, and search can be combined.
- The details page and PDF read invoice snapshots. Editing a current customer profile or inventory product leaves the saved invoice values intact. The PDF uses embedded Noto Latin and Devanagari fonts, selectable text, repeated item headers, and page numbering. Additional writing systems require font coverage.
- Migration `20261216020000_history_search` adds search and sort indexes without changing existing records. PostgreSQL must make the `pg_trgm` extension available to the migration role. If the deployment provider manages extensions separately, enable `pg_trgm` in the Nutri5D database before running `npm run db:deploy`.

## REST API

All endpoints are under `/api`. Inventory and sales reads, customer lookup, and checkout require sign-in. Inventory and billing settings writes require an admin session. Requests that change state require `X-Nutri5D-Request: 1`. JSON bodies use `Content-Type: application/json`; money and GST use decimal strings. Errors use `{ "error": { "code": "...", "message": "...", "fields": {} } }`, where `fields` is present for field-level validation errors.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | PostgreSQL connectivity |
| POST / GET / POST | `/auth/login`, `/auth/me`, `/auth/logout` | Establish, inspect, and revoke a session |
| GET / POST | `/products` | List/search inventory or create a product |
| GET / PUT | `/products/:id` | View or edit a product |
| POST | `/products/:id/archive` | Archive a product |
| POST | `/products/:id/adjustments` | Apply a signed stock change with a reason |
| GET | `/products/:id/movements` | View paginated stock history |
| GET / POST | `/categories` | List or create categories |
| PUT / DELETE | `/categories/:id` | Rename or delete an unused category |
| GET | `/suppliers` | Read suppliers for the product form |
| GET | `/inventory/summary` | Active inventory metrics and recent products |
| GET / PUT | `/billing/settings` | Read or update business and checkout policy |
| POST | `/billing/customers/lookup` | Look up an existing profile with a mobile number |
| POST | `/billing/checkout` | Complete one paid sale or replay a previously completed request |
| GET | `/customers` | Paginated directory with search, sorting, and spending totals |
| GET / PUT | `/customers/:id` | Read profile statistics or confirm an admin profile edit |
| GET | `/customers/:id/invoices` | Paginated purchase history |
| GET | `/sales`, `/sales/:id` | Search and filter completed invoices or read saved details |
| GET | `/sales/:id/pdf` | Download the authenticated A4 invoice PDF |

Product list parameters are `search` (name or SKU), `categoryId`, `status` (`all`, `in-stock`, `low-stock`, `out-of-stock`, or `archived`), `sort` (`name`, `newest`, `price-asc`, `price-desc`, `quantity-asc`, or `quantity-desc`), `page`, and `limit`. Updates send the editable product fields via PUT. The API prevents stock mutations through PUT. Checkout requires a UUID v4 `requestKey`, customer selection or profile, line quantities and discounts, tax treatment, an expected total, and payments. It returns `201` for a new sale and `200` for a matching replay. It rejects reusing a committed key for a different sale with `409`.

## Verification commands

Create two disposable PostgreSQL databases, such as `nutri5d_tests` and `nutri5d_e2e`, and export their connection strings as `TEST_DATABASE_URL` and `E2E_DATABASE_URL`. Export `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD` for a dedicated test administrator. In PowerShell, set shell variables with `$env:VARIABLE = 'value'` and set `$env:DATABASE_URL` before invoking each migration or seed command.

```sh
npm run db:generate
DATABASE_URL="$TEST_DATABASE_URL" npm run db:deploy
npm test

DATABASE_URL="$E2E_DATABASE_URL" npm run db:deploy
DATABASE_URL="$E2E_DATABASE_URL" SEED_ADMIN_EMAIL="$E2E_ADMIN_EMAIL" \
  SEED_ADMIN_PASSWORD="$E2E_ADMIN_PASSWORD" SEED_SAMPLE_DATA=false npm run db:seed
npm run build
npx playwright install chromium
npm run test:e2e
```

The backend integration suite checks an empty catalog in the `_test` or `_tests` database and removes test catalog, customer, and sales records. `npm test` also runs the frontend cart tests. The Playwright suite uses an `_e2e` database and leaves test products and completed invoices for inspection. To use an existing Chromium binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. The E2E runner serves the built app on port 4173.
