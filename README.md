# Nutri5D

Nutri5D is a retail management workspace. Day 1 ships a real PostgreSQL inventory catalog, role-protected stock operations, movement history, and a dashboard backed by inventory data. Navigation marks the remaining modules as planned.

## Stack and structure

| Path | Purpose |
| --- | --- |
| `frontend/` | React, TypeScript, Vite, Tailwind CSS, React Router, and accessible native forms and dialogs |
| `backend/src/` | Express API, Prisma client, Zod request schemas, database sessions, and inventory services |
| `backend/prisma/` | PostgreSQL schema, initial migration, and admin/sample seed |
| `backend/test/` | Vitest and Supertest against a dedicated PostgreSQL database |
| `frontend/e2e/` | Playwright workflows against the built application and a dedicated PostgreSQL database |

npm workspaces manage both packages. Vite proxies the API during development. The compiled Express server serves the built frontend and API from the same origin.

## Run locally

Install Node.js 22.12+ on the 22.x line or Node.js 24+, npm, and PostgreSQL. PostgreSQL 18.3 was used for Day 1 verification. Use your own database credentials. For a disposable local PostgreSQL instance, one option is:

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
| `SEED_SAMPLE_DATA` | Set to `true` for demo products, categories, and a supplier. Defaults to `false`. |

```sh
npm run db:generate
npm run db:deploy
npm run db:seed
npm run dev
```

Open **http://localhost:5173** and sign in with the configured administrator. The seed can be rerun without resetting an existing account password or changing the balance of seeded products. Use `npm run db:migrate` to create or apply migrations during schema development. For existing committed migrations and fresh installs, use `npm run db:deploy`.

To run a built application locally, run `npm run build`, then `npm start`, and open **http://localhost:3001**. In a hosted environment, set `NODE_ENV=production` and use HTTPS for secure session cookies.

## Database and inventory rules

| Model | Purpose |
| --- | --- |
| User and Session | Admin/staff roles, scrypt password hashes, hashed opaque session tokens, and expiry |
| Product | Unique normalized SKU, exact purchase price, selling price, MRP and GST, stock thresholds, supplier, expiry, timestamps, and archival |
| Category and Supplier | Product classification and optional supplier links |
| InventoryMovement | Product, operator, previous quantity, signed change, new quantity, reason, and time |
| BusinessSettings | One business row with name, currency, and time zone defaults |

- An admin can write inventory data. Staff can view the catalog, dashboard, and movement history. Sessions last eight hours and logout revokes the stored session.
- Stock uses whole units. Opening stock is recorded on creation when positive. Later adjustments lock the affected PostgreSQL row and commit both the new balance and the movement in one transaction. Product edits have no stock fields.
- Low stock means positive stock at or below the minimum. Zero is grouped as out of stock. Summary counts and valuation cover active products. Valuation is current stock multiplied by the current purchase price, summed in PostgreSQL using decimals.
- Archiving preserves SKU, balance, and movement history. Archived products are visible through the archived filter and excluded from active reports. Restoration, supplier management, batch/lot accounting, and billing are outside Day 1. A product has one optional expiry date.
- Future invoice line items must capture price and cost snapshots at checkout. The catalog can change independently of those snapshots.

## Day 1 API

All endpoints are under `/api`. Inventory reads require sign-in, and inventory writes require an admin session. Requests that change state require `X-Nutri5D-Request: 1`. JSON bodies use `Content-Type: application/json`; money and GST use decimal strings. Errors use `{ "error": { "code": "...", "message": "...", "fields": {} } }`, where `fields` is present for field-level validation errors.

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

Product list parameters are `search` (name or SKU), `categoryId`, `status` (`all`, `in-stock`, `low-stock`, `out-of-stock`, or `archived`), `sort` (`name`, `newest`, `price-asc`, `price-desc`, `quantity-asc`, or `quantity-desc`), `page`, and `limit`. Updates send the editable product fields via PUT. The API prevents stock mutations through PUT.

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

The integration suite checks an empty catalog in the `_test` or `_tests` database and removes its fixtures. The Playwright suite uses an `_e2e` database and leaves test products archived for inspection. To use an existing Chromium binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. The E2E runner serves the built app on port 4173.
