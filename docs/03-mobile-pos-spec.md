# Oshowo Mobile POS Specification (v2 overhaul)

**Status:** Draft 2 (M1, M5 decided; E3 answered)
**Depends on:** `01-oshowo-server-spec.md` (Draft 4), `02-store-owner-dashboard-spec.md` (Draft 1)
**Followed by:** Desktop POS spec (later, reuses the sync core defined here)

---

## 0. How to read this document

- **DECISION** items carry a recommended default.
- **EXISTING CODE** items mark where a decision depends on what is already built.
- Payload and endpoint names match the server spec. Shared types live in `@oshowo/contracts`; shared sync logic lives in `@oshowo/sync-core` (both published from the `oshowo-shared` repo and pinned by exact version).

---

## 1. Purpose and users

The mobile app is the **primary product**: a fast, offline-first till and stock tool for traders, shop attendants and small-shop owners, usually on a low-end Android phone with unreliable data.

| Role | What they do in the app |
|---|---|
| `cashier` | Sell, hold carts, print receipts, record credit sales and repayments, see own day summary, open/close shift |
| `stock_clerk` | View stock, restock, record damage, run stocktake counts |
| `manager` | Everything above, plus void/refund, price view, device sync status, close day |
| `owner` | Same as manager in the app; deeper management stays on the dashboard |

`viewer` has no app access in MVP.

### 1.1 Out of scope for MVP
- Payment processing or verification (payment type is a label only)
- iOS release (code stays portable; Android first)
- Multi-store switching on one device (a device belongs to exactly one store)
- Supplier/purchase orders, loyalty, SMS receipts, biometrics
- Editing products or prices on the device (reference data is dashboard-only; server wins)
- Tablet-specific layouts (phone layout scales up in MVP)

---

## 2. Principles

1. **Selling must never wait for the network.** Every sales action completes against the local database.
2. **A sale is sacred.** It is saved in one atomic transaction and never lost, rejected or silently edited.
3. **Fewest taps wins.** The sell screen is the home screen. Common sales take under 10 seconds.
4. **Designed for low literacy.** Icons with short labels, large touch targets, numeric keypad, local-language option, no jargon.
5. **Honest about sync.** Always show whether data is saved on the phone, waiting to send, or sent.
6. **Light on resources.** Small APK, low memory, low battery use, minimal data use.

---

## 3. Technology

### 3.1 Framework choice

> **M1 (decided): React Native (TypeScript) with Expo development builds.**
> Reasons: better performance on 1 to 2 GB Android Go phones, a mature Bluetooth thermal-printing ecosystem, strong barcode scanning, and encrypted SQLite options. It also matches the existing prototype, so no framework switch is needed.
> The sync core, contracts, money and permission logic are shared with the dashboard and the future desktop POS as versioned packages published from `oshowo-shared`.

### 3.1a Existing prototype (E3 answered)
An early React Native prototype exists. Plan:

| Existing part | Action |
|---|---|
| Project setup and navigation shell | **Keep** if on a current React Native version and compatible with Expo dev builds; otherwise recreate the shell and copy screens across |
| Visual components and layouts | **Keep and restyle** to the touch-target and keypad rules in section 8 |
| Local database code and schema | **Replace** with the schema in 6.1 (encrypted, WAL, events and outbox) |
| Old sync or API calls | **Delete**; sync is rebuilt on `@oshowo/sync-core` against `/api/v1/sync` |
| Auth screens | **Rebuild** for pairing, PIN login and the offline window |
| Sell/stock screens | **Rebuild logic through use-cases**; reuse layout where it fits |

> **Still useful from you:** the prototype's React Native and Expo versions, and any native libraries already chosen for printing, scanning and SQLite. If they differ from section 3.2, I'll align the stack to what is already proven on a test device.

### 3.2 Stack (assuming React Native)

| Concern | Choice |
|---|---|
| Language | TypeScript (strict) |
| Navigation | React Navigation (native stack plus bottom tabs) |
| Local DB | SQLite via `op-sqlite` (SQLCipher encryption), WAL mode |
| Query layer | Thin typed repository layer (Kysely for SQLite, or hand-written SQL); no heavy ORM |
| State | Zustand for UI state; SQLite is the source of truth for data |
| Forms | Minimal; custom numeric keypad; Zod from `contracts` for payloads |
| Secure storage | Keystore-backed secure storage for tokens and DB key |
| Barcode | `react-native-vision-camera` with ML Kit scanner |
| Printing | ESC/POS over Bluetooth (classic) for 58 mm and 80 mm printers |
| Networking | `fetch` with gzip, timeouts, connection quality checks |
| Background | Android WorkManager (via a background-task library) for periodic sync; foreground sync on app open |
| Crash and errors | Sentry (offline queue, small payloads) |
| Updates | Play Store plus direct APK link; optional OTA JavaScript updates (**DECISION M6**) |
| i18n | `i18next` with message catalogues |

### 3.3 Device targets
- Android 8.0 (API 26) and above, including **Android Go** (1 to 2 GB RAM)
- Screens from 5" upward
- APK/AAB size target under **30 MB** installed-download
- Cold start under 3 s on a 2 GB device; sell screen interactive under 1.5 s after login

---

## 4. Architecture

```
┌────────────────────────────── Mobile App ───────────────────────────────┐
│  UI (screens)  →  Use-cases (sell, restock, ...)  →  Repositories       │
│                                                              │          │
│                                              SQLite (encrypted, WAL)    │
│                          ┌───────────────────────────────────┤          │
│                          │ domain tables      outbox   sync_state        │
│                          └───────────────┬───────────────────┘          │
│                                  Sync Engine (@oshowo/sync-core)        │
└──────────────────────────────────────────┼──────────────────────────────┘
                                           │ HTTPS, gzip, JWT device token
                                      Server /api/v1/sync/*
```

**Rules**
- UI never calls the API for business actions. It calls **use-cases**, which write to SQLite and the outbox in one transaction. Only the Sync Engine talks to the sync endpoints.
- Online-only calls exist for: pairing, login refresh, subscription check, receipt PDF fetch. All have offline fallbacks or are non-blocking.
- Use-cases are pure TypeScript with no UI imports, so they are unit-testable and reusable by the desktop POS.

---

## 5. Authentication and device lifecycle

### 5.1 First launch
1. **Pair device:** user enters the **pairing code** from the dashboard (and optionally scans a QR). App calls the pairing endpoint (requires internet) and receives: device token, store, business, settings, and `max_offline_days`.
2. **Initial sync:** progress screen with percent and step names ("Products", "Stock", "Staff", "Customers"). Resumable if interrupted. Cannot be skipped. Allows the user to leave the screen; downloading continues in the background.
3. **Ready:** user lands on the login screen.

### 5.2 Daily login
- Staff choose their name tile (or type username/phone) and enter their **PIN** (4 to 6 digits). Managers and owners can also use password.
- PIN checked **locally** against the salted slow hash delivered by sync. No network needed.
- Failed attempts: 5 wrong PINs locks that user on the device for 5 minutes (doubling), logged to the outbox as a security event.
- **Auto-lock:** after N minutes idle (default 5, configurable), the app returns to the PIN screen without losing the cart.
- **Quick switch user:** one tap from the sell screen; a held cart can stay on the device.

### 5.3 Tokens and offline window
- Device token and refresh token are in secure storage; access token refreshed silently when online.
- **Offline window:** the app tracks `last_successful_sync`. If now minus last sync exceeds `max_offline_days` (default 7), the app enters **sync-required mode**: it can show data and receipts but **cannot create new sales or stock events** until a sync succeeds. A warning appears from 24 hours before the limit ("Connect to the internet soon").
- The clock-tamper safeguard: store the largest seen `device_time` and `server_time` offsets; if the clock moves backwards by more than 1 hour, flag events and prompt a sync.
- **Remote lock:** if sync returns device status `locked` or `retired`, the app shows a lock screen and clears the session. Unsynced local events are **kept** (encrypted) and pushed when the device is unlocked; for retired devices a manager can export them. Lock takes effect only when the device syncs, and the UI states this on the dashboard.
- Logout clears the session but **never deletes unsynced data**.

### 5.4 Security
- SQLite database encrypted with SQLCipher; key generated on first launch and kept in the Android Keystore.
- Screens containing money values hidden from the recent-apps snapshot (secure flag), configurable.
- Debug builds and screen-recording do not ship to production.
- Rooted-device detection: warning only in MVP, logged to the server.

---

## 6. Data and sync

### 6.1 Local database (SQLite)

**Reference data (pulled, read-only on device)**
```
store(id, business_id, name, address, phone, settings JSON, currency, timezone, logo_path)
users(id, full_name, phone, email, role, pin_hash, password_hash NULL, active, updated_at)
categories(id, name, updated_at, deleted_at)
products(id, name, sku, barcode, category_id, price, tax_rate, track_stock,
         reorder_level, image_url, is_active, updated_at, deleted_at)
stock_levels(product_id, quantity, updated_at)          -- server quantity only
customers(id, name, phone, balance_server, updated_at, deleted_at)
device(id, name, status, token_expires_at)
```

**Events and local state (written on device)**
```
sales(id, receipt_no, user_id, customer_id, subtotal, discount, tax, total,
      payment_method, status, device_time, shift_id, synced INT)
sale_items(id, sale_id, product_id, product_name, sku, unit_price, quantity,
           line_discount, line_total)
local_stock_movements(id, product_id, type, qty_delta, reason, user_id,
                      device_time, synced INT)
local_ledger(id, customer_id, type, amount, sale_id, note, user_id,
             device_time, synced INT)
shifts(id, user_id, opened_at, opening_cash, closed_at, counted_cash, expected_cash)
held_carts(id, user_id, name, items JSON, updated_at)
stocktake_drafts(id, status, lines JSON, updated_at)
```

**Sync infrastructure**
```
outbox(id TEXT PK, type TEXT, payload TEXT, device_time TEXT, seq INTEGER,
       status TEXT, retry_count INT, next_attempt_at TEXT, last_error TEXT)
       -- status: pending | sending | sent | rejected
sync_state(key TEXT PK, value TEXT)
       -- pull_cursor, snapshot_cursor, last_push_at, last_pull_at,
       -- clock_offset_ms, last_successful_sync, schema_version
dead_letters(id, event_id, reason, payload, created_at)
```

**Displayed stock** = `stock_levels.quantity` + `SUM(local_stock_movements.qty_delta WHERE synced = 0)`. Displayed customer balance = `balance_server` + unsynced `local_ledger` amounts.

**Pragmas:** `journal_mode=WAL`, `synchronous=NORMAL` (FULL for sale writes if tests show corruption risk on target devices), `foreign_keys=ON`. Schema changes through versioned local migrations that run before the UI loads and never delete unsynced rows.

### 6.2 Event payloads (match `contracts`)
```json
// sale.created
{
  "id": "uuid7", "receipt_no": "D01-20261203-0042", "shift_id": "uuid7",
  "customer_id": null, "payment_method": "cash",
  "subtotal": 250000, "discount": 0, "tax": 0, "total": 250000,
  "items": [
    { "product_id": "uuid", "product_name": "Rice 5kg", "sku": "RC5",
      "unit_price": 125000, "quantity": 2, "line_discount": 0, "line_total": 250000 }
  ],
  "user_id": "uuid"
}
// stock.restocked | stock.damaged | stock.adjusted
{ "id": "uuid7", "product_id": "uuid", "qty_delta": 10, "reason": "Supplier delivery" }
// ledger.repayment
{ "id": "uuid7", "customer_id": "uuid", "amount": 500000, "method_label": "cash", "note": "" }
```
Amounts are **integer kobo**. The server computes stock, balances and totals checks; the device values are used for snapshots and are verified.

### 6.3 Write path (atomic)
Completing a sale runs **one SQLite transaction** that inserts: `sales`, `sale_items`, one `local_stock_movements` row per tracked item, a `local_ledger` row when payment is credit, and the `outbox` entry. If anything fails, nothing is saved and the cashier sees a retry prompt with the cart intact. Power-cut and force-kill tests are mandatory (section 13).

### 6.4 Sync Engine behaviour
- **Triggers:** app foreground, connectivity change, after each completed sale (debounced 5 s), every 15 minutes while open, background task about every 15 to 30 minutes, "Sync now" button.
- **Order per cycle:** push outbox, then pull changes. Pull applies server stock levels and then reapplies unsynced local movements for display.
- **Push:** batches of up to 50 events, gzip, oldest first. Results per event: `accepted`/`duplicate` mark `sent` (and related rows `synced=1`); `flagged` marks sent (server flags it for review); `rejected` moves to `dead_letters` and notifies the user and a manager.
- **Pull:** cursor-based, 500 rows per page; applies upserts and tombstones in a transaction per page; stores `next_cursor` only after the page is committed. `RESYNC_REQUIRED` triggers a safe full resync (keeps unsynced events).
- **Retry:** exponential backoff with jitter (5 s up to 15 min cap), per batch; network errors never mark events as failed.
- **Connection quality:** skip heavy pulls on very slow connections; always allow pushing small batches.
- **Clock offset:** every response's `server_time` updates `clock_offset_ms`; each event stores raw `device_time` and the app reports the offset on push.
- **Cleanup:** sent events kept 30 days for the on-device history, then purged; dead letters kept until acknowledged.
- **Idempotency:** retried pushes are safe because event IDs are fixed at creation.

### 6.5 Data usage
- Delta sync only after first snapshot; typical day under 200 KB.
- Images are **not** part of sync. Thumbnails download lazily on Wi-Fi or on demand and are cached with a size cap (default 100 MB, LRU).
- Setting: "Sync over mobile data" on/off (default on), "Download images only on Wi-Fi" (default on).

---

## 7. Screens and flows

### 7.1 Navigation
Bottom tabs (role-aware): **Sell · Stock · Customers · Today · More**. Stock clerks see Stock first; cashiers see Sell first. A persistent **sync status icon** sits in the top bar: green tick (all sent), amber arrows with count (waiting), grey cloud-off (offline), red (needs attention).

### 7.2 Sell (home)
- **Product grid/list** with search field (name or SKU), category chips, favourites row (most sold products today, computed locally), and a **barcode scan** button.
- Tap a product to add one; long-press or tap quantity chip for a keypad. Out-of-stock and negative-stock products still sellable, with a small "low stock" badge and a one-time warning (**never block a sale**; stock tracking can be wrong).
- **Cart bar** at the bottom: item count and total; opens the cart sheet with line edit, quantity, line discount, remove.
- **Discount** on cart (percentage or amount), permission-controlled (`sales.discount`, with an optional max percentage per role in store settings).
- **Hold cart / resume** (named automatically, such as "Cart 1"); several held carts supported.
- **Custom item** (name, price) for items not in the catalogue; recorded as a sale item without product reference and counted in reports as "uncatalogued".

### 7.3 Checkout
1. Totals screen: subtotal, discount, tax (per product rate), **total** in large type.
2. **Payment label** chips: Cash, Card, Transfer, Credit. Selecting Cash shows an "amount received" keypad with quick amounts and **change due**. Card and Transfer show a small "not verified by Oshowo" note and optional reference text.
3. **Credit sale:** requires a customer (pick or create quickly: name and phone). Optionally record a part payment (a split between cash now and credit). Shows the customer's resulting balance.
4. **Confirm:** one big button. Result screen shows saved status, receipt actions (**Print**, **Share/Save PDF**, **New sale**).
5. Saved offline always succeeds if the database write succeeds; the receipt shows "Sale saved" and sync state.

### 7.4 Receipts
- Content: store logo (cached, optional), store name/address/phone, receipt number, date/time in store timezone, cashier, items (name, qty, unit price, line total), discount, tax, total, payment label, change, customer balance (for credit), custom footer text.
- **Printing:** pair printer in More → Printer (Bluetooth scan, test print, 58/80 mm width, characters-per-line setting, code page). Auto-reconnect on use.
- **Fallbacks when printer fails:** share as image or PDF (WhatsApp, etc.); reprint later from Today.
- Reprints are marked "COPY" and logged.
- A QR code with store contact is optional (store setting).

### 7.5 Today (sales history and day summary)
- List of today's sales by current user (managers: all device sales) with status and sync state; tap for details and reprint.
- **Void / refund:** managers and owners only on device (`sale.voided`, `sale.refunded` events with reason). Cashiers can **request** a void (creates a note visible to managers on the dashboard; MVP: a flagged note event). Voids after the same day require the dashboard.
- **Day summary:** sales count/value, by payment label, credit given, repayments received, expected cash.
- **Shift:** open shift with opening cash (if enabled), close shift with counted cash; shows expected versus counted difference. Close-of-day output can be shared as text/PDF. Both are events.

### 7.6 Stock
- List with search, scan, filter (all, low, out, negative), showing **displayed stock** (server plus unsynced).
- **Restock:** scan or search, quantity, optional note; multi-line batch before saving.
- **Damage/loss:** quantity and reason (from a short list plus other).
- **Stocktake:** start → choose category/all → count screen (scan or tap, enter counted quantity) → review differences → confirm creates `stock.adjusted` events with expected and counted values in the reason; drafts survive app restarts.
- Role gating through the permission map (`stock.adjust`).

### 7.7 Customers
- Search/list with balance owed, add customer (name, phone).
- Detail with ledger (including unsynced items marked "waiting").
- **Record repayment:** amount, label, note → `ledger.repayment` event; balance updates immediately in the display.
- Note: server balance is authoritative after sync; the UI shows pending changes distinctly.

### 7.8 More
- Sync (status, last sync, pending count, rejected items, "Sync now", data-usage settings)
- Printer setup
- Language (**DECISION M4**) and theme
- Change my PIN (online or offline; stored as a local change event that pushes to the server)
- Device info (name, store, app version, device ID), **Help and support** (contact, logs export)
- Logout / switch user

### 7.9 States and notices
- **Offline indicator** is subtle, never alarming for normal use.
- **Sync-required mode** and **locked device** use full, clear messages with next steps.
- **Subscription expired** (from the last synced status): banner only; **selling continues** (server spec D5).
- **Low storage warning** below 200 MB free.
- **Update available** banner with a link; **forced update** only when the server rejects an obsolete app version (`UPGRADE_REQUIRED`) and only after unsynced data is safe.

---

## 8. UX requirements for the target users

- Touch targets at least 48 dp; primary actions at least 56 dp; thumb-reachable bottom placement.
- Custom large numeric keypad (no system keyboard for numbers or PIN).
- Icons paired with short words; consistent colour meaning (green = done, amber = waiting, red = problem).
- Maximum two taps from Sell to Print; no deep menus on the sell path.
- **Languages (M4):** English at launch; **Nigerian Pidgin, Yoruba, Hausa, Igbo** as a staged rollout with native-speaker review; amounts and receipts remain in numerals. The catalogue (product names) is store-entered and not translated.
- Optional **sound and haptic** feedback for scans and saves (toggle).
- High-contrast theme for sunlight; light and dark themes.
- Dynamic font scale supported up to 130%.
- First-use tips limited to three short coach marks, skippable.

---

## 9. Performance and resource budgets

| Item | Target |
|---|---|
| Add product to cart | under 100 ms |
| Product search (20,000 products) | results under 150 ms (indexed, prefix search on name/SKU/barcode) |
| Complete sale write | under 200 ms |
| Memory (steady state) | under 250 MB on a 2 GB device |
| Battery | background sync under 2% per day in normal use |
| Local DB at 20,000 products and 50,000 sales | still within targets; local history purged beyond 30 days after sync |
| Image cache | capped at 100 MB, LRU |
| Lists | virtualised; never render more than the screen needs |

---

## 10. Observability

- Sentry for crashes and handled errors, with breadcrumbs for sync steps; no personal or financial content in logs.
- Anonymous usage counters (sale count, sync success, scan used) stored locally and uploaded with sync, to measure the adoption target without a separate analytics SDK.
- **Diagnostics export:** a "Share logs" button creating a small text file of the last 500 log lines, sync state, and device info for support.
- Per-device health sent with each push (pending count, last error, app version, clock offset, free storage, OS version), displayed in the dashboard's Sync Monitor.

---

## 11. Distribution and updates

- **Play Store** (primary) and a **direct APK download** link on the business site for devices without Play access and for slow-network side-loading (APK size matters).
- Staged rollouts: internal, then pilot group, then all.
- **Minimum supported app version** enforced by the server; app shows `UPGRADE_REQUIRED` only when safe.
- **DECISION M6: OTA JavaScript updates.** Default: enable for non-native bug fixes (small downloads) with a kill switch, plus store releases for native changes.
- Local database migrations tested across at least the previous three app versions.

---

## 12. Privacy and compliance
- Data on the device is encrypted at rest; remote lock and wipe-on-retire (manager-approved export first).
- Customer phone numbers and names are personal data: collected for the merchant's own records; no marketing use by the platform; deletion handled via business deletion flow.
- Consent text on first launch is unnecessary for staff; owners accept terms at registration.
- Clear in-app statement that payment type is recorded for the merchant's own bookkeeping and is not verified.

---

## 13. Testing strategy

### 13.1 Unit
Cart maths (discounts, tax, rounding in kobo), receipt formatting, permission checks, PIN lockout, offline-window calculation, event payload validation against `contracts`.

### 13.2 Sync scenarios on device (release blockers)
1. Two phones sell the last unit offline, then sync → stock negative, both sales intact, flagged on dashboard
2. Push retried after timeout, 5 times → no duplicates
3. Phone clock 3 hours wrong → ordering correct, skew flagged
4. Product deleted on dashboard while phone sells it → sale saved, flagged, tombstone applied
5. Initial sync interrupted by airplane mode and app kill → resumes
6. Device locked while offline → lock applies at next sync, old events pushed
7. Offline beyond `max_offline_days` → sync-required mode, data preserved, sales resume after sync
8. App killed mid-checkout, battery pull → sale either complete or absent, never partial
9. Low storage → graceful message, no corruption
10. Upgrade from previous app version with unsynced events → events preserved

### 13.3 Device matrix
Test on at least: 1 GB Android Go phone, 2 GB budget phone (Tecno/Infinix class), mid-range Samsung, an Android 8 device, and a 5" small screen. Bluetooth printers: at least two common 58 mm models and one 80 mm.

### 13.4 Field pilot
5 to 10 real traders for 2 to 4 weeks: record time-per-sale, sync success rate, support questions, and which flows (credit, repayment, restock) are used. Results feed MVP adjustments before wider release.

### 13.5 Automation
Detox or Maestro flows for sell, hold/resume, credit sale, restock, and stocktake in CI against an emulator; chaos script toggling network and killing the app during writes.

---

## 14. Reuse for the Desktop POS (later)
`@oshowo/sync-core`, `@oshowo/contracts`, money/permission helpers, and the use-case layer carry over. Only UI, local DB driver (SQLite via better-sqlite3 in Electron), printing and background scheduling differ. Desktop will be specified after the mobile pilot.

---

## 15. Build order (mobile)

| Step | Deliverable | Server dependency |
|---|---|---|
| M-A | Spike: SQLite+WAL, outbox, sync-core against staging, two-device scenario tests | S1 to S6 (sync endpoints) |
| M-B | Shell: navigation, theming, i18n scaffolding, secure storage, pairing and initial sync | S3, S6 |
| M-C | PIN login, auto-lock, user switching, offline window and lock states | S2, S3 |
| M-D | Sell flow: products, search, scan, cart, checkout, cash change, atomic write | S4, S6 |
| M-E | Receipts and Bluetooth printing, PDF share fallback | S6 |
| M-F | Stock: restock, damage, stocktake | S5, S6 |
| M-G | Credit sales, customers, repayments | S7 |
| M-H | Today: history, shifts, day summary, void/refund | S7, S8 |
| M-I | Sync status UI, dead letters, diagnostics, settings | S6 |
| M-J | Hardening: performance on low-end devices, chaos tests, device matrix, Sentry | all |
| M-K | Pilot release (APK + Play internal) with 5 to 10 traders | all |
| M-L | Language packs, polish, staged rollout | pilot feedback |

M-A is the same spike planned for the server (S6); build and test them together.

---

## 16. Decision register

| ID | Decision | Default | Status |
|---|---|---|---|
| M1 | Framework | React Native + Expo dev builds | **Decided** |
| M2 | Local DB | SQLite, SQLCipher, WAL | Open |
| M3 | Device model | One store per device; shared device with PIN switching | Open |
| M4 | Languages | English first; Pidgin, Yoruba, Hausa, Igbo staged | Open |
| M5 | Void/refund on device | Managers and owners only; cashiers send a request | **Decided** |
| M6 | OTA updates | Enable for JS-only fixes with kill switch | Open |
| M7 | Printer scope | Bluetooth ESC/POS, 58 and 80 mm; PDF/image fallback | Open |
| M8 | Never block a sale on stock or subscription | Confirmed principle | **Decided** |
| E3 | Existing mobile app state | Early React Native prototype; versions and native libraries not yet provided | **Answered (details pending)** |
