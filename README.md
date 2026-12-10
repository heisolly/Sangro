# Sangro

Sangro is a Nigerian agricultural-products marketplace. The existing Next.js
application is the frontend; the backend is a Fastify modular monolith in
`server/`, using Supabase PostgreSQL and Prisma.

## Phase 0: local setup

### Requirements

- Node.js 22.12+ (or a newer supported release)
- pnpm 10.26.0 (`corepack enable` if pnpm is not available)
- Two hosted Supabase projects: one for development and one for tests

Do not use production credentials for development or tests. Local development
and integration tests connect to hosted Supabase projects; no Docker or local
Supabase stack is used.

### Supabase projects and connection strings

1. Create separate Supabase DEV and TEST projects in the Supabase dashboard.
2. In each project, open **Project Settings → Database** and copy the
   transaction-pooler connection string for `DATABASE_URL`. It must use port
   `6543` and include `pgbouncer=true`.
3. Copy that project's direct/session connection string for `DIRECT_URL`. It
   must use port `5432`. If the direct database hostname is IPv6-only, use the
   session-mode pooler on port `5432` instead; do not use transaction mode on
   port `6543` for `DIRECT_URL`. Migrations and pg-boss use this session
   connection; API runtime uses the transaction-pooled connection.
4. Copy the project URL and publishable key from **Project Settings → API**.
5. Copy `.env.example` to `.env.development` and fill it only with DEV values.
   Create `.env.test` separately and fill it only with TEST values. Both files
   are ignored by Git. Never put production credentials in either file.
   The `NEXT_PUBLIC_*` Supabase values are the project URL and publishable key;
   they are used by the browser sign-in flow. The `SUPABASE_SERVICE_ROLE_KEY`
   remains server-only and must never be copied into a `NEXT_PUBLIC_*` variable.

GitHub Actions uses `SUPABASE_TEST_DATABASE_URL`,
`SUPABASE_TEST_DIRECT_URL`, `SUPABASE_TEST_URL`, and
`SUPABASE_TEST_ANON_KEY` repository secrets for tests. Configure these from the
TEST project only.

### Install and run

```bash
pnpm install
pnpm dev
```

`pnpm dev` starts both the frontend and API together. The frontend runs at
`http://localhost:3000`; the API listens on `http://localhost:4000`. The API
starts its pg-boss workers in the same process, using `DIRECT_URL`; no separate
worker terminal is needed. Press Ctrl+C once to stop both services and their
workers. To run either service on its own, use `pnpm dev:web` or `pnpm dev:api`.
The API validates its environment and connects pg-boss on startup. The
`GET /health` handler itself does not query the database.

The storefront reads `NEXT_PUBLIC_API_BASE_URL` (default
`http://localhost:4000`) and the `NEXT_PUBLIC_SUPABASE_URL` /
`NEXT_PUBLIC_SUPABASE_ANON_KEY` values from `.env.development`. The browser
calls the Fastify API directly; its `CORS_ORIGINS` must include the frontend
origin. For Paystack, configure a test `PAYSTACK_SECRET_KEY` and set
`PAYMENT_CALLBACK_URL=http://localhost:3000/payment/callback` in the API
environment.

Rate limiting currently uses Fastify's in-memory store for a single API
instance. If the API is scaled to multiple instances, configure a shared store
before deploying that topology.

### Checks

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm format:check
```

The CI workflow runs these checks without service containers. Database-backed
integration tests use the hosted TEST project and must never fall back to DEV
or PROD. In `.env.test`, set `SUPABASE_TEST_DATABASE_URL` to the TEST project's
transaction-pooler URL (port `6543`, `pgbouncer=true`) in addition to the usual
`DATABASE_URL` and `DIRECT_URL`. The integration runner requires this explicit
variable, verifies the pooler/project-reference format, and refuses to use the
same project reference as `.env.development`.

In PowerShell, apply TEST migrations and run the suite with:

```powershell
$env:NODE_ENV = "test"
pnpm db:migrate:deploy
pnpm test:integration
```

The integration suite creates uniquely named fixture data and deletes it after
each test. GitHub Actions deploys pending migrations to the configured TEST
project before running the suite when TEST connection secrets are configured;
fork pull requests skip the credentialed steps.

This workspace currently has no Git metadata. The Husky pre-commit hook is
configured but will become active after the project is initialized as a Git
repository.

## Current backend layout

```text
server/
  src/
    modules/
      admin/
      cart/
      catalog/
      inventory/
      orders/
      payments/
      platform/
        health.route.ts
      sellers/
      users/
      wallet/
    platform/
      background-jobs.ts
      env.ts
      prisma.ts
    app.ts
    index.ts
```

Backend modules will follow the domain boundaries in the project specification.
All authorization remains in the API; Prisma is not treated as an RLS
substitute.

## Phase 1: database

The Prisma schema is in `prisma/schema.prisma`. It models app-owned tables in
PostgreSQL's `public` schema only; Supabase Auth tables and pg-boss tables are
not managed by Prisma. All marketplace tables have RLS enabled without client
policies, so direct client access is denied. The Fastify API uses Prisma and
must enforce authorization on every operation.

`DATABASE_URL` is the transaction-pooler URL for application traffic.
`DIRECT_URL` is the direct/session URL used by Prisma migrations. The API's
pg-boss connection must also use the direct/session URL.

After filling `.env.development` with DEV URLs:

```bash
pnpm db:migrate:dev
pnpm db:generate
pnpm db:seed
```

`migrate dev` may require a database role with `CREATEDB` for Prisma's shadow
database. Never point a shadow database at the DEV database itself. If Supabase
does not grant the required privilege to the configured role, use a dedicated
hosted shadow database and set `SHADOW_DATABASE_URL`; do not use the TEST or
PROD project as a shadow database.

The seed inserts illustrative sellers, products, categories, and delivery
zones. Its synthetic Supabase Auth UUIDs are placeholders and are not accounts
that can sign in. Money is stored as integer kobo; product quantities use
decimal numeric columns. Seller bank account numbers are represented only by
ciphertext, never plaintext.

## Phase 2: authentication, users, and sellers

The API requires a Supabase access token as `Authorization: Bearer <token>` on
every `/v1` request. It validates tokens with Supabase Auth's `getUser` API;
the role claims in a JWT or user metadata are never used for authorization.
After a token is verified, the API loads the user's app profile and role
assignments from PostgreSQL.

The available endpoints are:

- `POST /v1/users/me` creates the app profile on first use and assigns the
  `BUYER` role. Later calls return the existing profile.
- `GET` and `PATCH /v1/users/me` read/update the caller's own profile.
- `GET` and `POST /v1/users/me/addresses` list/create only the caller's
  addresses; `PUT /v1/users/me/addresses/:addressId/default` changes the
  caller's default address; `DELETE /v1/users/me/addresses/:addressId`
  removes only an owned address.
- `POST /v1/sellers/me` creates a pending seller application; an optional
  pickup address must belong to the caller. `GET /v1/sellers/me` reads the
  caller's seller status.
- `PATCH /v1/admin/sellers/:sellerId/review` requires the database-backed
  `ADMIN` role and a review reason. Allowed transitions are pending to
  approved/rejected, approved to suspended, and suspended to approved. Each
  review is written to the admin audit log in the same transaction.

Users sign up/sign in through Supabase Auth and send the returned access
token to the API. Admin role assignment is intentionally not exposed through
the public API; provision administrators only through a trusted operator
workflow. Seller payout details are not collected in this phase.

These endpoints depend on the Phase 1 tables existing in the DEV database.
Before calling them, configure `.env.development` with DEV-only credentials
and complete the Phase 1 migration and seed steps above. Integration against
the hosted TEST database is still required before deploying this phase.

## Phase 3: catalog and inventory

The public catalog exposes cursor-paginated categories and products under
`/v1/catalog`. Product search uses PostgreSQL full-text search with a GIN
index; filters include category, seller, and integer-kobo price bounds. Only
approved, non-deleted products from approved sellers are public. Expired and
out-of-season products are hidden. Public product DTOs expose available stock,
not the internal on-hand/reserved values.

Approved sellers can create draft products, update their own listings, submit
them for moderation, and archive them after all stock is reduced and
reservations are released. Editing an approved listing returns it to
`PENDING_APPROVAL`. Admins can cursor-page pending listings and approve or
reject them with a required reason and an audit-log entry. Category-specific
attributes are checked against each active category's stored schema.

Inventory quantities are decimal strings with at most three fractional
digits; money remains integer kobo. Receive, adjustment, reservation, release,
and sale operations update stock with conditional SQL while holding a
product-row lock, then append an immutable movement in the same transaction.
Reservations enforce minimum order quantities and available stock. Release
and sale operations are bounded by that order's remaining reservation, so an
order cannot release or consume another order's reserved quantity. Sellers
can receive or adjust stock only for their own approved listings; decreasing
stock below reservations is rejected. Inventory references are idempotent.
Buyer-facing reservation operations are service-only and are not exposed as
standalone HTTP routes; checkout will call them in Phase 5.

Catalog product images use the `product-images` Supabase Storage bucket.
Create a **public** bucket with a file-size limit and MIME allowlist for JPEG,
PNG, and WebP. Set `SUPABASE_SERVICE_ROLE_KEY` only in the server's ignored
environment file; it is optional at startup, but the signed-upload endpoints
return a service-unavailable error until configured. The API signs uploads to
seller/product-specific paths and attaches only uploaded objects from that
path. Never expose the service-role key to the frontend.

Apply the added full-text index migration on DEV with
`pnpm db:migrate:dev`. Do not run that command until `.env.development`
contains only DEV credentials. The current unit tests cover quantity
precision, catalog validation, category attributes, auth boundaries, and
inventory operation references. Database concurrency tests must be run
against the separate hosted TEST project; this workspace still has no
`.env.test`, so no hosted database test has been run.

For TEST and PROD, apply committed migrations with `pnpm db:migrate:deploy`.
Run seed data only against DEV unless a test-specific seed is explicitly
requested.

## Phase 4: wallet ledger

The store-credit ledger is implemented in `server/src/modules/wallet/`.
Credits (refunds, cancelled orders, and promotions), checkout debits, and
audited admin adjustments use integer-kobo strings at the service boundary.
Each mutation updates the cached wallet balance and creates an immutable,
idempotent `WalletEntry` in one PostgreSQL transaction. Conditional SQL
prevents negative balances and records the exact post-mutation balance;
reusing a reference with different operation details is rejected.

This phase adds no public wallet routes. The service is intended for checkout,
payment, and trusted admin workflows in later phases. In particular, for a
wallet/card split, call the wallet debit only after the card payment is
confirmed, then re-check the available balance. Administrative wallet adjustments are exposed in Phase 8; the endpoint requires
the database-backed `ADMIN` role, an idempotency key, and a non-empty audit
reason.

The wallet tables and integrity protections were created in Phase 1, so this
phase adds no migration. Unit tests cover service validation and mutation
mapping. Hosted PostgreSQL concurrency tests use the isolated `pnpm test:integration`
suite against the separate TEST project; never point them at DEV or PROD.

## Phase 5: cart, checkout, and orders

Buyers can view a server-side cart with `GET /v1/cart`, set an item's exact
quantity with `PUT /v1/cart/items/:productId`, and remove it with
`DELETE /v1/cart/items/:productId`. Cart prices are informational; checkout
always recalculates from the current product price and validates the current
product, seller, minimum quantity, season, and available stock.

`POST /v1/checkout` requires an `Idempotency-Key` header. Its body contains a
seller-specific `fulfillment` choice, an owned `addressId` if any seller uses
delivery, and an optional integer-kobo `walletAmountKobo`. Delivery fees come
from the active delivery zone and seller-zone configuration. Farm-gate pickup
is available only when the seller has enabled it and configured a pickup
address. Fractional quantities are charged in integer kobo, rounding each
line total up to the nearest kobo.

Checkout creates one order per seller under one order group, snapshots product
and seller details, records order/delivery status events, and reserves every
item in the same transaction. If any product cannot be reserved, the whole
checkout rolls back. The request fingerprint is stored with its
buyer-scoped idempotency key; replaying the same request returns the original
order group, while reusing the key with different checkout details is rejected.
The cart is converted only after successful reservation, then a new active cart
is created.

Buyer order groups are cursor-paginated at `GET /v1/orders`; buyers can view
only their own groups and confirm completion only after delivery. Sellers can
list only their own orders at `GET /v1/seller/orders`, move paid orders through
the state machine, and report a fulfilled quantity for each item. Cancelled
quantities release their reserved stock and are credited to the buyer's wallet
in the same transaction; full seller cancellation also credits the delivery
fee. Delivery and order events are append-only.

Unpaid orders expire after `ORDER_PAYMENT_EXPIRY_MINUTES` (default 30 minutes).
The repository exposes a bounded expiry operation which atomically cancels
eligible groups and releases their stock. Phase 7 schedules this operation with
pg-boss. Payment confirmation and wallet reservation/debiting are implemented
in Phase 6.

Apply the new checkout fingerprint migration along with the previous pending
migrations to DEV using `pnpm db:migrate:dev` only after `.env.development`
contains DEV credentials. No hosted database has been migrated or tested in
this workspace; all PostgreSQL concurrency tests must use the separate TEST
project.

## Phase 6: payments

Select `PAYMENTS_MODE=mock` for development or `PAYMENTS_MODE=paystack` for
Paystack. Mock mode requires a local `MOCK_PAYMENT_SECRET` of at least 32
characters, does not require Paystack keys, and is rejected in production.
Generate the secret with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
The mock checkout is only available from localhost; its success/failure buttons
sign a provider-shaped webhook and pass it through the same signature,
verification, and repository path as Paystack.

Paystack mode requires both `PAYSTACK_SECRET_KEY` and `PAYSTACK_PUBLIC_KEY`.
Keep both server-side and use test keys for DEV and TEST. `PAYMENT_CALLBACK_URL`
should point to the frontend callback page. For local development use
`http://localhost:3000/payment/callback`.

- `POST /v1/orders/:orderGroupId/payments` requires a buyer token and an
  `Idempotency-Key` header. It returns a provider authorization URL and stable
  payment reference, or immediately marks a wallet-only order paid. Reuse the
  same key for request retries; use a new key to start another attempt after a
  provider-confirmed failure.
- `POST /v1/payments/:reference/verify` lets the owning buyer request a
  server-to-server Paystack verification. The API does not trust a browser
  redirect or webhook payload as proof of payment.
- `POST /webhooks/paystack` accepts Paystack webhooks without a user token. It
  validates the HMAC-SHA512 signature against the exact raw request body, then
  independently verifies successful transactions with Paystack.
- In mock mode, the returned local checkout page lets a developer simulate a
  success or failure. It calls the same internal webhook handler; it never
  contacts Paystack or represents a real charge.

Go live with Paystack: add the secret and public keys to the production
environment, set `PAYMENTS_MODE=paystack`, register the production webhook URL
in the Paystack dashboard, test transactions and refunds with test keys, verify
duplicate-webhook idempotency, then switch to live keys.

Payment confirmation, order status changes, and checkout wallet debits commit
in one database transaction. Wallet funds used in a split payment are reserved
when payment starts; other wallet debits cannot consume reserved funds. The
reservation is consumed only after card confirmation (or immediately for a
wallet-only order), and the pending-order expiry operation releases it when an
unpaid order expires. A provider charge that arrives after the order is no
longer payable is recorded and automatically refunded through Paystack; refund
outcomes are stored in the `Refund` ledger. No card details are stored by
Sangro.

Apply the wallet-reservation migration to DEV only after
`.env.development` contains DEV credentials. Use the separate hosted TEST
project for migration and payment-flow integration tests. This workspace has
not run the hosted integration suite. Background scheduling and pending-refund
retries are described in Phase 7.

## Phase 7: background jobs

The API process starts pg-boss using `DIRECT_URL`, the direct/session
PostgreSQL connection. pg-boss creates and manages its own schema and tables;
Prisma does not manage them. The database role used by `DIRECT_URL` must be
allowed to create the pg-boss schema and objects. No separate worker process or
terminal is required.

Two recurring jobs run in the API process: pending order groups are expired
every minute in bounded batches, and pending Paystack refunds are retried every
five minutes. Jobs use stable schedule keys, retry failed runs with backoff, and
process refunds with the same provider idempotency reference on every attempt.
Shutdown stops pg-boss gracefully before disconnecting Prisma.

Starting the API requires `DIRECT_URL` to be reachable so pg-boss can start.
The health handler itself remains database-independent, but it is only
available after the API has started.

## Phase 8: admin APIs and audit log

Administrative routes require the app user's database-backed `ADMIN` role.
Admin roles must be provisioned through a trusted operator workflow; there is
no public role-assignment endpoint.

- `GET /v1/admin/audit-logs` returns a cursor-paginated audit history. Optional
  filters are `actorUserId`, `action`, `entityType`, and `entityId`; each page
  contains at most 100 records.
- `POST /v1/admin/wallet-adjustments` adjusts a user's wallet by an exact
  positive integer amount in kobo. Send `userId`, `direction` (`CREDIT` or
  `DEBIT`), `amountKobo`, and a non-empty `note`; the authenticated admin is
  recorded as the actor. An `Idempotency-Key` header is required, and replaying
  it with different adjustment details is rejected.
- Existing seller and product review endpoints remain admin-only and write
  their audit records in the same transaction as the moderation change.

Wallet adjustments append both an immutable wallet-ledger entry and an admin
audit record, including the before/after balances, in one transaction. If the
audit record cannot be written, the balance change rolls back. These endpoints
use existing Phase 1 tables and add no database migration.

## Phase 9: buyer storefront

The Next.js home page is a buyer-facing storefront with Supabase email/password
sign-up and sign-in, product search, category filters, cart quantity controls,
address management, seller-specific delivery or farm-gate pickup selection,
checkout, and Paystack card-payment redirection. The payment return page calls
the authenticated API verification endpoint; a browser redirect alone is never
treated as proof of payment.

The browser uses only the Supabase project URL and publishable key. Buyer
authorization and checkout validation remain in the Fastify API. Delivery is
available only where the seller has a matching configured delivery zone; use a
valid state/LGA from the seller's service area. To test card checkout locally,
configure Paystack test credentials and the callback URL in the API
environment, and ensure the Supabase Auth site's local redirect settings allow
`http://localhost:3000`.
#   S a n g r o  
 