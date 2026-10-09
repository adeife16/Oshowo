# Oshowo Enterprise Desktop POS & Store Operations Software
## Comprehensive System Specification & Industrial Standard Architecture

---

### Executive Summary

The **Oshowo Enterprise Desktop POS & Store Operations System** is an offline-first, high-throughput, industrial-standard Point of Sale (POS) and retail management application. Designed specifically for store-level execution in retail outlets, supermarkets, and enterprise store locations, Oshowo delivers sub-second checkout speeds, zero-data-loss offline resilience, store-scoped Role-Based Access Control (RBAC), direct hardware peripheral control, and real-time synchronization with central cloud backend services.

Store owners manage global configurations and multi-store analytics via the central **Oshowo Admin Web Dashboard**. The desktop POS application is dedicated exclusively to in-store operational staff (`manager`, `storekeeper`, `sales_rep`).

Built on **Tauri v2 (Rust runtime core)**, **Vue 3 (TypeScript & TailwindCSS UI)**, and an embedded **SQLite engine**, the system combines native desktop performance and deep hardware control with modern, touch-optimized user experience.

---

## 1. System Architecture & Technical Stack

```
+-----------------------------------------------------------------------------------+
|                            OSHOWO DESKTOP APPLICATION                             |
|                                                                                   |
|  +-----------------------------------+     +-----------------------------------+  |
|  |     Vue 3 / TypeScript UI Layer   |     |    Secondary Customer Display     |  |
|  |  - POS Kiosk Interface            |     |  - Itemized Cart & Totals         |  |
|  |  - Inventory & Stock Management   |     |  - QR Payment Codes               |  |
|  |  - Daily Summary & Sales Explorer |     |  - Promotional Banners            |  |
|  |  - Analytics & Audit Logs         |     +-----------------------------------+  |
|  +-----------------+-----------------+                                            |
|                    | IPC (Tauri Inter-Process Protocol)                           |
|  +-----------------v-----------------------------------------------------------+  |
|  |     Tauri v2 (Rust Core Engine)                                             |  |
|  |  - Native Hardware Integration (ESC/POS Printers, Cash Drawer, Barcode)   |  |
|  |  - Encrypted SQLCipher / SQLite Local Storage (WAL Mode)                    |  |
|  |  - Background Sync Queue Engine with Retry Exponential Backoff              |  |
|  |  - Encrypted OS Keyring Token Storage                                      |  |
|  +-----------------+-----------------------------------------------------------+  |
+--------------------+--------------------------------------------------------------+
                     | HTTPS / WebSockets (Delta Synchronization)
+--------------------v--------------------------------------------------------------+
|                     OSHOWO ENTERPRISE CLOUD BACKEND (Node.js/Express)              |
|  - PostgreSQL Core DB   - Multi-Store Admin   - Global Reports   - Multi-Tenant API |
+-----------------------------------------------------------------------------------+
```

### 1.1 Technical Stack Components

| Layer | Technology | Key Capabilities & Rationale |
| :--- | :--- | :--- |
| **Desktop Runtime** | Tauri v2 (Rust Core) | Memory-efficient native shell (<50MB RAM footprint), high security, native serial/USB peripheral access. |
| **UI Framework** | Vue 3 (Composition API, TS) | Ultra-responsive UI rendering, strict type safety, modular composable architecture (`useAuth`, `useCart`, `useSync`). |
| **Styling & Theme** | TailwindCSS & Vanilla CSS | Modern dark/light glassmorphic UI, contrast ratios optimized for sunlight/store ambient light. |
| **Local Database** | SQLite (WAL Mode + SQLCipher) | ACID-compliant transaction safety, write-ahead logging preventing corruption during abrupt power loss. |
| **Hardware Driver** | Custom Rust Tauri Plugins | Direct ESC/POS printing over TCP/USB/Serial, RJ11 Cash Drawer pulses, HID/COM Barcode Wedge. |
| **Sync Protocol** | REST JSON + WebSocket Push | Two-way transactional queue sync (`sync_queue`), automatic offline queueing, conflict resolution handlers. |

---

## 2. Role-Based Access Control (RBAC) & Security Infrastructure

The desktop application strictly enforces store-scoped permissions. Store owners do not log into or operate POS terminals; overall enterprise administration is conducted on the web cloud portal.

### 2.1 Authorized Desktop Terminal Roles

```
                      +-----------------------------+
                      |       Store Manager         |  (Store-level full operations)
                      +--------------+--------------+
                                     |
                         +-----------+-----------+
                         |                       |
                +--------v--------+     +--------v--------+
                |  Storekeeper    |     |    Sales Rep    |
                | (Inventory/Stock|     | (Sales & Checkout)
                +-----------------+     +-----------------+
```

1. **`manager` (Store Manager)**:
   - **Scope**: Store-restricted daily operations and employee oversight.
   - **Capabilities**: Full access to store POS checkout, inventory restocking, cost price visibility, price overrides, void/refund approvals, hardware configuration, and local store financial reports.
2. **`storekeeper` (Storekeeper / Inventory Clerk)**:
   - **Scope**: Store-restricted inventory and stock management.
   - **Capabilities**: Physical stock counts, cycle counts, stock intake (goods receiving), recording damaged/expired stock, managing stock adjustments. Restricted from POS sales processing.
3. **`sales_rep` (Sales Representative)**:
   - **Scope**: Store-restricted sales, POS checkout, transaction management, and customer interactions.
   - **Capabilities**: Product catalog search, customer lookup/registration, creating sales orders, touch/barcode checkout, processing payments, receipt printing, customer selection, line-item discounts, and viewing assigned sales totals. Restricted from inventory edits, cost prices, and unauthorized price overrides.

> **Note**: Store owners access the enterprise system through the cloud admin web portal (`OshowoAdminWeb`) to manage global store branches, aggregate analytics, and system-wide configurations. They do not operate POS desktop terminals.

### 2.2 Granular Permission Matrix

| Feature / Operation | Store Manager (`manager`) | Storekeeper (`storekeeper`) | Sales Rep (`sales_rep`) |
| :--- | :---: | :---: | :---: |
| **Process POS Checkout** | Yes | No | Yes |
| **Apply Standard Line Discount** | Yes | No | Yes |
| **Override Unit Price** | Yes | No | Manager Approval Required |
| **Void Active Order / Cart** | Yes | No | Manager Approval Required |
| **Process Cash Refund** | Yes | No | Manager Approval Required |
| **Open Cash Drawer without Sale** | Yes | No | Manager Approval Required |
| **View Cost Price & Profit Margin** | Yes | No | No |
| **Adjust Physical Stock Quantity** | Yes | Yes | No |
| **Stock Intake & Goods Receiving** | Yes | Yes | No |
| **Register / Edit Customers** | Yes | No | Yes |
| **Configure Hardware & Printers** | Yes | No | No |
| **Export Local Store Reports** | Yes | Stock Reports Only | No |

### 2.3 Authentication & Session Security

- **Store Device Binding**: Every desktop installation registers a unique hardware fingerprint (`device_identifier`) signed by the backend server. Unregistered devices cannot access store databases or sync endpoints.
- **Standard Credential Authentication**:
  - *Full Credential Login*: Username or Email + Password + Store Selection (caches offline encrypted session token).
  - *Secure Token Storage*: Auth tokens are encrypted locally in the platform OS Keyring (Windows Credential Manager / Linux Secret Service / macOS Keychain).
- **Auto-Inactivity Lock**: Terminal locks after configured idle time (e.g. 5 minutes), requiring user password re-entry to unlock. Active shopping cart state is preserved securely.
- **Audit Trail**: Security-sensitive actions (e.g., Manager approving a price override or refund) log the approving Manager's ID, timestamp, target transaction ID, original value, modified value, and reason code in local audit tables.

---

## 3. POS Terminal Interface & Checkout Engine

The POS user interface is optimized for high-volume transactions, supporting touch screens, physical barcode scanning, and ergonomic keyboard shortcuts (`F1`-`F12`, `ENTER`, `ESC`).

```
+---------------------------------------------------------------------------------------------------+
| [OSHOWO POS] Store: Main Branch | User: Jane Smith (Sales Rep) | Status: [ONLINE/SYNCED] | [LOCK LOGOUT] |
+------------------------------------+--------------------------------------------------------------+
| CART / ORDER SECTION (#ORD-8921)   | PRODUCT CATALOG & QUICK KEYS                                 |
| +--------------------------------+ | [ Search Product / Scan Barcode (F2)                      ] |
| | 1x Organic Milk (1L)    $4.50  | | [Categories: All | Beverages | Bakery | Produce | Snacks ] |
| |    Discount (5%)       -$0.23  | | +--------------+ +--------------+ +--------------+         |
| | 2x Fresh Bread ($3.00)  $6.00  | | | Organic Milk | | Fresh Bread  | | Red Apples   |         |
| | 1x Arabica Coffee      $14.00  | | | $4.50        | | $3.00        | | $2.50 / kg   |         |
| +--------------------------------+ | | Stock: 42    | | Stock: 15    | | Stock: 88    |         |
| Subtotal:                $24.27  | | +--------------+ +--------------+ +--------------+         |
| Tax (7.5%):               $1.82  | | +--------------+ +--------------+ +--------------+         |
| TOTAL DUE:               $26.09  | | | Arabica Coffee| | Chocolate  | | Mineral Water|         |
|                                    | | $14.00       | | $1.85        | | $0.99        |         |
| [HOLD ORDER] [DISCOUNT] [CLEAR]    | | Stock: 8     | | Stock: 104   | | Stock: 320   |         |
|                                    | | +--------------+ +--------------+ +--------------+         |
| [ CASH (F8) ]   [ CARD / POS (F9) ]|                                                              |
| [ TRANSFER ]    [ SPLIT TENDER   ] | Hotkeys: F2: Search | F4: Hold | F8: Cash | F12: Fast Pay    |
+------------------------------------+--------------------------------------------------------------+
```

### 3.1 Core POS Features

1. **Barcode & SKU Scanner Handler**:
   - Native keypress buffer debouncer captures rapid barcode reads (1D/2D EAN-13, UPC-A, QR Code) even when input focus is not directly on the search bar.
   - Support for weight-embedded barcodes (GS1-128 / Price-encoded barcodes e.g., `2100015004509` for weighted produce).
2. **Flexible Cart Operations**:
   - Quantity modification via touch numeric pad or keyboard `+` / `-` keys.
   - Line-item discounts (Percentage or Fixed Amount) with threshold validation.
   - Unit price override with required manager authorization.
   - Custom Item entry for unlisted inventory items with manual price and category selection.
3. **Parked Orders / Hold & Resume Cart**:
   - Sales Reps can park up to 50 concurrent active orders with custom labels (e.g. "Customer in Blue Shirt", "Order #402").
   - Held carts persist in local SQLite across application restarts.
4. **Dynamic Tax & Currency Engine**:
   - Tax-inclusive and tax-exclusive calculations computed down to fractional cents (`0.0001` precision before final rounding).
   - Tax-exempt customer toggling for qualified institutional buyers.
5. **Multi-Tender Payment Processing**:
   - **Cash Checkout**: Instant change calculation with visual quick-cash suggestions ($20, $50, $100 buttons).
   - **Card Terminal Integration**: Records card transaction authorization codes or communicates directly with payment terminal APIs.
   - **Bank Transfer / Digital QR**: Generates dynamic customer transaction QR codes; verifies transaction receipt offline/online.
   - **Split Tender Engine**: Allows combining multiple payment sources (e.g., $10 Cash + $16.09 Card) in a single order with itemized receipt breakdown.
   - **Store Credit & Customer Ledger**: Process sales against customer credit balances (Pay Later).

---

## 4. Hardware Peripheral Integration Infrastructure

Industrial standard POS operation demands direct, low-latency control over store hardware peripherals without reliance on web browser print dialogs.

```
+-----------------------------------------------------------------------------------+
|                        TAURI RUST HARDWARE BUS DRIVER                             |
+-------------------+-------------------+-------------------+-----------------------+
|  Thermal Printer  |    Cash Drawer    |  Barcode Scanner  | Customer Display (CFD)|
| (USB / COM / LAN) | (RJ11 via ESC/POS)| (HID / RS232 Serial)| (Dual Window API)   |
+-------------------+-------------------+-------------------+-----------------------+
```

### 4.1 Peripheral Control Specifications

- **ESC/POS Thermal Receipt Printer Driver**:
  - Direct raw byte socket transmission (USB, RS232 Serial, TCP/IP Ethernet port `9100`).
  - Native rendering of store logo raster images, formatted itemized text, tax summary tables, and receipt QR codes.
  - Automatic cutter invocation (`GS V 0`) post-print.
  - Silent background printing without OS print dialog popups.
- **RJ11 Cash Drawer Kick**:
  - High-voltage pulse command (`ESC p m t1 t2`) sent directly via thermal printer pass-through port upon completed cash checkout or manager-approved drawer open.
- **Barcode Scanner (Keyboard Wedge & Serial COM)**:
  - Supports both standard HID USB input reading and direct RS-232 serial port reading via Tauri serial plugin.
- **Customer Facing Display (CFD)**:
  - Secondary screen window launched via Tauri multi-window API.
  - Displays live shopping cart updates, item sub-totals, payment QR codes, and idle screen promotional banner carousels.
- **Digital Weight Scales**:
  - Continuous RS-232 serial listening parsing NMEA/POS scale protocols (`W<CR>`, weight stabilization detection) to automatically compute price per kilogram/pound.

---

## 5. Daily Cash Handling & Sales Summary Operations

Store sales are tracked continuously per transaction. Cash drawer events and daily store financial summaries are recorded directly without rigid shift float declarations.

```
+-----------------------------------------------------------------------------------+
|                           DAILY SALES & CASH FLOW                                 |
|                                                                                   |
|  +------------------------+      +------------------------+      +--------------+ |
|  |  Continuous Sales      | ---> |  Cash Drawer Events    | ---> | Daily Store  | |
|  |  - Cash / Card / Trans  |      |  - Paid-In / Paid-Out  |      | Summary      | |
|  |  - Auto Inventory Drop |      |  - Safe Drops (Manager)|      |  - Daily P&L | |
|  +------------------------+      +------------------------+      +--------------+ |
+-----------------------------------------------------------------------------------+
```

### 5.1 Cash Flow & Summary Features

1. **Paid-In & Paid-Out Transactions**:
   - Managers record non-sale cash movements (e.g., Paid Out: $15.00 for store maintenance supplies; Paid In: $50.00 cash float top-up).
   - Safe Cash Drops: Managers transfer excess cash out of drawer to store safe to minimize counter cash exposure.
2. **Drawer Open Logging**:
   - Opening the cash drawer without a cash transaction requires Manager authorization and logs an audit record.
3. **Daily Store Summary & Financial Overview**:
   - At end of day, Managers view total revenue, breakdown by payment method (Cash, Card, Transfer), total tax collected, total discounts granted, and cash drawer movement logs.
   - Print daily store summary to thermal receipt printer or export as PDF.

---

## 6. Inventory & Stock Control System (Store-Level)

Oshowo provides real-time local stock tracking managed by the `storekeeper` and `manager`, ensuring sales reps never oversell items and inventory remains accurate.

### 6.1 Inventory Core Capabilities

- **Real-Time Stock Depletion**: Cart checkout automatically decrements local SQLite stock inventory using atomic database transactions.
- **Low-Stock & Out-of-Stock Badges**: Product catalog highlights items below configured `restock_threshold` with warning badges.
- **Stock Movements & Audit Logging**:
  - Every change in stock quantity creates an immutable `inventory_log` entry recording `quantity_change`, `transaction_type` (`sale`, `restock`, `damage`, `return`, `count_adjustment`), `user_id`, and `reason`.
- **Physical Stock Count (Cycle Count)**:
  - `storekeeper` performs barcode scanning or desktop grid input for regular stock counts.
  - Generates variance report comparing expected system stock vs physical count.
  - `manager` approval required to post final inventory adjustments.
- **Batch & Expiry Date Management**:
  - Tracking lot numbers and expiration dates for perishable items with FEFO (First-Expired, First-Out) warnings.

---

## 7. Offline Synchronization Engine & Fault Tolerance

Oshowo is architected **Offline-First**. The app operates fully without internet connectivity; all transactions, inventory edits, and audit logs are recorded locally to SQLite and queued for synchronization.

```
+-----------------------------------------------------------------------------------+
|                        LOCAL OFFLINE OPERATION (SQLite)                           |
|  - Read Catalog & Product Prices                                                  |
|  - Process POS Sales & Update Inventory                                           |
|  - Write Mutations to Local `sync_queue` Table                                    |
+------------------------------------+----------------------------------------------+
                                     |
                         [ Background Sync Worker ]
                                     |
              +----------------------v----------------------+
              |  Internet Connection Available?             |
              +----------+-----------------------+----------+
                         | YES                   | NO
                         v                       v
              +----------------------+  +----------------------+
              | Push `sync_queue`    |  | Retry with           |
              | items to REST API    |  | Exponential Backoff  |
              +----------+-----------+  +----------------------+
                         |
              +----------v-----------+
              | Pull Remote Changes  |
              | (Products, Prices)   |
              +----------------------+
```

### 7.1 Sync Engine Specification

1. **Transactional Sync Queue (`sync_queue` Table)**:
   - Contains queued mutation records with schema: `id`, `type`, `payload` (JSON string), `created_at`, `synced_at`, `retry_count`, `last_retry_at`.
2. **Conflict Resolution Matrix**:

| Data Type | Resolution Rule | Rationale |
| :--- | :--- | :--- |
| **Sales & Transactions** | `local_wins` | Sales completed on a store terminal offline are canonical and must never be discarded. |
| **Product Master & Prices** | `remote_wins` | Master product catalog, pricing updates, and store settings pushed from central admin server overwrite local records. |
| **Inventory Stock Level** | `delta_merge` | Stock changes calculated based on quantity delta log adjustments to avoid overwriting concurrent offline sales from multiple terminals. |

3. **Exponential Backoff & Network Recovery**:
   - Retry intervals escalate dynamically (e.g. 2s, 5s, 15s, 60s, max 5 mins) with random jitter to prevent server thundering herd upon internet reconnection.
4. **Data Integrity & Crash Resiliency**:
   - SQLite `WAL` (Write-Ahead Logging) mode prevents corruption during power outages.
   - Automatic local hourly database snapshots created in encrypted backup directory.

---

## 8. Transactions, Refunds, Voids & Audit Logging

### 8.1 Transaction Management & Search

- **Comprehensive Filter Matrix**: Search transactions by Order ID, Sales Rep Name, Date/Time range, Payment Method, Order Status (`completed`, `cancelled`, `refunded`), or Customer Phone.
- **Reprint & Electronic Receipt Resend**: One-click re-printing of thermal receipts or sending PDF e-receipts via SMS/Email queue.

### 8.2 Voids & Refund Workflows

```
                          +------------------------+
                          | Customer Requests Return|
                          +-----------+------------+
                                      |
                          +-----------v------------+
                          | Scan Receipt Barcode   |
                          +-----------+------------+
                                      |
                          +-----------v------------+
                          | Select Items to Refund |
                          +-----------+------------+
                                      |
                          +-----------v------------+
                          | Manager Authorization  |
                          +-----------+------------+
                                      |
                    +-----------------+-----------------+
                    |                                   |
         +----------v----------+             +----------v----------+
         | Option A: Restock   |             | Option B: Scrap     |
         | (Return to Inventory)|             | (Damaged/Expired)   |
         +----------+----------+             +----------+----------+
                    |                                   |
                    +-----------------+-----------------+
                                      |
                          +-----------v------------+
                          | Issue Cash / Card      |
                          | Refund or Store Credit |
                          +------------------------+
```

1. **Cart Item Deletion & Order Voids**:
   - Deleting an item from an active cart or canceling an in-progress transaction requires Manager authorization if threshold exceeded and logs an audit entry.
2. **Receipt-Backed Refunds**:
   - Refunds require scanning original thermal receipt barcode or entering transaction ID.
   - Prevents double refund fraud by tracking returned item quantities directly against original transaction line items.
3. **Restock vs. Scrap Decisioning**:
   - Operator selects returned item condition: *Restockable* (adds item back to local inventory) or *Damaged/Expired* (logs item as scrapped stock expense).
4. **Tamper-Evident Audit Logging**:
   - All critical actions (drawer open without sale, discount applied, price override, line item deletion, login failure, DB export) write to an immutable local audit log, synced to the central compliance server.

---

## 9. Customer Relationship Management (CRM) & Loyalty

- **Instant Customer Lookup**: Rapid phone number, name, or customer barcode search at the checkout screen (`sales_rep`, `manager`).
- **Customer Profiles & Purchasing Insights**: Displays customer purchase history, total lifetime value, preferred product categories, and active credit balance.
- **Store Credit & Debt Ledger (Pay Later)**:
  - Account-based credit limits for approved institutional or trusted store customers.
  - Credit sales generate ledger entries tracking outstanding payments and payment due dates.
- **Tiered Loyalty Program Engine**:
  - Earn points per dollar spent (e.g. 1 point per $10.00).
  - Redeem points at checkout for instant cash discounts or promotional gift items.

---

## 10. Analytics, Reporting & Executive Dashboard

The desktop app features a real-time store dashboard for Managers and operational staff.

```
+-----------------------------------------------------------------------------------+
| REAL-TIME STORE DASHBOARD | Branch: Main Store | Date: 2026-08-27                 |
+-----------------------------------------------------------------------------------+
| TODAY'S REVENUE     | TOTAL TRANSACTIONS  | AVERAGE BASKET     | PENDING SYNC     |
| $3,450.80           | 142 Orders          | $24.30             | 0 Queued (100%) |
+---------------------+---------------------+--------------------+------------------+
| HOURLY SALES VELOCITY (GRAPH)                                                     |
| $800 |        _/\_                                                                |
| $400 |   _/\_/    \/\_                                                            |
| $0   +----------------------------------------------------> (08:00 - 21:00)       |
+-----------------------------------------------------------------------------------+
| PAYMENT BREAKDOWN        | TOP SELLING PRODUCTS                                   |
| - Cash:     $1,820 (52.7%)| 1. Organic Milk (1L)      - 84 units ($378.00)       |
| - Card:     $1,230 (35.6%)| 2. Fresh Bread            - 62 units ($186.00)       |
| - Transfer:   $400.80(11.6%)| 3. Arabica Coffee (500g)  - 18 units ($252.00)       |
+-----------------------------------------------------------------------------------+
```

### 10.1 Reporting Suite

1. **Sales & Financial Reports**:
   - Daily Sales Summary (Gross Sales, Net Sales, Tax Collected, Total Discounts, Tender Breakdown).
   - Hourly Revenue Velocity & Peak Customer Traffic Analysis.
   - Profit Margin Estimator (Gross Margin breakdown available to `manager`).
2. **Staff Performance Metrics**:
   - Sales total per sales rep, average checkout time, total discounts granted.
3. **Inventory Analytics**:
   - Fast-moving vs. slow-moving stock (ABC Inventory Analysis), reorder warnings, total inventory valuation at cost & retail prices (accessible by `storekeeper` and `manager`).
4. **Multi-Format Exporting**:
   - Reports can be exported as PDF documents, CSV/Excel spreadsheets, or printed directly to thermal printers as text reports.

---

## 11. System Administration, Diagnostics & Compliance

- **Hardware Diagnostic Console**:
  - Built-in diagnostic tab testing thermal printer connection status, cash drawer kick test, barcode scanner ping, network latency, and local database health check.
- **Remote Configuration & Feature Toggles**:
  - Store configuration updates (tax rates, store policy text, receipt logos, operational feature flags) pushed seamlessly from cloud backend.
- **PCI-DSS & Data Privacy Readiness**:
  - No raw credit card primary account numbers (PAN) or sensitive cardholder data stored on local disk.
  - Password hashes use Argon2/Bcrypt; local session tokens stored in platform OS Keyring.
- **Automated Desktop Updates**:
  - Integrated Tauri Updater featuring cryptographic signature validation (`Ed25519` keys) ensuring software updates are authentic, untampered, and applied seamlessly in background.

---

### Document Control & Versioning

- **Document Version**: 2.1.0 (Revised Roles & Cash Operations Specification)
- **Target Platform**: Oshowo Desktop (Tauri v2 + Vue 3 + SQLite)
- **Authorized Desktop Roles**: `manager`, `storekeeper`, `sales_rep`
- **Cloud Admin Portal Scope**: Store Owners & Global Administrators
