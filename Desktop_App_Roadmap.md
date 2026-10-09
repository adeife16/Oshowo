# Oshowo Desktop POS App - Development Roadmap

This document outlines the screens, features, and core requirements for the Oshowo Desktop POS application based on the project specifications. It serves as a blueprint for development.

## 1. Technical Foundation
- **Framework:** Tauri with Vue.
- **Database:** SQLite for local offline storage.
- **Architecture:** Offline-first design with a custom background Sync Engine communicating with the Express API.
- **Authentication:** JWT-based (issued offline, refreshed on sync) with device binding.

---

## 2. Screens & UI Components

### 2.1. Authentication & Login Screen
- **Features:**
  - Email/Password login (caches JWT token for offline use).
  - PIN-based quick login for sales reps.
  - Device binding verification (ensures the device is registered to the specific store).
  - Visual indicator of internet connectivity / sync status.

### 2.2. Main POS / Sales Screen (Kiosk-style Full-screen)
This is the primary interface optimized for touch and mouse, using a minimalist design with large buttons.
- **Product Catalog Panel:**
  - Searchable product list with smart barcode scanner input.
  - Visual grid/list of products with images and pricing.
  - Real-time stock visibility and low-stock indicators on product cards.
- **Cart & Order Management:**
  - Add/remove items and adjust quantities.
  - Auto-calculate discounts, taxes, and totals.
  - Cart hold/resume functionality.
- **Checkout Flow:**
  - Multi-payment method support (cash, card, transfer).
  - Optional field to add customer name or phone number.
  - Trigger receipt generation (print or save as PDF).

### 2.3. Inventory Management Screen (Manager Role Only)
- **Features:**
  - List of all local products.
  - Adjust stock levels (restock, damage, returns).
  - View stock movement history.
  - Display reorder alerts and low-stock warnings.

### 2.4. Transactions & History Screen
- **Features:**
  - View all local transactions and sales recorded per sales rep/device.
  - Filter by date, payment method, or product.
  - Receipt reprinting or PDF download.
  - Process refunds or void transactions (with reason logging).

### 2.5. Daily Summary & Closing Screen
- **Features:**
  - End-of-day dashboard showing: Total sales, most sold products, opening/closing stock, and cash count.
  - Form for managers to submit the daily closing report.

### 2.6. Sync Monitor & Settings Screen
- **Sync Management:**
  - UI badge/icon showing current sync status (Synced, Pending, Offline, Error).
  - Sync queue list and error logs (to view failed syncs).
  - "Force Sync Now" manual trigger button.
- **Printer Configuration:**
  - Search and connect to Bluetooth, USB, or Wi-Fi thermal printers.
  - Configure receipt logo and custom footer text.
- **App Settings:**
  - Toggle light/dark mode theme (optionally match store branding).
  - Sidebar menu configuration (expandable/collapsible).

---

## 3. Core Background Processes

### 3.1. Offline-First Sync Engine
- **Local Sync Queue:** All mutations (sales, inventory adjustments) are saved locally to SQLite (`sync_queue`) with timestamps.
- **Background Worker:** Automatically attempts to push data to the backend when an internet connection is detected.
- **Retry Logic:** Exponential backoff for failed sync attempts.
- **Conflict Handling:** Implements last-write-wins (based on timestamp) or flags for manager override during stock count mismatches.

### 3.2. Security & Data Integrity
- Role-Based Access Control (RBAC) enforced on the UI level (e.g., Sales Reps cannot access settings or inventory modifications).
- Encrypted local DB files (optional upgrade) and encrypted JWT storage via Secure Storage plugins.
- Audit logging of all local actions (logins, refunds, inventory changes) for sync to the central server.
