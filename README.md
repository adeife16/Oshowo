# 🖥️ A. Admin Dashboard (Web)
Stack: Next.js (frontend) + Node.js (Express API) + PostgreSQL
Purpose: Central management of stores, users, settings, analytics

Modules:
Multi-Store Management

View/create/edit stores

Assign users and roles

Inventory Control

Global or per-store product management

Product image upload (via Backblaze B2)

User & Role Management

Owner, Manager, Storekeeper, Sales Rep roles

JWT-based auth with role checks

Sales Reports

View daily, weekly, monthly reports

Export to PDF/CSV

Audit Logs

Track all admin/user actions

Sync Monitor

View sync history from POS devices

#📱 B. Mobile POS (Vue.js + Capacitor)
Offline-first with local SQLite

Modules:
Sales Interface

Add products, calculate totals, apply discounts

Receipts

Generate & print receipts via Bluetooth/WiFi

Local Inventory

Load stock data from cloud

Sync Engine

Track offline actions

Background sync via HTTP to API

Local Logs & Activity Tracking

#💻 C. Desktop POS (Vue.js + Electron)
Same functionality as mobile POS, tailored for keyboard/mouse

Modules:
Offline Transactions

Fast entry & offline receipt printing (thermal printer)

Local Inventory

Loaded from server, stored in SQLite

Sync Engine

Same queue mechanism as mobile POS

Daily Summary View

Day-close reports, summary charts

🌐 D. Backend API (Node.js + Express)
Handles all sync, admin, and dashboard operations

Modules:
Auth & Roles

Custom JWT with refresh token rotation

Sync API

Receives queued data from POS

Pushes back updated data (inventory, prices)

File Upload

Accept product images, upload to Backblaze B2

Queue System

Redis for sync job queuing

Background workers for conflict resolution

Activity Logs & Audit Trails

All critical actions logged with device/user info

🧱 E. Database (PostgreSQL)
Hosted on the same VPS

Schema Highlights:
stores, users, store_users, products, transactions

sync_logs, devices, inventory, sales, activity_logs

files (for B2 links)

🗂️ F. File Storage (Backblaze B2)
Used for:

Product images

Store logos

Receipts (optional PDFs)

Files uploaded from the backend API, stored with public URLs, linked to DB.

💬 G. Sync Engine Design (POS <-> Server)
Key Concepts:
Local change queue: each POS logs unsynced actions

Payload example:

json
Copy
Edit
{
  "deviceId": "android-pos-001",
  "storeId": "store-abc",
  "actions": [
    { "type": "SALE", "data": { ... }, "timestamp": "..." }
  ]
}
Redis Queue:

Sync requests are added to syncQueue

Workers pull, validate, and update central DB

🔐 3. Security and Access Control
Area Approach
Auth Custom JWT (access + refresh)
Device Binding Devices linked to store + device ID
Role-Based Access Owners, Managers, Storekeepers, Sales Reps
API Security HTTPS, rate-limiting, auth middleware
File Upload Authenticated POST → B2, then store URL in DB

📈 4. Reporting and Analytics (Dashboard)
Store-wise performance

Product ranking

POS device performance & logs

Sync status and issues

Profit & loss by time and store
