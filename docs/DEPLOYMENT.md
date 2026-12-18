# Deployment, backup and restore guide

**Nothing in this document has been run against a real host.** Treat every step as unverified until you have followed it and ticked the checklist at the end. Hosting screens and prices change, so check the provider's current documentation for exact menu names.

## 1. Recommended architecture

```
Browser --HTTPS--> hosting proxy --> ONE Node web service (API + built frontend) --> managed PostgreSQL
```

- **One web service** runs `npm start`. It serves the API under `/api` and the compiled frontend from the same address. Do not host the frontend separately on another domain: the login cookie is `SameSite=Strict` and the API accepts only same-origin requests.
- **Managed PostgreSQL with persistent storage and automatic backups.** Do not use a free tier that expires or has no backups.
- Suggested starting point (the owner pays; confirm current prices): Render web service on a paid plan plus Render PostgreSQL on a paid plan with backups/point-in-time recovery, in a region near the shop, or any provider with the same features. Third-party price lists in 2026 put this at roughly USD 15-30 per month. Verify on the provider's pricing page.

## 2. Provision PostgreSQL

1. Create a PostgreSQL instance (version 16 or newer is expected). Note its **internal** connection URL (for the web service) and its **external** URL (for running migrations and backups from your computer, if the provider allows it, restricted to your IP).
2. Make sure the `pg_trgm` extension can be created by the database owner (most managed services allow it). If not, enable it yourself once: `CREATE EXTENSION IF NOT EXISTS pg_trgm;`.
3. Keep the URL secret. Add `?schema=public` and, if required, `&sslmode=require`.

## 3. Create the web service

| Setting | Value |
| --- | --- |
| Repository | your private copy of this project (never commit `.env` or backups) |
| Runtime | Node 22.13+ (set `NODE_VERSION=22` if your host needs it) |
| Build command | `npm ci --include=dev && npm run build` (the build generates the Prisma client and needs dev dependencies) |
| Pre-deploy / release command | `npm run db:deploy` (or run it once by hand, see section 4) |
| Start command | `npm start` |
| Health check path | `/api/health` |

Environment variables:

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | the internal PostgreSQL URL |
| `TRUST_PROXY_HOPS` | `1` as a starting value; see section 6 |
| `PORT` | normally set by the host; do not hard-code |

Do **not** set `SEED_*` variables on the running service.

## 4. Migrations and the first administrator

Always take a backup first (section 8). Then, from a trusted computer with the project and Node installed, using the **external** URL:

```sh
export DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/DB?schema=public&sslmode=require'
npm ci && npm run db:generate
npm run db:deploy            # applies every migration; safe to repeat
SEED_ADMIN_EMAIL=owner@yourshop.example SEED_ADMIN_PASSWORD='a long private password' npm run db:seed
unset DATABASE_URL
```

The seed creates the first administrator and default settings, and is safe to rerun (it keeps existing passwords). Sign in, then open **Settings** to enter the shop name, address, phone, GSTIN and the GST/invoice options, and create staff accounts. If `db:deploy` or `db:generate` shows errors on your machine, **stop and fix them before going live**; they could not be run in the environment where this project was prepared.

## 5. HTTPS and domain

Use the host's managed HTTPS certificate. For your own domain, add it in the service's custom-domain settings, create the DNS record the host shows, wait for the certificate, then open the address and confirm the padlock. The application sets `Secure` cookies and HSTS only when `NODE_ENV=production`, so it must be reached over HTTPS only.

## 6. Trusted proxy configuration

Login throttling counts attempts per network address, so the app must know the real client address. `TRUST_PROXY_HOPS` is the number of reverse proxies between the internet and the app.
- **Too low** (for example `0` behind a proxy): everyone appears to come from the proxy, and 100 failed logins from anywhere can block all sign-ins.
- **Too high**, or `1` with no proxy at all: a client can forge `X-Forwarded-For` and dodge the limit. (A local test with `TRUST_PROXY_HOPS=1` and no proxy confirmed that forged addresses were treated as separate clients.)

Check your host's documentation for how many proxies sit in front of the service. After deployment, verify from two networks (for example the shop Wi-Fi and a phone on mobile data): repeated wrong passwords for one account on one network must not stop a different account signing in from the other network. If you cannot confirm the count, keep the value that passes this check and note it here.

## 7. Verify the deployment (tick every box)

- [ ] `https://your-address/api/health` returns `{"status":"ok"}`.
- [ ] The home page loads and sign-in works; the cookie is marked Secure and HttpOnly (browser developer tools, Application tab).
- [ ] `http://` redirects to `https://` (or does not respond).
- [ ] Staff cannot see **Reports**, supplier or export pages, and `/api/users` returns 403 for staff.
- [ ] A test product, test supplier purchase, test bill with split payment, PDF, cancellation with refund payout and a closing for a test date all work; then remove or adjust the test data with the owner's agreement.
- [ ] The two-network login throttling check in section 6 passes.
- [ ] A backup was taken and **restored into a separate empty database** and the latest bill was found in it (section 10).

## 8. Backups

The application includes `scripts/database.mjs`. On a computer that has the PostgreSQL client tools (same major version as the server, or newer):

```sh
DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/DB' BACKUP_DIR=/secure/backups npm run db:backup
```

It writes `nutri5d-<time>.dump` (owner-only permissions) and a `.sha256` checksum, and checks that the dump can be read. Passwords are passed through environment variables, never on the command line or in output.

**Schedule (daily):** use cron on a Linux/macOS machine, or Task Scheduler on Windows, that is switched on at a fixed time, for example at 23:30:

```
30 23 * * *  cd /opt/nutri5d && DATABASE_URL="$(cat /etc/nutri5d/db-url)" BACKUP_DIR=/secure/backups npm run db:backup >> /var/log/nutri5d-backup.log 2>&1
```

Keep the URL in a file readable only by the backup user. Also keep the provider's own automatic backups switched on; they are an extra safety net, not a replacement.

**Independent storage:** after each backup, encrypt the file and copy it to a location that is **not** the hosting provider or the same account, for example an encrypted external drive kept off-site, or a bucket in a separate cloud account (use an encryption tool such as `gpg` or `age` before upload; the dump contains customer data). Check the log or a reminder weekly so a silent failure is noticed.

**Retention (recommended):** keep daily copies for 14 days, weekly copies for 8 weeks and monthly copies for 12 months; delete older ones. Never keep the only copy next to the database.

## 9. Restore procedure (disaster recovery)

1. Stop or pause the web service so no new bills are taken.
2. Create a **new, empty** PostgreSQL database (a restore into a database that already has tables is refused on purpose).
3. Decrypt the chosen backup, then:
   ```sh
   RESTORE_DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/NEWDB' npm run db:restore /secure/backups/nutri5d-<time>.dump
   ```
   The script verifies the checksum, restores in a single transaction and prints row counts per table. If `DATABASE_URL` is also set it compares every table with the source; differences are expected if the shop traded after the backup.
4. Point the service's `DATABASE_URL` at the new database and restart it. Run `npm run db:deploy` (it applies nothing if the backup was already up to date, or applies newer migrations if the backup is older).
5. Sign in and check the latest bills, stock levels and daily closing against paper or phone records. Reset staff passwords if there is any chance the backup was exposed, because a restore also restores login sessions.

## 10. Restore test (do this before go-live and every quarter)

1. Take a backup of the live database.
2. Create a separate empty database (`nutri5d_restore_test`).
3. Restore into it with `npm run db:restore`, and confirm the script reports every table matching the source.
4. Optionally start a copy of the app against it and look at a recent invoice.
5. Delete the test database and its decrypted dump. Record the date and result.

In the preparation environment this procedure restored 21 of 21 tables identically on PostgreSQL 16, rejected a damaged file and rejected a non-empty target. That demonstrates the scripts, not your hosting or your storage location.

## 11. Remaining manual steps

Accounts at the host and DNS; setting the environment variables; running `db:generate`/`db:deploy`/`db:seed` on a machine with the real Prisma engine; confirming `TRUST_PROXY_HOPS`; scheduling and monitoring backups; arranging off-site encrypted storage; a first restore test; a trial period with real bills alongside the old method; and an accountant's review of the invoice format and GST settings.
