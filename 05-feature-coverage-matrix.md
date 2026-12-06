# Oshowo Feature Traceability Matrix

**Status:** Draft 1 for review
**Purpose:** every feature in the original project summary, mapped to what the specifications now say, which phase it ships in, and which build step delivers it. If a feature is not in this file, it has not been considered.
**Source documents:** `Oshowo_Project_Summary.pdf` (original), `01-oshowo-server-spec.md`, `02-store-owner-dashboard-spec.md`, `03-mobile-pos-spec.md`, `04-sync-spike-plan.md`

---

## 1. How to read this file

| Status | Meaning |
|---|---|
| **MVP** | In the first release and the trader pilot |
| **MVP (changed)** | In the MVP, but implemented differently from the original summary (reason given in the row) |
| **MVP (partial)** / **(basic)** / **(open)** | In the MVP with a stated limit, or waiting on an open decision |
| **Phase 2** | After the pilot, ordered by pilot feedback (see section 4) |
| **Later** | Possible, with no commitment |
| **Deferred** | Postponed by your decision (desktop POS) |
| **Dropped** | Removed on purpose; the reason is in the row |

Step codes: `S` = server, `D` = dashboard, `M` = mobile, `SP` = sync spike. They match the build-order tables in each spec.

---

## 2. Summary

**128 features tracked.**

| Status | Count |
|---|---|
| MVP | 98 |
| Phase 2 | 14 |
| Later | 8 |
| Deferred | 1 |
| Dropped | 7 |

Of the 98 MVP features, **14 are implemented differently from the original summary** on purpose.

**Gaps closed in this round:** notifications and alerts (J1–J5), scheduled report emails (I12), store comparison (I9).

---

## 3. The matrix

### A. Product and platform

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| A1 | Offline-first operation, 100% usable without internet | §1, 5.1 | MVP | Encrypted local SQLite (WAL). Every action writes locally in one transaction first; sync runs afterwards | Mobile §4, §6.1–6.3 | M-A, M-D |
| A2 | Multi-store management from one dashboard | §1, 3.1 | MVP | Business > Stores > Devices; store switcher; per-store data and permissions | Server §4.1; Dash §4, §5.12 | S2–S3, D1–D2 |
| A3 | Multi-tenant data isolation | §12.1 | MVP | `business_id` on every tenant row; scoped data layer; automated cross-tenant isolation test | Server §4.1, §14 | S2 |
| A4 | SaaS subscriptions (recurring revenue) | §1 | MVP (changed) | Manual: `plan`, `status`, `valid_until`, plan limits set by platform admin. Selling is never blocked | Server §7, §12; Dash §5.12, §11 | S9, D9 |
| A5 | Automated subscription billing and payment collection | §1 (implied) | Later | `BillingService` seam only; payments are labels today | Server §1.3, §12 | — |
| A6 | Platform owner (Super Admin) tools | §3.1, 4.2 | MVP (changed) | `users.is_platform_admin` flag; `/platform` area inside the dashboard app; every action needs a reason and is audited | Dash §11; Server §9 | D9 |
| A7 | Onboard 100+ businesses in 3 to 6 months | §1 | MVP | Self-registration, onboarding checklist, CSV import, copy-from-store, device pairing | Dash §5.1–5.2, §5.5 | D1, D3, D8 |
| A8 | 95% POS uptime target | §1 | MVP (changed) | An offline POS is up by design. Measured instead as sync success rate, crash-free sessions and time-to-sync. Numeric targets still to be set | Mobile §10; Server §13 | M-J |
| A9 | Desktop POS (Electron) | §3.3, 8 | Deferred | Out of scope until further notice. `@oshowo/sync-core` and `contracts` stay reusable | Mobile §14 | — |

### B. Authentication, users and permissions

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| B1 | JWT access and refresh tokens | §4.1, 11.1–11.2 | MVP | 15-minute signed access token with key id; opaque refresh token, rotated on every use, family revoked on reuse | Server §6.1 | S2 |
| B2 | Login, logout, refresh, session control | §4.1, 11.2 | MVP | `/auth/login`, `/refresh`, `/logout`; sign out of all devices | Server §6.2; Dash §5.1, §7.5 | S2, D1 |
| B3 | Login identifier | §4.1 | MVP (changed) | Username or phone + password; email optional; PIN on paired devices | Server §5.1, §6.2 | S2 |
| B4 | Password reset by email | §4.5 | MVP | Single-use hashed token, 30 minutes, queued Mailjet email; users without email are reset by owner or manager | Server §6.2, §11.2; Dash §5.1 | S2, S9 |
| B5 | Roles (Super Admin, Store Admin, Cashier, Inventory Staff, Auditor, Accountant, Viewer) | §4.2, 11.3 | MVP (changed) | Five business roles: owner, manager, cashier, stock clerk, viewer (auditor and accountant merged into viewer) | Server §4.2 | S2 |
| B6 | Permission matrix and permissions table | §4.3, 11.4 | MVP (changed) | Static role defaults in code plus per-user grant/revoke overrides (`membership_permission_overrides`); one shared `effectivePermissions` function; owner never restricted; only an owner edits overrides | Server §4.2, §5.1; Dash §5.9 | S3, D2 |
| B7 | Backend guards (auth, role, permission, store access) | §11.6 | MVP | Middleware chain on every route; tenant scope applied in the data layer | Server §7 | S3 |
| B8 | Frontend guards and conditional rendering | §11.6–11.7 | MVP | UI hides what the shared permission map denies; server stays the authority | Dash §3.2, §4 | D1 |
| B9 | Device binding | §4.4, 11.5 | MVP (changed) | Device belongs to one store; manager creates it and gets a 15-minute pairing code; device token issued on pairing | Server §6.3; Dash §5.9; Mobile §5.1 | S3, M-B |
| B10 | Offline authentication | §8.1 ("JWT issued offline") | MVP (changed) | Tokens cannot be issued offline. Staff PIN hashes are synced and checked locally; maximum offline window (default 7 days) then read-only | Server §6.4; Mobile §5.2–5.3 | M-C |
| B11 | Lock or deactivate a lost or stolen device | §7.3.6 | MVP | Status `locked` or `retired`; enforced at the device's next sync (documented limit); unsynced events kept | Server §6.3, §8.6; Dash §5.9 | S3, S6 |
| B12 | Rate limiting on auth routes | §4.6, 11.8 | MVP | Per IP and per account on login, refresh, forgot, device-login; lockout with backoff | Server §6.5 | S2, S10 |
| B13 | Password and PIN hashing | §4.6 | MVP | Argon2id planned for passwords; PIN hash algorithm must be verifiable on a phone, chosen in M-C | Server §6.5; Mobile §5.2 | S2, M-C |
| B14 | Create, invite, enable and disable users; assign role per store | §3.1, 7.3.5 | MVP | Invite email or temporary credentials shown once; managers limited to cashiers and stock clerks of their stores | Dash §5.9 | D2 |
| B15 | Quick PIN login for cashiers | §8.7, 9.2 | MVP | Local PIN check, auto-lock, quick user switch, lockout after failed attempts | Mobile §5.2 | M-C |
| B16 | Audit trail of sensitive actions | §3.1, 11.9 | MVP | `audit_logs` written by every mutating endpoint; owner-only viewer with filters and CSV export | Server §5.5, §9; Dash §5.11 | S9, D8 |
| B17 | Device fingerprinting | §4.6 | Dropped | Replaced by pairing code plus device token | Server §6.3 | — |
| B18 | Multi-factor authentication | §4.6 | Later | Not in MVP | Server §1.2 | — |
| B19 | Biometric login | §9.7 | Later | Not in MVP | Mobile §1.1 | — |

### C. Stores and devices

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| C1 | Store create, edit, deactivate; logo, address, phone, timezone | §3.1, 7.3.3 | MVP | `stores` with soft delete; logo stored in B2 | Dash §5.12; Server §5.1 | S3, D2 |
| C2 | Store settings: currency, tax rate, receipt text, offline window, stale threshold, opening-cash prompt | §3.1, 7.3.3, 7.3.12 | MVP | `stores.settings` JSON and business-level defaults | Server §5.5a; Dash §5.12 | S3, D2 |
| C3 | Store operating hours | §3.1 | Phase 2 | Not specified; low value until requested | — | — |
| C4 | Device register, last sync, lock, health | §7.3.6 | MVP | Device list with status, version, last sync, pending count; pairing code flow | Dash §5.9; Server §5.1 | S3, D2 |
| C5 | Default currency, tax, language | §7.3.12 | MVP (partial) | Currency and tax in MVP; interface language is English first, local languages after the pilot | Dash §7.3; Mobile §8 | D2, M-L |

### D. Catalogue and stock

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| D1 | Product create, edit, delete (name, SKU, price, description, image) | §3.1, 7.3.4 | MVP | Per-store catalogue, soft delete, unique SKU and barcode per store | Server §4.3, §5.2; Dash §5.5 | S4, D3 |
| D2 | Product categories | §3.1 | MVP (changed) | Flat categories, one per product (hierarchy dropped) | Server §5.2; Dash §5.5 | S4, D3 |
| D3 | Barcode support | §8.2, 9.2 | MVP | Barcode field; camera scanning on the phone; scan fields on the dashboard | Server §5.2; Mobile §7.2, §7.6 | S4, M-D |
| D4 | Bulk upload (CSV) | §7.3.4 | MVP | Template, dry-run validation with row errors, chunked import, opening stock as an adjustment | Dash §5.5.1; Server §9 | S4, D3 |
| D5 | Copy catalogue between stores | (new) | MVP | `POST /products/copy-from-store`, stock reset option | Dash §5.5.2; Server §4.3 | S4, D3 |
| D6 | Central stock view across stores | §3.1 | MVP | Stock levels per store with an All-stores read-only view | Dash §5.6 | S5, D4 |
| D7 | Stock adjustments: restock, damage, correction, bulk | §3.2 | MVP | Append-only `stock_movements`; `stock_levels` is a cache; restock batch endpoint | Server §5.2; Dash §5.6; Mobile §7.6 | S5, D4, M-F |
| D8 | Stock movement history | §7.3.4 | MVP | Filterable movement list showing device, user or dashboard as source | Dash §5.6 | S5, D4 |
| D9 | Low-stock alerts and reorder levels | §3.1, 7.3.2 | MVP | `stockAlertState` drives low, out and negative alerts per product | Server §10.1 | S8b, D8b |
| D10 | Stocktake | (new) | MVP | Draft counts across days, review of differences, confirm creates adjustments | Dash §5.6; Mobile §7.6; Server §5.5a | S5, D4, M-F |
| D11 | Negative stock (selling more than recorded) | (new) | MVP | Never block a sale; stock may go below zero; flagged and alerted | Server §8.6; Mobile §7.2 | S6 |
| D12 | Opening and closing stock in the daily summary | §8.2 | Phase 2 | Computable from movements; not yet in the daily summary | — | — |
| D13 | Inventory turnover report | §7.3.8 | Phase 2 | Needs cost price coverage and enough history | — | — |
| D14 | Stock transfers between stores | (implied by multi-store) | Phase 2 | Needs linked products across per-store catalogues | Server §4.3 | — |
| D15 | Suppliers and purchase orders | §12.5 | Phase 2 | `suppliers` table not created | Server §1.2 | — |

### E. Selling (POS)

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| E1 | Sales: add items, totals, complete sale | §3.4, 8.2, 9.2 | MVP | One atomic local transaction: sale, items, stock movements, ledger entry, outbox event | Mobile §6.3, §7.2–7.3 | M-D |
| E2 | Product lookup by name or SKU | §3.3 | MVP | Indexed local search, under 150 ms for 20,000 products | Mobile §7.2, §9 | M-D |
| E3 | Discounts and taxes | §8.2, 9.2 | MVP | Line and cart discounts (permission and cap), per-product tax rate | Mobile §7.2–7.3; Server §5.3 | M-D |
| E4 | Payment methods: cash, card, transfer | §8.2, 9.2 | MVP (changed) | Recorded as unverified labels; cash shows amount received and change | Server §1.3; Mobile §7.3 | M-D |
| E5 | Payment gateways, transfer verification, terminal reconciliation | §6.2 (payments) | Later | `payments` table is the seam; `verified` stays false | Server §1.3 | — |
| E6 | Hold and resume carts | §9.2 | MVP | `held_carts` table, several per user | Mobile §6.1, §7.2 | M-D |
| E7 | Custom (uncatalogued) item | (new) | MVP | Sale item without product reference | Mobile §7.2; Server §5.3 | M-D |
| E8 | Customer name and phone on a sale | §9.2 | MVP | Pick or quick-create a customer at checkout | Mobile §7.3 | M-G |
| E9 | Void and refund | §13.2 | MVP | Managers and owners on the phone or dashboard; cashiers send a request; reason required; one void per sale | Mobile §7.5; Dash §5.4; Server §5.3 | S7, M-H, D5 |
| E10 | Shifts, opening cash, cash count | §8.2 | MVP | Shift events; expected versus counted difference | Mobile §7.5; Server §5.3, §10 | S7, M-H |
| E11 | Daily summary and closing report | §8.2, 13.2 | MVP | Local summary on the phone; server daily summary report | Mobile §7.5; Server §10 | M-H, S8 |
| E12 | Sales recorded per cashier and device | §8.2 | MVP | `user_id` and `device_id` on every sale | Server §5.3 | S6 |
| E13 | Pricing rules and promotions | §10.2 (configurations) | Phase 2 | Only per-product price, tax and discounts exist | — | — |
| E14 | Wholesale price tiers | (distributor segment) | Phase 2 | Not designed | — | — |

### F. Customers and credit

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| F1 | Customer records | §6.2, 12.5 | MVP | Business-level customers (a debtor's balance is the same in every store) | Server §5.3; Dash §5.7 | S7, D5 |
| F2 | Credit sales, repayments, customer balance | (new; critical for traders) | MVP | Append-only `customer_ledger`; balance is always the sum; works offline | Server §5.3; Mobile §7.3, §7.7; Dash §5.7 | S7, M-G, D5 |
| F3 | Debtors report and overdue alerts | (new) | MVP | Balances with age; `debtor_overdue` alert after 30 days; copy-reminder helper | Server §10, §10.1; Dash §5.7 | S8, S8b |
| F4 | Customer report (sales by customer, repeat buyers) | §13.2 | Phase 2 | Ledger and sales data exist; report not designed | — | — |
| F5 | Loyalty programs | §6.2 | Later | Not designed | Mobile §1.1 | — |

### G. Receipts, invoices and printing

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| G1 | Printable and digital receipts | §3.3, 9.2 | MVP | Generated on demand from stored sales; header and footer from store settings | Mobile §7.4; Server §9 | M-E |
| G2 | Thermal printing | §8.5, 9.5 | MVP (partial) | Bluetooth ESC/POS, 58 and 80 mm, on the phone. USB and Wi-Fi printers belong to the desktop POS | Mobile §7.4, §3.2 | M-E |
| G3 | Fallback when no printer: PDF, image or share | §8.5, 9.5 | MVP | Share sheet (for example WhatsApp) | Mobile §7.4 | M-E |
| G4 | Reprint and view receipts | §7.3.7 | MVP | From Today (phone) and sale detail (dashboard); reprints are marked COPY | Mobile §7.4–7.5; Dash §5.4 | M-E, D5 |
| G5 | Store logo and optional QR code on receipt | §9.5 | MVP | Cached logo; QR is a store setting | Mobile §7.4 | M-E |
| G6 | Store every receipt PDF in cloud storage | §2.2, 6.6 | Dropped | Generated on demand instead; saves cost and bandwidth | Server §11.1 | — |
| G7 | Formal invoices (itemised, exportable PDF) | §3.1, 3.2 | Phase 2 | Receipts and exports exist; invoices as a distinct document for wholesale are not designed | — | — |
| G8 | SMS receipts | §9.2 | Later | Not in MVP | Mobile §1.1 | — |

### H. Sync

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| H1 | Two-way sync (sales up; catalogue, stock, staff, settings down) | §5, 10 | MVP (changed) | Idempotent event push; cursor pull with tombstones; resumable first snapshot | Server §8.1–8.3 | S6 |
| H2 | Conflict handling | §5.4, 10.5 | MVP (changed) | Designed out: events never conflict, reference data is server-wins, stock is derived from movements | Server §8.6 | S6 |
| H3 | Idempotency, duplicate protection, retries | §5.8 | MVP | UUIDv7 event ids, insert-once, exponential backoff with jitter | Server §8.1; Mobile §6.4 | S6, M-A |
| H4 | Clock trust | (new) | MVP | Server-assigned ordering; offset recorded; skew flagged, never rejected | Server §8.5 | S6 |
| H5 | Never lose a real sale | (new) | MVP | Accept and flag instead of rejecting; dead-letter list for malformed events | Server §8.1 | S6 |
| H6 | Pull cursor safety | (new) | MVP | `txid` filter so a device never skips an uncommitted lower sequence | Server §8.2; Spike scenario 21 | SP-3.1, S6 |
| H7 | Sync status per device, sync logs, Sync Monitor | §5.5, 7.3.9 | MVP | `device_sync_status`, `events`, dead letters; Monitor and flagged-items screens | Server §8.4; Dash §5.10 | S6, D7 |
| H8 | Manual "sync now" and automatic triggers | §5.9 | MVP (changed) | Triggers on foreground, connectivity change, after sales, every 15 minutes, background task | Mobile §6.4, §7.8 | M-I |
| H9 | Real-time sync every few seconds | §5.9 | Dropped | Replaced by the triggers above; saves battery and data | Mobile §6.4 | — |
| H10 | Redis queue for sync processing | §10.6 | Dropped | Plain Postgres handles the target load | Server §1.2 | — |
| H11 | Manual conflict-resolution screen and `/sync/resolve` | §5.7, 7.3.9 | Dropped | No conflicts exist to resolve by design | Server §8.6 | — |
| H12 | Local backup and export of the device database | §6.7 | MVP (partial) | Unsynced events are kept and exportable for retired devices; full database export is later | Mobile §5.3, §10 | M-I |

### I. Reports and analytics

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| I1 | Sales summary (day, week, month) | §13.2 | MVP | SQL on indexed `sales`; store timezone day boundaries | Server §10; Dash §5.8 | S8, D6 |
| I2 | Top-selling products | §13.2 | MVP | By quantity or revenue | Server §10; Dash §5.8 | S8, D6 |
| I3 | Sales by category | §13.2 | MVP | Breakdown of sales by product category | Server §10; Dash §5.8 | S8, D6 |
| I4 | Inventory report | §13.2 | MVP | Levels, low, negative; stock value where cost price exists | Dash §5.8 | S8, D6 |
| I5 | Staff performance | §13.2 | MVP | Sales count and value per cashier, voids | Dash §5.8 | S8, D6 |
| I6 | Payment report | §13.2 | MVP | Totals by label; card and transfer marked unverified | Dash §5.8 | S8, D6 |
| I7 | Refunds and voids report | §13.2 | MVP | Who, when, why, amount | Dash §5.8 | S8, D6 |
| I8 | Device sync health report | §13.2 | MVP | Last sync, pending, errors | Server §10; Dash §5.10 | S8, D7 |
| I9 | Store rankings | §3.1 | MVP | Store comparison report: sales, transactions, average basket, change versus previous period | Server §10.3; Dash §5.8 | S8, D6 |
| I10 | Charts and KPI tiles; home dashboard | §7.3.2, 13.7 | MVP | Recharts, lazy-loaded; Home driven by reports and alerts | Dash §5.3, §5.8 | D6 |
| I11 | PDF and CSV exports | §7.3.7, 13.3 | MVP | PDFKit and csv-stringify; basic branding (business name and logo) | Server §10; Dash §5.8 | S8, D6 |
| I12 | Scheduled daily and weekly email reports (opt-in) | §13.3, 13.8 | MVP | `report_subscriptions`, 15-minute cron tick, idempotent `report_deliveries`, Mailjet via outbox, unsubscribe link | Server §10.2; Dash §5.13 | S8c, D8b |
| I13 | Audit report download | §13.9 | MVP | Audit log CSV export with filters | Dash §5.11 | D8 |
| I14 | Profit and loss, profitability estimate | §3.1, 7.3.8, 13.2 | Phase 2 | Needs recorded expenses and reliable cost prices first | Server §1.2 | — |
| I15 | Tax report | §7.3.8, 13.2 | Phase 2 | Per-sale tax is stored; report not designed | — | — |
| I16 | Pattern-based anomaly detection | §13.1 | Later | MVP uses explicit flags and alerts instead | Server §10.1 | — |
| I17 | Precomputed report tables and materialised views | §13.4 | Dropped | Plain queries until a measured slowdown | Server §10 | — |

### J. Notifications and alerts

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| J1 | In-app alerts bell and notification centre | §3.1 (alerts) | MVP | `notifications` with dedupe, per-user read state, store-scoped visibility | Server §10.1; Dash §5.13 | S8b, D8b |
| J2 | Low-stock, out-of-stock and negative-stock alerts | §3.1, 7.3.2 | MVP | Raised in the sync transaction; auto-resolve on restock | Server §10.1 | S8b |
| J3 | Alerts for flagged sales, rejected events, stale devices, overdue debtors, subscription expiry | (new) | MVP | In-transaction triggers plus scheduled sweeps (15 min and daily) | Server §10.1 | S8b |
| J4 | Email alerts to admins | §2.2 | MVP (changed) | Immediate email only for subscription warnings; everything else through the opt-in report digest | Server §10.1–10.2 | S8b, S8c |
| J5 | Alert preferences per user | (new) | MVP | `notification_preferences` over code defaults | Dash §5.13 | D8b |
| J6 | Push notifications to phones | (new) | Later | Not in MVP | Server §1.2 | — |

### K. Files, email, operations and compliance

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| K1 | Product images and logos in cloud storage | §2.2, 6.6 | MVP | Backblaze B2 via signed upload; only the key is stored; client compresses before upload | Server §11.1 | S9 |
| K2 | Transactional email: invites, resets, alerts | §2.2, 4.5 | MVP | Mailjet templates sent from an outbox with retry | Server §11.2 | S9 |
| K3 | Email address verification | §2.2 ("user verification") | Phase 2 | Email is optional; verification not designed | — | — |
| K4 | Backups and recovery | §6.7 | MVP | Daily backups, point-in-time recovery, monthly restore test; RPO 15 min, RTO 4 h | Server §13 | S10 |
| K5 | Environments, CI/CD, tests before release | §2.5 | MVP | dev, staging, production; GitHub Actions; migration dry run | Server §3.2, §13 | S1 |
| K6 | Hosting | §2.6 | MVP (open) | Decision D7 still open (paid always-on API and managed Postgres, European region) | Server §13 | S1 |
| K7 | Monitoring and error tracking | (new) | MVP | Structured logs with request id, Sentry, uptime and sync-rate alerts | Server §13; Mobile §10 | S1, M-J |
| K8 | Data protection (NDPA): export and delete business data | (new) | MVP | Export bundle and deletion request flows | Server §13; Dash §5.12 | S9, D8 |
| K9 | App distribution | §2.6 | MVP | Play Store plus direct APK, staged rollout, minimum-version gate | Mobile §11 | M-K |
| K10 | Dark and light themes; responsive dashboard | §7.4 | MVP | Tailwind class toggling; phone-first layouts | Dash §7 | D1 |
| K11 | Local languages (Pidgin, Yoruba, Hausa, Igbo) | §1 (low literacy) | Phase 2 | Interface text is i18n-ready; translations staged after the pilot | Mobile §8, §15 | M-L |
| K12 | Dashboard media manager | §7.3.11 | Dropped | Uploads happen where files are used | — | — |
| K13 | Onboarding checklist | (new) | MVP | Derived from real data, so it cannot go stale | Dash §5.2 | D8 |

### L. User segments

| ID | Feature | Original | Status | How it is implemented | Specified in | Build step |
|---|---|---|---|---|---|---|
| L1 | Informal merchants and market vendors | §1 | MVP | Mobile POS, offline, credit sales and repayments, low-literacy UI | Mobile §7–8 | M-D to M-G |
| L2 | Small to mid-size retailers | §1 | MVP | Full MVP feature set | — | — |
| L3 | Multi-store operators | §1 | MVP | Business with several stores, store switcher, store comparison | Server §4.1; Dash §4, §5.8 | S2, D6 |
| L4 | Distributors and wholesalers | §1 | Phase 2 | Needs price tiers, invoices, suppliers (rows E14, G7, D15) | — | — |
| L5 | Field sales and mobile merchants | §1 | MVP (basic) | Offline mobile selling works anywhere; van or route stock features are not designed | Mobile §7 | M-D |

---

## 4. What comes after the pilot (Phase 2 order)

Recorded so the MVP does not grow, and so nothing is forgotten. Final order follows what pilot traders ask for.

| Group | Features | Why this order |
|---|---|---|
| 2A: Money insight | Expenses, profit and loss, inventory turnover, tax report, customer report, opening and closing stock (I14, I15, D12, D13, F4) | Needs expenses and trustworthy cost prices first; valuable to every owner |
| 2B: Wholesale | Price tiers, formal invoices, suppliers and purchase orders, store transfers (E14, G7, D15, D14) | Needed for the distributor segment; larger design work |
| 2C: Polish | Pricing rules and promotions, operating hours, email verification, local-language packs, full device database export (E13, C3, K3, K11, H12) | Quality-of-life items; local languages start earlier if pilot feedback demands it |

**Deferred by decision:** the desktop POS (A9). **Later, no commitment:** payment gateways, automated billing, MFA, biometrics, loyalty, SMS receipts, push notifications, anomaly detection, iOS.

---

## 5. Changed or removed on purpose

These are the places where the specs deliberately differ from the original summary. They are the ones to review if anything surprises you.

| Original | Now | Reason |
|---|---|---|
| Last-write-wins and version hashing for stock and records | Append-only events, stock derived from movements, server-wins reference data | Last-write-wins silently loses sales when two devices sell the same item |
| Device timestamps decide the winner | Server-assigned sequence and receive time; clock skew flagged | Cheap phones often have wrong clocks |
| JWT issued offline | Local PIN check plus a maximum offline window | The server issues tokens, so offline issuing is impossible |
| Redis queue, stored procedures, materialised views, daily stats tables | Plain Postgres queries | Not needed for the target load; removes moving parts |
| Manual conflict-resolution UI | None | Conflicts are designed out |
| Permissions and role_permissions tables | Static role defaults plus per-user overrides | Simpler, while keeping your grant and revoke capability |
| Nested categories with many-to-many links | One flat category per product | Fits small shops; simpler sync |
| Money as decimal numbers | Integer kobo (`bigint`) | No rounding errors |
| Cloudinary (existing code) | Backblaze B2 | Matches the original architecture and cost goals |
| Email as login | Username or phone | Many traders have no email |
| Shared catalogue across stores (an early proposal) | Separate catalogue per store, with copy-from-store | Your decision (D2) |
| Receipt PDFs stored in the cloud | Generated on demand | Saves storage and bandwidth |
| Separate repos with copy-pasted shared code | Separate repos plus a versioned `oshowo-shared` package | Keeps your repo preference without drift |

---

## 6. Specification still to be written (honest list)

The specs describe what and how at design level. These pieces are **not yet detailed enough to build from without a decision or more writing**:

| # | Item | Needed by | Note |
|---|---|---|---|
| 1 | Full permission matrix: every endpoint and screen mapped to a permission name | S3 | `contracts` has 12 names; more are needed (notifications, report exports, customers repayments, and so on) |
| 2 | Request and response shapes for every REST endpoint (OpenAPI from Zod) | Each server step | Written as each endpoint is built, not upfront |
| 3 | Complete error-code catalogue and messages | S2 onwards | Starter list exists in `contracts` |
| 4 | Numeric success targets: sync success rate, crash-free sessions, time-to-sync (replacing 95% uptime) | M-J | Needs your input; suggested starting points can be proposed |
| 5 | Plan definitions: what each plan includes (stores, devices, users) and prices | S9 | Server §12 references limits that have no numbers yet. This is a business decision |
| 6 | Deployment detail: Docker, secrets, CI/CD pipeline, host choice (D7) | S1 | Waiting on D7 |
| 7 | Security: threat model, JWT key management, phone-verifiable PIN hash | S2, M-C | Partly decided; PIN hash decided in M-C |
| 8 | Seed and demo data for development (the old seed script breaks) | S2 | Rewritten with the CRUD layer |
| 9 | Legal text: terms of service, privacy notice (NDPA) | Before pilot | Needs a lawyer; I can draft a structure |
| 10 | Receipt layout and a tested printer list | M-E | Needs real printers from your market |
| 11 | Help content and short training material for low-literacy users | Pilot | Not in the original; important for adoption |
| 12 | Retention periods for events, change log, audit logs | S10 | Partly defined (90 days for tombstones and notifications) |

---

## 7. Decisions still open

| ID | Topic | Default in the spec |
|---|---|---|
| D3 | Business role list | Five roles plus platform-admin flag |
| D5 | Subscription expiry behaviour | 7-day grace; never block recording sales |
| D6 / SP2, SP3 | Build or buy the sync engine | Build, after a 2-day evaluation of PowerSync and ElectricSQL |
| D7 | Hosting and region | Paid always-on API and managed Postgres, European region |
| DB1–DB6 | Dashboard: proxy, data fetching, components, languages, hosting, onboarding | Next.js proxy, TanStack Query, shadcn/ui, English only, Vercel, checklist |
| DB8 | Void and refund window | Managers 7 days, owners unlimited |
| M3, M4, M6, M7 | Mobile: device model, languages, over-the-air updates, printers | One store per device, staged languages, JS-only updates, Bluetooth printers |
| SP6, SP7 | Spike go/no-go owner and scenario tiers | You; must-pass 13, should-pass 8 |
