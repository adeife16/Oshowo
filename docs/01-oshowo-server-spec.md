# Oshowo Server Specification (v2 overhaul)

**Status:** Draft 7 (adds per-user permission overrides; schema sections match the verified baseline migrations)

**Draft 4 changes:** flag review inbox, stocktake drafts, restock batch, CSV dry-run, bulk price update, receipt rendering, business export/deletion request, per-device sync detail, platform dead-letter list, `receipt_no` on sales, `source` on stock movements, store settings fields, device-side shift and reversal events.
**Scope:** Backend API, database, sync service, auth, reporting, files, email
**Followed by:** `02-store-owner-dashboard-spec.md`, then `03-mobile-pos-spec.md`

---

## 0. How to read this document

- Every HTTP endpoint is served under the single `/api/v1` prefix.
- Items marked **DECISION** need your input. Each has a recommended default, so work can continue if you simply agree.
- Items marked **EXISTING CODE** need a check against what is already built before we finalise the plan.
- This document replaces sections 2, 3.2, 4, 5, 6, 10, 11, 12 and 13 of the original summary.

---

## 1. Scope

### 1.1 In scope (MVP)
- Authentication, roles and device registration
- Business, store, user and device management
- Product catalogue, categories, stock (movement-based)
- Sales, sale items, customer credit ledger
- Sync (push events, pull changes)
- Core reports (sales, stock, staff, daily summary)
- Audit log
- Product image and logo storage (Backblaze B2)
- Transactional email (Mailjet): password reset, invites
- Manual subscription control (`plan`, `valid_until`) set by platform admin

### 1.2 Out of scope for now
- Payment gateways, transfer verification, terminal reconciliation
- Automated SaaS billing (design leaves a seam; see 12)
- Redis queues, stored procedures, materialised views
- Custom role builder, MFA, device fingerprinting
- Supplier and purchase-order management
- Multi-currency per business

### 1.3 Payments policy
`payment_method` on a sale is a **label** of what the cashier says happened (`cash`, `card`, `transfer`, `credit`). The server never verifies it. Reports show `transfer` and `card` as **unverified**.
Payments live in their own table so a gateway can be added later without touching sales.

---

## 2. Principles

1. **Offline-first, server-authoritative.** Devices work fully offline. The server is the source of truth once data arrives.
2. **Three kinds of data, three rules.**

| Kind | Examples | Owner | Sync rule |
|---|---|---|---|
| Events | sales, stock movements, ledger entries | Device | Append-only, idempotent, never overwritten |
| Reference data | products, prices, users, settings | Server | Server wins; devices receive only |
| Derived data | stock quantity, daily totals, balances | Nobody | Always computed from events |

3. **Never reject a real-world sale.** Accept and flag instead.
4. **Never trust device clocks for ordering.** Use server-assigned sequence numbers.
5. **Simple first.** Plain Postgres and a static permission map. Add complexity only when measured need appears.

---

## 3. Technology

| Concern | Choice | Notes |
|---|---|---|
| Runtime | Node.js (LTS) + TypeScript | Kept from original spec |
| Framework | Express | Kept; Fastify is an option only if starting fresh |
| Database | PostgreSQL 15+ | Single primary |
| Validation | Zod (new and rewritten routes) | Shared schemas from `@oshowo/contracts`. Existing Joi stays on untouched legacy routes until they are replaced |
| DB access | `pg` + **Kysely** (typed query builder) | D1, see below |
| Migrations | **node-pg-migrate** (existing) | Required, no manual schema edits |
| Files | Backblaze B2 (S3-compatible API) | Signed upload URLs. **Replaces Cloudinary**; existing image URLs are test data and are dropped |
| Email | Mailjet | Template based |
| Logging | winston, JSON format | Existing; request ID on every line |
| Tests | Jest + ts-jest + supertest | Existing; shared packages use Vitest independently |
| Errors | Sentry or equivalent | Server and clients |
| API style | REST, JSON, versioned `/v1` | OpenAPI document generated from Zod |

> **D1 (resolved): Database access.** Keep Express, TypeScript and node-pg-migrate. Add **Kysely** on top of `pg` for typed queries, with types generated from the migrated schema (`kysely-codegen`). Reason: the sync handlers and reports are SQL-heavy, and a typed builder catches column and tenant-filter mistakes at compile time without an ORM's runtime weight. Raw `pg` stays available for the few hand-tuned report queries. No ORM migration tooling is used, so there is one source of truth for schema (node-pg-migrate).

### 3.1 Repository layout (decided: separate repos)
Each platform keeps its **own repository**, with one small shared repo for code that must be identical everywhere:

```
oshowo-server/       Express API (this document)
oshowo-dashboard/    Next.js owner dashboard
oshowo-mobile/       React Native POS
oshowo-shared/       publishes @oshowo/contracts and @oshowo/sync-core
```

- `@oshowo/contracts`: Zod schemas, types, money helpers, UUIDv7, error codes, permission map, event and pull shapes.
- `@oshowo/sync-core`: outbox, backoff and shared sync logic for POS clients (the server uses only `contracts`).
- Published as **private packages** (GitHub Packages) and consumed with **exact version pins** (`"0.1.0"`, not `^0.1.0`), so a contract change reaches an app only when you upgrade it deliberately.
- Versioning: patch for fixes, minor for additive changes, major for breaking changes.
- **Server compatibility rule:** phones run old app builds for weeks, so the server must keep accepting every event schema version still in the field (`v` field on each event). Remove a version only after telemetry shows no device sends it.
- Local development across repos uses `pnpm link` against a checkout of `oshowo-shared`, never a committed local path.
- CI in each app repo fails if its pinned contracts version is behind the latest **major**.

The shared packages prevent field-name drift (`total` vs `total_amount`) even though the apps live in separate repos.

### 3.2 Environments
`dev`, `staging`, `production`. Separate databases, B2 buckets and Mailjet keys. Configuration through validated environment variables (app refuses to start if invalid). Migrations run automatically on staging, manually approved on production.

---

## 4. Tenant and role model

### 4.1 Hierarchy
```
Business (tenant, owns the subscription)
  ├── Stores
  │     ├── Devices
  │     ├── Catalogue (categories, products)   ← per store (D2)
  │     └── Stock
  ├── Users (via memberships)
  └── Customers (business level, so credit follows the customer)
```
Every row of business data carries `business_id`. Every query is filtered by it. This is enforced in one data-access layer and tested (see 14).

### 4.2 Roles (static map in code)

| Role | Scope | Can do |
|---|---|---|
| `platform_admin` | Global | Not a membership role: it is the flag `users.is_platform_admin`. Create/suspend businesses, set plans. Internal staff only. |
| `owner` | Business | Everything within the business, including billing info and all stores |
| `manager` | Assigned stores | Products, stock, staff, reports for assigned stores |
| `cashier` | Assigned store | Create sales, search products, view own daily summary |
| `stock_clerk` | Assigned store | View and adjust stock only |
| `viewer` | Business or stores | Read-only reports (accountant, auditor) |

Permissions are a TypeScript map `role → permission[]` such as `sales.create`, `stock.adjust`, `reports.view`. There is no `roles` or `permissions` table; role defaults live in code.

**Per-user overrides (D3b, decided: keep).** A membership may carry overrides in `membership_permission_overrides(membership_id, permission, effect)` where `effect` is `grant` or `revoke`. Effective permissions are computed by one shared function, `effectivePermissions(role, overrides)` in `@oshowo/contracts`: role defaults, plus grants, minus revokes. Rules:
- The **owner is never restricted**; overrides on an owner are ignored.
- Only an **owner** may change overrides. A manager cannot grant or revoke permissions, to prevent privilege escalation.
- Overrides are stored once per permission (no conflicting grant and revoke).
- Unknown permission names are ignored, so an older app never breaks on a newer server.
- Every change is written to `audit_logs`.
- Effective permissions are baked into the access token at login/refresh, so a change reaches a dashboard user within 15 minutes. On a POS device it applies at that device's **next sync**, because the device caches effective permissions for offline use. Revoking something sensitive (for example `sales.void`) is therefore not instant on an offline phone, and the UI says so.
The permission matrix is part of the contracts package so the dashboard and mobile app hide the same things the server blocks.

> **DECISION D3: Role list.** Default is the five business roles above (owner, manager, cashier, stock clerk, viewer), plus the platform-admin flag. Confirm or change.

### 4.3 Catalogue scope (D2: decided)

**Each store has its own catalogue.** Products and categories belong to a `store_id`. Consequences handled in this spec:

- Simpler sync and permissions: a device only ever receives its own store's catalogue.
- Chains would re-enter products per store, so we add `POST /products/copy-from-store` (copies selected products or a whole catalogue, with optional stock reset to zero) and CSV import per store.
- Cross-store reports group products by `barcode`, falling back to `sku`, then name. This is best-effort and documented in the dashboard.
- Stock transfers between stores are **not in the MVP** (product IDs differ per store). Revisit with a "linked product" concept if requested.
- Customers stay at business level so a debtor's balance is the same across stores.

---

## 5. Data model (PostgreSQL)

Conventions: UUID primary keys (UUIDv7, generated by the client for events, by the server for everything else); `created_at`, `updated_at` timestamptz; soft delete through `deleted_at` on reference data; money stored as **integer minor units** (kobo) with a `currency` on the business; all timestamps UTC.

### 5.1 Identity and tenancy
```
businesses(id, name, slug, currency, timezone, plan, status, valid_until,
           created_at, updated_at)
           -- status: active | suspended | expired
stores(id, business_id, name, address, phone, logo_file_id,
       timezone, settings JSONB, created_at, updated_at, deleted_at)
users(id, full_name, username NULL UNIQUE, email NULL UNIQUE, phone NULL UNIQUE,
      password_hash, pin_hash NULL, status, is_platform_admin, last_login_at,
      created_at, updated_at)
      -- status: pending | active | suspended
      -- CHECK: username or phone required (D4); username and email stored lower-case
memberships(id, user_id, business_id, role, all_stores, active, created_at, updated_at)
            -- UNIQUE(user_id, business_id); CHECK: owner must have all_stores
membership_stores(membership_id, store_id)
            -- store access for memberships that are not all_stores (real foreign keys)
membership_permission_overrides(membership_id, permission, effect, created_by, created_at)
            -- PK(membership_id, permission); effect: grant | revoke; see section 4.2
devices(id, business_id, store_id, name, platform, status, device_identifier NULL UNIQUE,
        registered_by, registered_at, last_seen_at, app_version, locked_at,
        created_at, updated_at)
        -- status: pending | active | locked | retired
device_pairing_codes(id, device_id, code_hash, expires_at, used_at, created_by, created_at)
refresh_tokens(id, user_id, device_id NULL, family_id, token_hash UNIQUE, expires_at,
               revoked_at, replaced_by, created_at)
password_resets(id, user_id, token_hash UNIQUE, expires_at, used_at, created_at)
```
The PIN is one hash per user (`users.pin_hash`), as in the existing code, so a person has the same PIN on every device they use.

> **D4 (decided): Login identifier.** Users sign in with **username or phone number plus password**. Email is optional and used for password reset and alerts. **Cashiers use a PIN on a registered (paired) device.** Usernames are unique per platform (stored lower-case). Users without an email have their password reset by their owner or manager; users with one can self-reset through Mailjet. The existing `username` and `pin_hash` columns carry over into the new baseline schema.

### 5.2 Catalogue and stock
```
categories(id, business_id, store_id, name, created_at, updated_at, deleted_at)
products(id, business_id, store_id, name, sku, barcode, category_id, price,
         cost_price NULL, tax_rate, track_stock BOOL, reorder_level NULL,
         image_file_id NULL, is_active, created_at, updated_at, deleted_at)
stock_movements(id, business_id, store_id, product_id, type, qty_delta,
                reason NULL, user_id, device_id NULL, source, source_event_id NULL,
                line_no, device_time, received_at)
                -- UNIQUE(source_event_id, line_no): one movement per event line, so an event
                -- can never be applied twice even if a handler bug retries it
                -- source: device | dashboard | system
                -- type: sale | restock | damage | return | adjustment  (no transfers in MVP)
stock_levels(store_id, product_id, quantity, updated_at)
             -- maintained inside the same transaction that inserts a movement
```
Truth is `stock_movements`. `stock_levels` is a cache that can always be rebuilt (`SUM(qty_delta)`). A nightly job verifies they match and logs any drift.

Unique indexes: `(store_id, sku)` and `(store_id, barcode)` where not deleted.

### 5.3 Sales and credit
```
customers(id, business_id, name, phone, notes, created_at, updated_at, deleted_at)
sales(id, business_id, store_id, device_id, receipt_no, user_id, customer_id NULL,
      shift_id NULL, subtotal, discount, tax, total, payment_method, status,
      flags TEXT[], device_time, received_at)
      -- status: completed | voided | refunded_partial | refunded
      -- flags (a sale can carry several): negative_stock | deleted_product | price_mismatch | clock_skew
      -- UNIQUE(device_id, receipt_no)
sale_items(id, sale_id, line_no, product_id NULL, product_name, sku,
           unit_price, quantity, line_discount, line_total)
           -- name/price snapshotted at time of sale
payments(id, sale_id, method, amount, reference NULL, verified BOOL DEFAULT false)
         -- seam for future gateways; verified stays false for now
sale_reversals(id, business_id, sale_id, type, reason, user_id, amount, items JSONB,
               device_time, received_at)
               -- type: void | refund; also produces stock movements
customer_ledger(id, business_id, customer_id, type, amount, sale_id NULL,
                method_label NULL, note, user_id, device_id NULL, device_time, received_at)
                -- type: credit_sale (+debt) | repayment (-debt) | adjustment
                -- balance = SUM(amount), never stored as an editable number
shifts(id, business_id, store_id, device_id, user_id, opened_at, closed_at,
       opening_cash, counted_cash NULL, expected_cash NULL, notes, received_at)
```
**Implementation notes (from the baseline migrations):** money columns are `bigint` kobo. node-postgres returns `bigint` as a **string**, so the server must register `pg.types.setTypeParser(20, Number)` at startup (safe: kobo totals stay far below 2^53). Event-origin rows (`sales`, `customers`, `customer_ledger`, `sale_reversals`, `shifts`, `events`) take their `id` from the device event and have no default; everything else uses `gen_random_uuid()`. A sale can be voided only once (partial unique index).

### 5.4 Sync infrastructure
```
events(id UUID PK, business_id, store_id, device_id, type, v, device_seq, payload JSONB,
       device_time, received_at, status, flags TEXT[], error NULL)
       -- status: accepted | flagged | rejected   (rejected = dead letter)
change_log(seq BIGSERIAL PK, business_id, store_id NULL, table_name,
           row_id TEXT, op, txid xid8 DEFAULT pg_current_xact_id(), created_at)
           -- op: upsert | delete ; store_id NULL = visible to all stores
           -- a row's `version` in pull responses is its change_log.seq
           -- txid is REQUIRED: see the commit-order note in section 8.2
device_sync_status(device_id PK, last_push_at, last_pull_at, last_cursor,
                   pending_count, last_error, clock_offset_ms, app_version, os_version,
                   free_storage_mb, updated_at)
```

### 5.5 Platform support
```
files(id, business_id, kind, b2_key UNIQUE, mime_type, size_bytes, uploaded_by, created_at, deleted_at)
       -- only the B2 key is stored; public/signed URLs are built at runtime
audit_logs(id, business_id, store_id NULL, user_id, device_id NULL,
           action, target_type, target_id, metadata JSONB, ip, created_at)
```

### 5.5a Review and counting tables (Draft 4)
```
flag_reviews(id, business_id, target_type, target_id, flag, action, note,
             reviewed_by, reviewed_at)
             -- action: dismissed | resolved
stocktakes(id, business_id, store_id, status, category_id NULL, started_by,
           started_at, confirmed_at NULL)
           -- status: draft | confirmed | cancelled
stocktake_lines(id, stocktake_id, product_id, expected_qty, counted_qty NULL,
                note NULL)
email_outbox(id, business_id, template, to_address, payload JSONB, status,
             attempts, next_attempt_at, sent_at)
```
`receipt_no` is generated **on the device** as `{device_code}-{yyyymmdd}-{n}` and is unique per device (`UNIQUE(device_id, receipt_no)`), so offline receipts never collide.
`stores.settings` JSONB holds: `receipt_header`, `receipt_footer`, `max_offline_days`, `stale_after_hours`, `prompt_opening_cash`, `printer_width_mm`, `default_tax_rate`.

### 5.6 Key indexes
`sales(store_id, received_at)`, `sales(business_id, created)`, `stock_movements(store_id, product_id)`, `change_log(business_id, seq)`, `events(device_id, received_at)`, `customer_ledger(customer_id)`, `audit_logs(business_id, created_at)`, `products(store_id, name)`, `products(store_id, barcode)`.

---

## 6. Authentication and sessions

### 6.1 Tokens
- **Access token:** JWT, 15 minutes, claims `sub`, `business_id`, `role`, `store_ids`, `permissions` (the effective list), `device_id`. Signed with an asymmetric key (`EdDSA`/`RS256`) with a `kid` header so keys can be rotated without logging everyone out.
- **Refresh token:** opaque random string, stored hashed in `refresh_tokens`, 30 days, **rotated on every use**. Reuse of an old refresh token revokes the whole token family.
- Dashboard: refresh token in an HTTP-only secure cookie.
- Mobile: refresh token in the OS secure keystore.

### 6.2 Flows
| Flow | Endpoint | Notes |
|---|---|---|
| Register business | `POST /api/v1/auth/register` | Creates business + owner, status `active`, trial `plan` |
| Login | `POST /api/v1/auth/login` | Username or phone + password, optional `device` info |
| POS device login | `POST /api/v1/auth/device-login` | Registered device + user PIN |
| Refresh | `POST /api/v1/auth/refresh` | Rotates refresh token |
| Logout | `POST /api/v1/auth/logout` | Revokes refresh token |
| Forgot / reset password | `POST /api/v1/auth/forgot`, `/reset` | Mailjet link, single use, 30 min expiry |
| Accept invite | `POST /api/v1/auth/accept-invite` | Set password/PIN |

### 6.3 Device registration
1. Manager creates a device record in the dashboard (name, store) and receives a one-time **pairing code** (valid 15 minutes).
2. The POS app enters the code; the server activates the device and returns a **device token**.
3. Users then log in on that device with their PIN or password.
4. Deactivation (`locked` or `retired`) takes effect at the device's **next successful sync**. This limit is documented in the UI.

### 6.4 Offline policy
- Server issues the device token and a `max_offline_days` setting (default 7, configurable by owner).
- The device verifies PINs locally against hashes delivered at sync (salted, slow hash).
- After the offline window passes, the app goes **read-only** until it syncs. It never deletes unsynced data.

### 6.5 Security baseline
- HTTPS only; HSTS
- Argon2id for passwords and PINs
- Rate limiting on login, refresh, forgot, device-login (per IP and per account)
- Account lockout with backoff after repeated failures
- Input validated by Zod on every route
- No raw SQL string concatenation
- Secrets from environment only, never in the repo

---

## 7. Authorisation

Middleware chain on every protected route:
`authenticate → loadMembership → requirePermission('x.y') → requireStoreAccess(storeId) → handler`

- Tenant isolation is applied in the data-access layer, not left to each handler.
- A cashier's token is scoped to one store and one device. Cross-store reads are impossible by construction.
- Suspended businesses cannot write or push sync events. Owners retain access to subscription details and data export.
- Expired businesses have a 7-day grace period. After it ends, dashboard writes are blocked, owners retain export/subscription access, and sync accepts `sale.created` events so recorded sales are never lost; other pushed events are rejected.

> **DECISION D5: Expiry behaviour.**
> **Decided:** 7-day grace period after `valid_until`. After that, the app shows a banner, new sales still sync and are **never lost**, but dashboard edits are blocked until renewed. Never lock a merchant out of recording sales.

---

## 8. Sync service

### 8.1 Push (device → server)
`POST /api/v1/sync/push` (gzip supported)

```json
{
  "device_id": "uuid",
  "batch_id": "uuid",
  "events": [
    { "id": "uuid7", "type": "sale.created", "device_time": "ISO", "payload": {} }
  ]
}
```
Response:
```json
{
  "results": [ { "id": "uuid7", "status": "accepted|duplicate|flagged|rejected", "reason": "..." } ],
  "server_time": "ISO"
}
```

**Event types (MVP):** `sale.created`, `sale.voided`, `sale.refunded`, `stock.restocked`, `stock.damaged`, `stock.adjusted`, `stocktake.counted`, `ledger.repayment`, `customer.created`, `shift.opened`, `shift.closed`. Payload shapes are defined in `@oshowo/contracts` and mirrored in the mobile spec (section 6.2).

**Processing rules**
1. Batch size up to 50 events; each event processed in its **own transaction**. One bad event never blocks others.
2. Insert into `events` with `ON CONFLICT (id) DO NOTHING`. If conflict, return `duplicate` (success from the client's view).
3. Apply the event handler:
   - `sale.created` → insert sale, items, payment label, stock movements (one `sale` movement per item), ledger entry if `credit`.
   - Negative resulting stock → accept, set `flag = negative_stock`, create an alert.
   - Product deleted/unknown → accept, set `flag = deleted_product` (items keep their snapshots).
   - Price differs from current → accept, set `flag = price_mismatch` (informational).
   - `device_time` differs from server by more than 10 minutes (after applying offset) → `flag = clock_skew`.
4. Only structurally invalid events are `rejected`, stored with the error, visible in a dead-letter list for platform admin and surfaced in the Sync Monitor.
5. Authorise the event: the device must be `active`, belong to the token's store, and the user must hold the needed permission.

### 8.2 Pull (server → device)
`GET /api/v1/sync/pull?cursor=<seq>&limit=500`

```json
{
  "changes": [ { "table": "products", "op": "upsert|delete", "row": {}, "version": 12 } ],
  "next_cursor": 1542,
  "has_more": false,
  "server_time": "ISO"
}
```
- Cursor is a single global `change_log.seq`; the query filters on the device's `business_id` and `store_id IS NULL OR store_id = device.store_id`.
- **Commit-order rule (proven in SP-1.2):** sequence numbers are assigned at insert, but transactions commit in any order. A naive `seq > cursor` read can see seq 4 while seq 3 is still uncommitted, advance the device cursor to 4, and **lose seq 3 forever**. Every pull query must therefore also require `txid < pg_snapshot_xmin(pg_current_snapshot())`, so it only returns changes that no open transaction can still precede. Cost: a change becomes visible to pulls a moment after it commits, which is harmless.
- **Tables pulled:** `products`, `categories`, `stock_levels`, `customers`, `memberships` with each user's **effective permissions** and PIN hash, limited to staff who can use that store (never other stores' staff), `store settings`, `devices` (own status).
- Deletes arrive as tombstones (`op: delete`) and are retained for at least 90 days. A device whose cursor is older than the retention window must do a full resync (`410 Gone` with code `RESYNC_REQUIRED`).
- A scheduled retention worker prunes changes older than 90 days and persists each business's last pruned sequence so an empty log cannot hide a stale cursor.
- Own events are **not** echoed back; stock levels come back as server totals and the device adds its own unsynced movements locally.

### 8.3 Initial sync
`GET /api/v1/sync/snapshot/:table?page_token=...&limit=500`
Resumable, table by table, returning a `snapshot_cursor` at the end. The device then starts normal pulls from that cursor. Images are **not** part of sync; they are fetched lazily by URL.

### 8.4 Status and diagnostics
- `GET /api/v1/sync/status` returns last push/pull, pending count, and server clock.
- Devices report `pending_count`, `last_error`, `app_version`, `clock_offset_ms` with each push; stored in `device_sync_status` for the dashboard Sync Monitor.

### 8.5 Clock handling
Each response includes `server_time`. The device stores the offset and attaches a corrected time. The server never orders by `device_time`; it uses `received_at` and `change_log.seq`. Skew is recorded and flagged, not corrected silently.

### 8.6 Conflict rules (complete list)
| Case | Rule |
|---|---|
| Two devices sell the same item | No conflict; both movements are summed |
| Stock goes negative | Accept, flag, alert manager |
| Sale for deleted product | Accept, flag |
| Duplicate event ID | Return `duplicate`, no change |
| Reference data edited | Server wins; edits only through dashboard |
| Price changed while device offline | Sale keeps the price the device used; flagged as informational |
| Device locked while offline | Takes effect on next sync; pushes from a locked device are accepted for events created **before** lock time and quarantined after |

There is no manual conflict-resolution UI in the MVP.

> **DECISION D6: Build vs buy sync.** Planned **2-day evaluation** of PowerSync and ElectricSQL against this protocol before implementation. **Default:** build our own (protocol above is small), unless the evaluation shows a clear saving on the pull side.

---

## 9. Core API surface (v1)

| Area | Endpoints |
|---|---|
| Auth | see section 6.2 |
| Business | `GET/PATCH /business`, `GET /business/subscription`, `POST /business/export`, `GET /business/exports/:id`, `GET /business/exports/:id/download`, `POST /business/deletion-request` |
| Stores | `GET/POST /stores`, `GET/PATCH/DELETE /stores/:id` |
| Users | `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/invite`, `POST /users/:id/reset-pin` |
| Devices | `GET/POST /devices`, `POST /devices/:id/pairing-code`, `POST /devices/:id/lock`, `POST /devices/:id/unlock`, `POST /devices/:id/retire` |
| Catalogue | `GET/POST/PATCH/DELETE /products` (filter by `store_id`), `/categories`, `POST /products/import` (CSV, per store, supports `?dry_run=true`), `POST /products/copy-from-store`, `POST /products/bulk-price`, `POST /products/bulk-status` |
| Stock | `GET /stock`, `POST /stock/movements`, `POST /stock/movements/batch`, `GET /stock/movements`, `POST /stock/stocktake` (create or update draft), `POST /stock/stocktake/:id/confirm` |
| Sales | `GET /sales`, `GET /sales/:id`, `GET /sales/:id/receipt?format=pdf\|html`, `POST /sales/:id/void`, `POST /sales/:id/refund` |
| Customers | `GET/POST/PATCH /customers`, `GET /customers/:id/ledger`, `POST /customers/:id/repayments` |
| Reports | see section 10 |
| Sync | see section 8; plus `GET /sync/devices/:id` (history and dead letters) |
| Flags | `GET /flags`, `POST /flags/:id/dismiss` |
| Files | `POST /files/upload-url`, `POST /files/confirm` |
| Audit | `GET /audit`, `GET /audit/export` |
| Platform admin | `GET/POST /platform/businesses`, `PATCH /platform/businesses/:id/plan`, `GET /platform/dead-letters`, `GET /platform/deletion-requests`, `PATCH /platform/deletion-requests/:id` |

**Conventions**
- Lists: cursor pagination (`?cursor=&limit=`), filter and sort by query params.
- Errors: `{ "error": { "code": "STRING_CODE", "message": "...", "details": {} } }`; stable codes are part of contracts.
- Successful API mutations write actor, device, store, action, entity, status, and request IP to `audit_logs`; credential and request-body values are not copied into the log.
- Dashboard edits are subject to the same permission middleware as everything else.

---

## 10. Reporting

Plain SQL on indexed tables. No materialised views until a measured slowdown.

| Report | Endpoint | Notes |
|---|---|---|
| Sales summary | `GET /reports/sales-summary` | By day/week/month, store, payment label |
| Top products | `GET /reports/top-products` | By quantity or revenue |
| Sales by category | `GET /reports/sales-by-category` | |
| Stock report | `GET /reports/stock` | Levels, low-stock, negative-stock |
| Staff performance | `GET /reports/staff` | Count and value per cashier |
| Daily summary | `GET /reports/daily-summary?date=` | Sales, credit given, repayments, expected cash |
| Debtors | `GET /reports/debtors` | Customers with outstanding balance and age |
| Voids and refunds | `GET /reports/reversals` | |
| Device sync health | `GET /reports/sync-health` | Last sync, pending, errors |
| Export | `GET /reports/export?type=&format=csv\|pdf` | PDFKit for PDF and CSV attachment output |

**Definitions to lock down in code and tests**
- *Sales total* excludes voided sales and subtracts refunds.
- *Cash expected* = opening cash + cash sales + cash repayments − cash refunds.
- *Transfer/card* amounts always labelled "unverified".
- *Profit estimate* is future; requires `cost_price`.
- Business-day boundaries use the **store's timezone**, not UTC.

---

## 11. Files and email

### 11.1 Files (Backblaze B2)
- Client requests `POST /files/upload-url` → server returns a signed upload URL and `file_id`.
- Client uploads directly to B2, then calls `POST /files/confirm`.
- Allowed types: JPEG/PNG/WebP; max 2 MB. Clients **compress before upload** to save data.
- Receipts are **generated on demand** (PDF or HTML), not stored.
- Private bucket with signed read URLs, or public bucket for product images only.

### 11.2 Email (Mailjet)
Templates: `invite`, `password_reset`, `welcome`, `low_stock_alert`, `daily_report` (opt-in), `subscription_expiring`.
Sent from a queue table in Postgres (`email_outbox`) with retry, so a Mailjet failure never breaks an API call.

---

## 12. Subscriptions (manual for now)

- `businesses.plan` (`trial`, `basic`, `pro`), `valid_until`, `status`.
- Platform admin updates these through `/platform/*` endpoints.
- Plan limits (stores, devices, users) enforced in one `enforcePlanLimit()` function.
- Owner sees plan and expiry in the dashboard; automated reminders by email at 14, 7 and 1 days.
- **Seam for the future:** an `invoices` table and payment gateway integration can be added behind a `BillingService` interface without changing business logic.

---

## 13. Operations

| Area | Requirement |
|---|---|
| Hosting | **DECISION D7** below |
| Backups | Daily automated Postgres backups, 30-day retention, point-in-time recovery enabled, **restore tested monthly** |
| Targets | RPO ≤ 15 minutes, RTO ≤ 4 hours |
| Monitoring | Uptime check, error tracking, p95 latency, sync success rate, queue depth, DB size |
| Alerts | API error rate, failing sync rate, backup failure, stock drift job failure |
| CI/CD | GitHub Actions: lint, typecheck, unit, integration, migration dry-run, deploy |
| Data protection | NDPA-aware: data processing notice, export-my-data and delete-business flows, access logging |

> **DECISION D7: Hosting and region.**
> **Default:** a paid managed Postgres plus a small always-on API instance (no free tier; free tiers sleep and drop sync). Prefer a **European region** (lowest typical latency to Lagos among common options) unless data residency advice says otherwise. Please confirm budget range.

### 13.1 Non-functional targets
- Push of 50 events: p95 < 1.5 s server-side
- Pull page of 500 rows: p95 < 1 s
- Payload target for a typical day of sync for one small store: < 200 KB (gzip)
- Supports 500 businesses / 2,000 devices on a single modest instance and database
- Catalogue size target: 20,000 products per business

---

## 14. Testing strategy

1. **Unit tests:** permission map, money/rounding, report definitions.
2. **Integration tests** (real Postgres): every sync scenario below, tenant isolation, auth flows.
3. **Tenant isolation test:** automated test that a token from business A cannot read or write any row of business B across every endpoint.
4. **Sync scenario suite** (blocks release):
   1. Two offline devices sell the last unit → stock −1, flagged, both sales intact
   2. Same batch pushed 5 times → no duplicates
   3. Device clock 3 hours wrong → ordering correct, skew flagged
   4. Admin deletes product while device sells it offline → sale accepted, flagged, tombstone delivered
   5. Initial sync interrupted mid-way → resumes
   6. Locked device pushes old and new events → old accepted, new quarantined
   7. Stock drift job detects a manually corrupted `stock_levels`
5. **Load test:** simulate 500 devices pushing once per minute.

---

## 15. Migration from the existing build

**Known:** Express + TypeScript + node-pg-migrate. Auth, CRUD and a basic sync exist. **Only test data exists, so there is nothing to preserve.**

**Plan**
| Existing part | Action |
|---|---|
| Database | **Start clean.** Write a new baseline migration set for the schema in section 5 and retire the old migrations (archive them in a `legacy/` branch or tag). No data-migration script. Reset staging and any dev databases. |
| Auth | **Audit, then adapt.** Check against section 6: refresh rotation and reuse detection, asymmetric signing with `kid`, Argon2id, rate limits, device pairing and PIN login. Keep what passes, patch what does not. |
| CRUD (users, stores, products, etc.) | **Keep the route and controller structure; rewrite the data layer** onto the new schema (tenancy, per-store catalogue, soft deletes, integer minor units, permission middleware, audit writes). |
| Basic sync | **Delete and replace.** The state-based, last-write-wins model cannot be patched into events plus movements. Because only test data and test devices exist, there is **no legacy compatibility period**: the old endpoints go when `/api/v1/sync` lands. |
| Test devices | Re-pair them after the reset. |

**Order:** keep only the clean baseline migration, then Kysely setup and codegen, then adapt auth, then CRUD on the new schema, then new sync.

---|---|
| Auth | **Audit, then adapt.** Check against section 6: refresh rotation and reuse detection, asymmetric signing with `kid`, Argon2id, rate limits, device pairing and PIN login. Keep what passes, patch what does not. |
| CRUD (users, stores, products, etc.) | **Keep and refactor** to the new schema: add `business_id` tenancy, per-store catalogue, soft deletes, money as integer minor units, permission middleware, audit writes. |
| Basic sync | **Replace.** The old model (state-based, last-write-wins) cannot be patched into events plus movements. There is no legacy compatibility route; use `/api/v1/sync`. |
| Data | Write one idempotent migration script: old tables to new schema, sales to events, stock quantity to one opening `adjustment` movement per product. If only test data exists, start clean. |

**Order:** schema migrations first (additive where possible), then adapt CRUD, then build new sync on `/v1`.

---

## 16. Build order (server)

| Step | Deliverable | Done when |
|---|---|---|
| S1 | Install `@oshowo/contracts`, archive old migrations, baseline schema, Kysely codegen, CI, config, logging, error format | Health endpoint deployed to staging on a clean database |
| S2 | Business, users, memberships, auth, refresh rotation | Auth tests pass, tenant isolation test in place |
| S3 | Stores, devices, pairing, RBAC middleware | Device can pair and log in |
| S4 | Catalogue, categories, store settings, CSV import | Dashboard can manage products |
| S5 | Stock movements and levels, stocktake | Levels equal sum of movements; drift job passes |
| S6 | **Sync spike → sync service** (push, pull, snapshot) | All 7 sync scenarios pass |
| S7 | Sales reversals, customers and ledger, shifts | Credit sales and repayments reconcile |
| S8 | Reports and exports | Reports match hand-calculated fixtures |
| S9 | Files, email outbox, audit log, subscription controls | End-to-end invite and reset emails work |
| S10 | Hardening: rate limits, backups restore test, load test | Targets in 13.1 met |

S1 to S5 unblocks the Store Owner Dashboard. S6 unblocks the mobile app.

---

## 17. Decision register

| ID | Decision | Default | Status |
|---|---|---|---|
| D1 | DB access layer | `pg` + Kysely, node-pg-migrate kept | **Decided** |
| D2 | Catalogue shared per business or per store | **Per store** (copy-from-store tool added) | **Decided** |
| D3 | Role list | Five roles in 4.2 (owner, manager, cashier, stock_clerk, viewer) | Open |
| D3b | Per-user permission overrides | **Keep** (grant/revoke on top of role defaults, owner-only to change) | **Decided** |
| C1 | Category structure | **One category per product**, no hierarchy | **Decided** |
| D4 | Login identifier | Username or phone + password; PIN for cashiers on paired devices | **Decided** |
| D5 | Expiry behaviour | 7-day grace; never block recording sales | **Decided** |
| D6 | Build vs buy sync | Build, after 2-day evaluation | Open |
| D7 | Hosting and region | Paid managed Postgres + always-on API, EU region | Open |
| E1 | What already exists in the server | Express, TS, node-pg-migrate; auth, CRUD, basic sync; test data only | **Answered** |
