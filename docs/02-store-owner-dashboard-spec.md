# Oshowo Store Owner Dashboard Specification (v2 overhaul)

**Status:** Draft 1 for review
**Depends on:** `01-oshowo-server-spec.md` (Draft 3)
**Followed by:** `03-mobile-pos-spec.md`

---

## 0. How to read this document

- **DECISION** items have a recommended default; work continues on the default unless you object.
- **EXISTING CODE** items mark where already-built screens are reused or replaced.
- Endpoint names refer to the server spec's API surface (section 9). Where this dashboard needs an endpoint the server spec lacks, it is listed in section 14 so the server spec can be amended.

---

## 1. Purpose and users

The dashboard is where a business owner or manager **sets up the business, controls stock and staff, and understands how it is doing**, including from a phone browser.

| Role | Access |
|---|---|
| `owner` | All screens, all stores, subscription, audit log |
| `manager` | Assigned stores only: products, stock, staff (cashiers and stock clerks), devices, sales, reports. No subscription, no other managers. |
| `viewer`, `cashier`, `stock_clerk` | **No dashboard access in the MVP.** They sign in on the POS app. Login attempts on the dashboard show a clear "use the app" message. |
| `platform_admin` | Separate area (section 11), not the owner UI |

### 1.1 Out of scope for MVP
- Viewer/accountant accounts on the dashboard (planned next; the permission map already supports them)
- Payment collection, online ordering, supplier/purchase management
- Custom roles, white-labelling, multi-language UI (built i18n-ready, English only)
- Real-time live-sales feed (polling on a timer is enough)

---

## 2. Principles

1. **Phone-first browser.** Many owners will use a phone on mobile data. Every screen must work at 360 px width and stay light.
2. **Server is the source of truth.** The dashboard never calculates stock or totals; it displays what the server returns.
3. **One store at a time, with an "All stores" view for owners.** A store switcher in the header scopes almost everything.
4. **Show problems, not just numbers.** Flagged sales, negative stock, stale devices and low stock surface on the home screen with a clear next action.
5. **Explain offline reality.** Wherever data depends on a device syncing, show "last synced" so the owner understands why a number may lag.
6. **Safe by default.** Destructive actions need confirmation; money-affecting actions (void, refund, stock adjustment) require a reason and are audited.

---

## 3. Technology

| Concern | Choice | Notes |
|---|---|---|
| Framework | Next.js (App Router) + TypeScript | Kept from original spec |
| Styling | Tailwind CSS | Light and dark mode via class toggle |
| Components | **DB3:** shadcn/ui (Radix based) | Accessible primitives, no heavy runtime |
| Data fetching | **DB2:** TanStack Query | Caching, retries, background refresh, optimistic updates |
| Forms | React Hook Form + Zod | Zod schemas come from the shared `contracts` package |
| Charts | Recharts | Lazy-loaded, only on report screens |
| Tables | TanStack Table | Server-side pagination, filter, sort |
| API access | **DB1:** Next.js route handlers as a BFF proxy | See 3.1 |
| Dates/money | `date-fns-tz`, shared money helper | Money is integer kobo from the API; formatted client-side only |
| Errors | Sentry (same project family as server) | |
| Hosting | **DB5:** Vercel | CDN, preview deploys per pull request |

### 3.1 API access (BFF proxy)
The browser **never calls the Express API directly** and never sees tokens in JavaScript.

- Login: the proxy calls `/api/v1/auth/login`, stores the **refresh token in an HTTP-only, Secure, SameSite=Lax cookie** and the short-lived access token in a second HTTP-only cookie.
- Every `/api/*` request from the browser is forwarded with the access token attached.
- On `401`, the proxy refreshes once (refresh rotation per server spec 6.1), retries, and only then returns `401` to the UI, which redirects to login.
- The proxy forwards the server's error envelope unchanged, so UI error handling uses the stable error codes.
- A request ID is generated per call and forwarded for log correlation.

### 3.2 Shared contracts
All request/response types, Zod schemas, error codes and the **permission map** come from the shared `@oshowo/contracts` package (version pinned in this repo). The UI hides what the server would reject, using the same map; the server remains the authority.

### 3.3 EXISTING CODE
Several screens exist against the old API. Plan:

| Existing | Action |
|---|---|
| Login and layout shell | **Keep**, adapt to the BFF cookie flow and new navigation |
| Screens calling old endpoints | **Inventory first** (list each screen and its endpoints), then re-point to `/v1`, replace local types with `contracts`, and re-test. Screens whose data model changed (products, stock, sales, devices) are **rebuilt**, reusing visual components. |
| Old API client code | **Replace** with a typed client generated from the OpenAPI document |

> **EXISTING CODE (needs your input):** a short list of the screens that exist today would let me mark each one keep/adapt/rebuild precisely. If unavailable, I'll apply the table above.

---

## 4. Information architecture

```
Header: [Business name]  [Store switcher: All stores | Store A | Store B]  [Sync badge]  [Alerts]  [Account]

Sidebar
  Home
  Sales
  Products            (Products, Categories, Import)
  Stock               (Levels, Movements, Stocktake)
  Customers           (Customers, Debtors)
  Reports
  Staff & Devices     (Staff, Devices)
  Sync & Alerts       (Sync Monitor, Flagged items)
  Audit Log           (owner only)
  Settings            (Business, Stores, Subscription)
```

- On phones the sidebar becomes a bottom bar for the top 4 destinations (Home, Sales, Stock, More) with the rest in a drawer.
- Managers do not see Audit Log, Subscription, or store creation.
- The store switcher persists in the URL (`?store=`) so links can be shared.

---

## 5. Screens

Each screen lists: **purpose, content, actions, permissions, endpoints.**

### 5.1 Auth

| Screen | Details |
|---|---|
| Sign in | Username or phone + password. Clear errors for wrong credentials, locked account (with retry time), suspended business. Link to forgot password. |
| Forgot / reset password | Email-based, matches server flow. Users without an email see "ask your owner/manager to reset". |
| Accept invite | Set password; show business name and role. |
| Register business | Name, owner name, email/phone, password, store name, currency (default NGN), timezone (default Africa/Lagos). Leads to onboarding (5.2). |
| Session expired | Silent refresh first; otherwise return to sign-in preserving the target URL. |

Endpoints: `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot`, `/auth/reset`, `/auth/accept-invite`, `/auth/register`.

### 5.2 Onboarding checklist (first run)
**DECISION DB6: guided checklist on Home until complete.** Default steps:
1. Add your first store details (logo optional)
2. Add products (manual, or CSV import, or copy from another store)
3. Invite a manager or cashier
4. Register your first device and show the pairing code
5. Make a test sale on the app and see it appear here

Progress is derived from server data (no separate state), so it cannot go stale.

### 5.3 Home (overview)
**Purpose:** answer "how is today going and what needs my attention?"

- **KPI tiles** (for selected store or all): Sales today, transactions today, average basket, credit given today, cash expected today. Comparison versus the same weekday last week.
- **Needs attention** list (each item links to its screen):
  - Flagged sales (negative stock, deleted product, clock skew)
  - Products out of stock or below reorder level
  - Devices not synced for more than X hours (default 24)
  - Debtors with balance older than 30 days
  - Subscription expiring in less than 14 days (owner)
- **Sales over time** chart (last 7 / 30 days).
- **Top 5 products** today.
- Footer line: "Data as of last sync from your devices" with the oldest device sync time.

Endpoints: `/reports/daily-summary`, `/reports/sales-summary`, `/reports/top-products`, `/reports/stock`, `/reports/sync-health`, `/reports/debtors`, `/business/subscription`.

### 5.4 Sales
- **List:** date range, store, cashier, payment label, status, flagged only. Columns: receipt no., time, cashier, device, items count, total, payment label, status, flag icon. Server-side pagination.
- **Detail:** line items with the price **at time of sale** (snapshot), payment label (card/transfer shown as **unverified**), customer, flags with plain-language explanation, reversal history, device and sync time.
- **Actions** (owner, manager): **Void** (same day or any day, per **DECISION DB8**), **Refund** (full or by line), each requiring a reason; creates reversal and stock movements via the server.
- **Receipt:** view and download/print (generated on demand).
- **Export CSV/PDF** for the filtered list.

Endpoints: `GET /sales`, `GET /sales/:id`, `POST /sales/:id/void`, `POST /sales/:id/refund`, `GET /reports/export`.

> **DECISION DB8: Void window.** **Default:** managers can void/refund within 7 days; owners with no limit. All reversals require a reason and appear in the audit log and the reversal report.

### 5.5 Products
- **List:** per selected store (All stores = read-only grouped view, with a store column). Search by name/SKU/barcode, filter by category, active, low stock. Thumbnail, name, SKU, price, stock, status.
- **Create / edit:** name, SKU, barcode, category, price, cost price (optional), tax rate, track stock toggle, reorder level, image (compressed in the browser before upload), active toggle.
- **Validation:** SKU and barcode unique within the store (server error code surfaced inline).
- **Delete:** soft delete with explanation ("past sales keep their record; devices will remove it on next sync").
- **Bulk:** CSV import (5.5.1), **Copy from another store** (5.5.2), bulk activate/deactivate, bulk price update (percentage or fixed).
- **Categories:** simple list with add, rename, delete (blocked if products exist, offering to reassign).

#### 5.5.1 CSV import
1. Download template (columns: name, sku, barcode, category, price, cost_price, tax_rate, opening_stock, reorder_level).
2. Upload; the server returns a **dry-run result**: rows valid, rows with errors (line number + reason), duplicates.
3. User fixes the file or confirms import of valid rows.
4. `opening_stock` creates one `adjustment` movement with reason "opening stock".
5. Result summary downloadable. Large files are chunked and show progress.

#### 5.5.2 Copy from another store
Choose source store, select products (or all), choose "reset stock to zero" (default on) and "copy prices" (default on). Duplicates by SKU/barcode are skipped and listed.

Endpoints: `/products`, `/categories`, `POST /products/import` (with `dry_run=true`), `POST /products/copy-from-store`, `/files/upload-url`, `/files/confirm`.

### 5.6 Stock
- **Levels:** per store; quantity, reorder level, status (OK / low / out / **negative**), last movement time. Negative stock is highlighted and explained ("devices sold more than recorded; usually a missed restock entry").
- **Movements:** filterable history (type, product, user, device, date). Each row shows source: dashboard, device name, or system.
- **Add stock (restock):** product search or barcode field, quantity, optional note (supplier/invoice reference as free text). Supports a multi-line **restock batch** in one submit.
- **Adjust / write-off:** damage, loss, correction; reason required.
- **Stocktake:** pick store (and optionally category), screen lists products with expected quantity; owner enters counted quantity; review shows differences and value; confirming creates `adjustment` movements. Saved as draft so counting can span hours. Also prints a count sheet.

Dashboard stock changes are written as **server-created movements** (source `dashboard`), delivered to devices through normal pulls as updated `stock_levels`.

Endpoints: `GET /stock`, `GET /stock/movements`, `POST /stock/movements`, `POST /stock/stocktake`.

### 5.7 Customers and debtors
- **Customers list:** name, phone, balance owed, last purchase.
- **Customer detail:** ledger (credit sales, repayments, adjustments) with running balance; sale links.
- **Record repayment:** amount, method label, note. Creates a `repayment` ledger entry via the server. Balance is always `SUM` of ledger; never edited directly.
- **Debtors view:** outstanding balances sorted by amount and age; export; "copy reminder text" helper (pre-written message with name and amount, no sending).

Endpoints: `/customers`, `GET /customers/:id/ledger`, `POST /customers/:id/repayments`, `GET /reports/debtors`.

### 5.8 Reports
All reports share a toolbar: store, date range presets (today, yesterday, 7d, 30d, this month, custom), and Export CSV/PDF.

| Report | Display |
|---|---|
| Sales summary | Chart by day/week/month + table (sales, discounts, tax, transactions, average basket) |
| Top products | Ranked table + bar chart by quantity or revenue |
| Sales by category | Pie/bar + table |
| Stock report | Levels, low, negative, stock value (cost based if cost price set) |
| Staff performance | Per cashier: number of sales, value, voids |
| Daily summary | One day per store: sales, credit given, repayments, cash expected, shift cash counts and difference |
| Debtors | See 5.7 |
| Voids and refunds | Who, when, why, amount |
| Payment labels | Totals by cash / card / transfer / credit, with **unverified** note on card and transfer |

Rules: business day uses the store timezone; definitions match the server spec section 10; no client-side recalculation. An "All stores" report adds a store column and subtotals. Cross-store product grouping uses barcode, then SKU, then name, with a small note explaining this.

### 5.9 Staff and devices

**Staff**
- List of members with role, store access, status, last login.
- **Invite/create:** name, email and/or phone, role, store(s). Email users receive an invite; phone-only users get a **temporary password or PIN** shown once to the manager.
- Set or **reset PIN** (for cashiers), disable/enable, change role or stores.
- Managers can only create `cashier` and `stock_clerk` for their own stores.

**Devices**
- List: name, store, platform, status (pending, active, locked, retired), app version, last seen, last sync, pending items count.
- **Add device:** name + store, then show the **pairing code** (large text, countdown for 15 minutes, regenerate).
- **Lock / unlock / retire**, with a note explaining that a locked device takes effect **at its next sync** (important for stolen devices). Retiring asks for confirmation.

Endpoints: `/users`, `/users/:id/invite`, `/users/:id/reset-pin`, `/devices`, `/devices/:id/pairing-code`, `/devices/:id/lock`, `/devices/:id/retire`.

### 5.10 Sync and alerts
**Sync Monitor**
- Table per device: last push, last pull, pending count, last error, app version, clock offset.
- Status chips: **Healthy** (synced within the store's expected window), **Stale** (default over 24 h), **Never synced**, **Errors**.
- Device detail: recent sync history and rejected (dead-letter) events with plain-language reasons.
- No manual conflict resolution in MVP; there are no conflicts to resolve by design.

**Flagged items**
- Inbox of flagged sales and events: negative stock, deleted product, price mismatch, clock skew.
- Each item explains the situation and offers a primary action (for example "Record the missing restock", "Dismiss as reviewed").
- Dismissals are audited.

Endpoints: `/reports/sync-health`, `GET /sync/devices/:id` (new, section 14), `GET /flags`, `POST /flags/:id/dismiss` (new, section 14).

### 5.11 Audit log (owner only)
Filter by user, action type, store, date. Row detail shows before/after where recorded, device, and IP. CSV export.
Endpoint: `GET /audit`.

### 5.12 Settings
- **Business:** name, logo, currency (locked after first sale), timezone, default tax rate.
- **Stores:** create, edit, deactivate (owner only), address, phone, receipt header/footer text, timezone, `max_offline_days` and stale-device threshold, opening-cash prompt on/off.
- **Subscription (owner):** plan, status, `valid_until`, limits and current usage (stores/devices/users), renewal contact instructions. Manual for now; no payment UI.
- **Profile:** change password, language placeholder, theme (light/dark/system).
- **Data & privacy:** export all business data (CSV bundle), request business deletion (owner, confirmed, queued for platform admin).

---

## 6. Key flows (acceptance level)

1. **Pair a device:** Staff & Devices → Add device → pairing code appears → code entered on phone → device turns **Active** and "last seen" appears within one refresh cycle.
2. **Restock:** Stock → Add stock → scan or search → quantity → submit → movement appears in history and level increases; device receives new level on next pull.
3. **Void a sale:** Sales → open sale → Void → reason → confirm → status changes, stock returns, audit entry created, ledger reversed if it was a credit sale.
4. **Negative stock flag:** device sells last unit offline → sync → flagged item appears on Home and in Flags with explanation → manager records restock or dismisses.
5. **Stolen device:** Devices → Lock → message explains it takes effect at next sync → later, status changes to "locked (enforced)" when the device checks in.
6. **Stocktake:** start draft → count across a day → review differences → confirm → adjustments created → report downloadable.

---

## 7. Cross-cutting UX requirements

### 7.1 Low bandwidth and low-end devices
- Initial JS per route target: **under 150 KB gzipped**; charts and CSV tools lazy-loaded.
- Pagination everywhere (default 25 rows); no unbounded lists.
- Images: thumbnails requested at reduced size; client-side compression before upload (max 2 MB, resized to 800 px).
- Skeleton loaders, not spinners; keep last data visible while refreshing.
- Retry with clear "Couldn't load, tap to retry" states; mutating requests are never auto-retried except idempotent ones.
- Avoid polling faster than 60 seconds; pause polling when the tab is hidden.

### 7.2 States
Every screen defines: loading, empty (with a helpful next action), error (with code-based message), forbidden, and offline (browser offline banner; reads show cached data, writes disabled).

### 7.3 Accessibility and language
- Keyboard navigable, visible focus, labelled form fields, AA contrast in both themes.
- All strings in a message catalogue (i18n-ready). **DECISION DB4: English only in MVP; Pidgin, Yoruba, Hausa and Igbo for the POS app first** (cashiers are the low-literacy users), dashboard later.
- Plain wording: "Stock" not "Inventory levels", "Sales" not "Transactions" where possible.

### 7.4 Money, dates, numbers
- Money shown in the business currency with thousands separators; stored as integer kobo; no floating point arithmetic in the UI.
- All dates displayed in the **store timezone**, with relative time ("2 h ago") and absolute time on hover.

### 7.5 Security
- HTTP-only cookies; CSRF protection on the BFF (SameSite plus origin check, token on state-changing requests).
- No tokens in local storage or URLs.
- Idle timeout (default 30 minutes) with a warning; "sign out of all devices" in Profile.
- Content Security Policy, no inline script, dependency audit in CI.
- Role checks in the UI are for convenience only; every action relies on server authorisation.

---

## 8. Error handling

| Server code (examples) | UI behaviour |
|---|---|
| `VALIDATION_FAILED` | Field-level messages from `details` |
| `SKU_EXISTS`, `BARCODE_EXISTS` | Inline on the field |
| `FORBIDDEN` | "You don't have access" with a link back |
| `BUSINESS_EXPIRED` | Banner; writes disabled, reads and exports allowed |
| `PLAN_LIMIT_REACHED` | Explains the limit and who to contact |
| `RATE_LIMITED` | Shows retry time |
| `RESYNC_REQUIRED` | Not applicable to the dashboard |
| Network failure | Retry state; never loses form input |

Forms preserve entered data on error. Destructive buttons disable after click to prevent double submission, and the server's idempotency rules protect repeats.

---

## 9. Non-functional targets

- Largest Contentful Paint under 2.5 s on a mid-range phone over 3G-class connection for Home
- Table screens render the first page under 1.5 s after data arrives
- Supports a catalogue of 20,000 products per store through server-side search and pagination
- Works on the latest two versions of Chrome, Safari, Edge, Firefox, and Android WebView/Chrome on 2 GB devices
- Error-free sessions above 99% (measured by Sentry)

---

## 10. Testing

1. **Unit:** money formatting, date/timezone helpers, permission-based visibility.
2. **Component/integration:** forms against mocked API using the OpenAPI schema.
3. **End-to-end (Playwright)** for the six flows in section 6, run against staging with seeded data, including a mobile viewport project.
4. **Role tests:** owner vs manager navigation and blocked URLs.
5. **Accessibility:** automated checks in CI (axe) on key screens.
6. **Visual smoke:** Home, Sales, Products, Stock in light and dark.

---

## 11. Platform admin area (inside the same Next.js app)

- Route group `/platform`, available **only** to `platform_admin` users; separate login path and middleware; not linked from the owner UI.
- Screens: **Businesses** (list, search, status), **Business detail** (owner, stores, devices, usage, notes), **Create business** (for assisted onboarding), **Set plan** (`plan`, `valid_until`, `status`, limits), **Impersonation-free support view** (read-only usage and sync health; no password access), **Dead-letter events** list, **Platform health** (basic counts).
- Every action requires a reason note and is audited.
- Kept intentionally small; moves to its own app only if it grows.

Endpoints: `/platform/businesses`, `/platform/businesses/:id/plan` (server spec 9), plus items in section 14.

---

## 12. Build order (dashboard)

| Step | Deliverable | Depends on server step |
|---|---|---|
| D1 | Install shared packages, `contracts` wiring, BFF proxy, auth screens, layout and store switcher | S1, S2 |
| D2 | Settings: business, stores; staff and devices with pairing codes | S3 |
| D3 | Products, categories, CSV import, copy-from-store | S4 |
| D4 | Stock levels, movements, restock, adjust, stocktake | S5 |
| D5 | Sales list and detail, void and refund, customers and debtors | S7 (and S6 for real data) |
| D6 | Home, reports and exports | S8 |
| D7 | Sync Monitor and Flagged items | S6 |
| D8 | Audit log, subscription view, data export, onboarding checklist | S9 |
| D9 | Platform admin area | S2, S9 |
| D10 | Hardening: accessibility, performance budget, e2e suite | all |

Early steps (D1 to D4) can begin as soon as the matching server steps are on staging, in parallel with the sync work.

---

## 13. Reuse from existing screens

Mapped once the screen list is provided (section 3.3). Default priority for reuse: layout shell, data table, form components, charts, login page. Default for rebuild: anything bound to the old stock, sales or sync models.

---

## 14. Additions needed in the server spec

| Need | Proposed endpoint | Notes |
|---|---|---|
| Flag inbox | `GET /flags`, `POST /flags/:id/dismiss` | Backed by `flag` columns plus a `flag_reviews` table (who dismissed, when, note) |
| Per-device sync detail and rejected events | `GET /sync/devices/:id` | Recent history plus dead letters |
| CSV import dry run | `POST /products/import?dry_run=true` | Returns row-level validation results |
| Bulk price update | `POST /products/bulk-price` | Percentage or fixed; audited |
| Stocktake drafts | `POST /stock/stocktake` (create/update draft), `POST /stock/stocktake/:id/confirm` | Draft table `stocktakes`, `stocktake_lines` |
| Restock batch | `POST /stock/movements/batch` | Multiple lines atomically |
| Business data export | `POST /business/export`, then poll `GET /business/exports/:id` | Async; owner downloads the gzip JSON bundle from the returned URL |
| Business deletion request | `POST /business/deletion-request` | Queued for platform admin |
| Receipt render | `GET /sales/:id/receipt?format=pdf\|html` | On demand |
| Store settings | Fields `receipt_header`, `receipt_footer`, `max_offline_days`, `stale_after_hours`, `prompt_opening_cash` | In `stores.settings` JSONB |
| Platform dead letters | `GET /platform/dead-letters` | |

These will be folded into the server spec as Draft 4 once you confirm the dashboard scope.

---

## 15. Decision register

| ID | Decision | Default | Status |
|---|---|---|---|
| DB1 | API access | Next.js BFF proxy with HTTP-only cookies | Open |
| DB2 | Data fetching | TanStack Query | Open |
| DB3 | Component library | shadcn/ui on Tailwind | Open |
| DB4 | Languages | English now; i18n-ready; local languages on POS first | Open |
| DB5 | Hosting | Vercel | Open |
| DB6 | Onboarding checklist | Guided checklist on Home | Open |
| DB7 | Dashboard audience | Owners and managers only | **Decided** |
| DB8 | Void/refund window | Managers 7 days, owners unlimited, reason required | Open |
| DB9 | Platform admin location | Inside the same Next.js app under `/platform` | **Decided** |
| E2 | Existing screens list | Not yet provided | **Needs your input** |
