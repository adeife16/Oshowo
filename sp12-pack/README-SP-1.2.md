# SP-1.2: Baseline schema for the Oshowo server

Four migrations in your existing style (ES modules, tabs, `pgm.*`), plus three scripts.
Tested against PostgreSQL 16 with node-pg-migrate 8: all migrations apply, all 41 schema checks pass,
all four roll back to zero tables and re-apply cleanly.

## Install (in your Server repo, on a new branch)

```bash
cd ~/Desktop/projects/Oshowo/Server
git checkout -b overhaul/baseline-schema

# 1. Archive the old migrations (history stays in git, but the tool no longer sees them)
mkdir migrations-legacy
git mv migrations/*.js migrations-legacy/

# 2. Copy in the new files from this zip
cp <unzipped>/migrations/*.js migrations/
mkdir -p scripts && cp <unzipped>/scripts/*.mjs scripts/
```

Add these to `scripts` in `package.json` (keep your existing ones):

```json
"migrate:down": "node-pg-migrate down",
"db:reset": "node scripts/db-reset.mjs && node-pg-migrate up",
"db:verify": "node scripts/verify-schema.mjs"
```

## Run

```bash
npm run db:reset     # wipes the LOCAL database and applies the 4 baseline migrations
npm run db:verify    # expect: "All checks passed." (41 checks)
```

**Do not run `npm run migrate` on your existing dev database.** It has the old migrations recorded and
node-pg-migrate will refuse (or worse, mix schemas). Use `db:reset` once. `db:reset` refuses to run when
`NODE_ENV=production` or when the database host is not local (add `--force-remote` only for a throwaway
staging database).

Then test the rollback yourself:

```bash
npm run migrate:down && npm run migrate:down && npm run migrate:down && npm run migrate:down
npm run migrate && npm run db:verify
```

Optional proof of the pull-cursor hazard (explained in the server spec section 8.2):

```bash
node scripts/prove-commit-order.mjs
```

## What will break until the CRUD rewrite

- `npm run seed` (`seeds/seed.js`) refers to old tables. Do not run it. It is rewritten in server step S2.
- Every route that touches the old tables. That is expected: the data layer is being rewritten onto this schema.
- Anything using the `uuid-ossp` extension. New tables use the built-in `gen_random_uuid()` (PostgreSQL 13+).

## Old schema to new schema

| Old | New |
|---|---|
| `stores` (top level) | `businesses` > `stores` |
| `countries`, `currencies` | Dropped. `businesses.currency` is a 3-letter code |
| `roles`, `permissions`, `role_permissions`, `user_roles` | `memberships.role` plus the static role defaults in `@oshowo/contracts` |
| `user_permissions` (grant/revoke) | `membership_permission_overrides` (grant/revoke per membership). Effective permissions come from `effectivePermissions()` in `@oshowo/contracts` |
| `store_users` | `memberships` + `membership_stores` |
| `tokens` | `refresh_tokens` (rotating, per family) and `password_resets` |
| `devices` (bound to a user) | `devices` (bound to a store) + `device_pairing_codes` |
| `product_categories` + `product_category_links` | `categories` (flat, one category per product) |
| `products.selling_price numeric(12,2)` | `products.price bigint` (kobo) |
| `products.tax_percentage`, `track_quantity`, `image_url` | `tax_rate`, `track_stock`, `image_file_id` (B2 key in `files`) |
| `inventory` + `inventory_logs` | `stock_levels` (cache) + `stock_movements` (truth) |
| `transactions`, `transaction_items`, `transaction_payments` | `sales`, `sale_items`, `payments` |
| `sync_logs` | `events` + `device_sync_status` |
| `activity_logs` | `audit_logs` |
| `store_daily_kpis`, `store_daily_payment_stats`, `store_daily_product_stats` | Dropped. Reports query `sales` directly until measured slowness |
| `users.email NOT NULL`, `phone_number` | `email` optional, `phone`; login by username or phone |

## Things the CRUD rewrite must remember

1. **Money is `bigint` kobo.** node-postgres returns `bigint` as a string. At startup:
   `pg.types.setTypeParser(20, Number)` (safe: kobo totals stay far below 2^53).
2. Event-origin rows (`sales`, `customers`, `customer_ledger`, `sale_reversals`, `shifts`, `events`) take their
   `id` from the device (UUIDv7) and have no default.
3. Stock changes must go through `stock_movements` and update `stock_levels` in the same transaction.
   Never write a quantity directly.
4. Every pull query needs `txid < pg_snapshot_xmin(pg_current_snapshot())` (see `prove-commit-order.mjs`).
5. The `change_log` triggers that feed pulls are **not** in this baseline. They arrive in SP-3.1.
