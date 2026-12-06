# Oshowo Sync Spike Plan

**Status:** Draft 2 (solo plan with Claude; test devices confirmed)
**Covers:** Server step S6 and mobile step M-A (planned and built together)
**Based on:** `01-oshowo-server-spec.md` section 8, `03-mobile-pos-spec.md` section 6
**Duration:** about 4 weeks (20 working days), solo with Claude's help, hard stop. Devices confirmed: one Android Go (1 to 2 GB) and one mid-range phone.

---

## 1. Why this spike exists

Sync is the one part of Oshowo that can sink the product: a single lost sale or a stock number that silently drifts destroys a merchant's trust. The new design (append-only events, server-computed stock, server-assigned ordering) removes most conflict logic, but it is unproven. The spike proves it on real phones and a real database **before** the dashboard, reports and screens depend on it.

### 1.1 Questions the spike must answer
1. Does the event and movement model keep stock and ledgers correct under every failure we can simulate?
2. Is the push/pull protocol small and fast enough for poor connections and low-end phones?
3. Is SQLite with SQLCipher and WAL safe against power loss and kills mid-sale on target devices?
4. Do we **build** the sync engine ourselves or **adopt** one (PowerSync, ElectricSQL, or similar)?
5. Are the parameters sensible: batch size, retry timings, snapshot page size, tombstone retention, offline window?

### 1.2 Non-goals
- Final UI, receipts, printing, reports, dashboard screens
- Full auth (the spike uses a simplified device token, but with the real shape)
- Performance tuning beyond measuring against budgets
- Payments of any kind

---

## 2. What gets built

### 2.1 Scope (vertical slice)

| Area | In the spike |
|---|---|
| Events | `sale.created`, `stock.restocked`, `stock.damaged`, `stock.adjusted`, `ledger.repayment`, `sale.voided` |
| Reference data | `products`, `categories`, `stock_levels`, `customers`, store settings, device status |
| Server | Baseline tables for the sync slice, push handler, pull endpoint, snapshot endpoint, `change_log` triggers, stock drift checker, flag assignment |
| Client library | `@oshowo/sync-core` (outbox, cursors, retry, clock offset, snapshot resume) and a minimal React Native harness app |
| Test tooling | Node simulation harness with fault injection, plus a two-phone manual script |

### 2.2 What is production-shaped vs throwaway
- **Keep (written to production standard):** `@oshowo/contracts` event schemas, server push/pull handlers, `sync-core`, SQL migrations, the scenario test suite.
- **Throwaway:** the harness app UI, the simplified device token, scripts for load generation.

### 2.3 Where it lives
Branch `spike/sync` in each of `oshowo-server`, `oshowo-mobile` and `oshowo-shared`, working against locally linked shared packages and released as a pinned version once green. Server runs against a staging Postgres created from clean baseline migrations (node-pg-migrate). Nothing from the old basic sync is reused.

---

## 3. Design under test

### 3.1 Server side

**Push handler (per event, own transaction)**
```
1. Validate event against contracts schema           → else reject (dead letter)
2. Authorise: device active, store matches token, user has permission
3. INSERT INTO events (...) ON CONFLICT (id) DO NOTHING
     if 0 rows inserted → return "duplicate"
4. Apply by type:
     sale.created   → sales, sale_items, payments, stock_movements (type=sale),
                      customer_ledger if credit
     stock.*        → stock_movements
     ledger.*       → customer_ledger
     sale.voided    → reversal row + reversing movements and ledger entry
5. Update stock_levels inside the same transaction
     (UPDATE ... SET quantity = quantity + delta; INSERT if missing)
6. Assign flags:
     quantity < 0 after update          → negative_stock
     product missing/deleted            → deleted_product
     unit_price != current price        → price_mismatch (informational)
     |device_time + offset - now| > 10m → clock_skew
7. Write change_log rows for stock_levels changes (store scope)
8. Return accepted | flagged
```

**Concurrency rule:** stock updates use a single atomic `UPDATE ... quantity = quantity + $delta`, never read-modify-write, so two simultaneous pushes cannot lose an update. Row locking order is by `(store_id, product_id)` within a transaction to avoid deadlocks when a sale has many items.

**Pull handler**
```
SELECT seq, table_name, row_id, op, version
FROM change_log
WHERE business_id = $b AND (store_id IS NULL OR store_id = $s) AND seq > $cursor
ORDER BY seq LIMIT $limit
```
Rows are then materialised from their tables (collapsing multiple changes to the same row within the page to the latest). Tombstones are returned as `op: delete`.

**Snapshot handler:** keyset pagination by primary key per table, with a `snapshot_cursor` captured **before** the first page (so changes made during the snapshot are replayed by the first normal pull).

### 3.2 Client side (`sync-core`)
- `outbox` table with statuses `pending | sending | sent | rejected`.
- A single-flight sync loop: push all pending (batches of 50) then pull until `has_more=false`.
- Cursor and clock offset stored in `sync_state`; cursor advanced only after the page is committed locally.
- Backoff with jitter; network errors never change event status.
- Stock display = server `stock_levels` + unsynced local movements.
- Snapshot resume using stored page tokens.

### 3.3 Shared contracts
Zod schemas for each event and each pull row type live in `@oshowo/contracts`. Client and server import the same file, which ends field-name drift.

---

## 4. Test strategy

### 4.1 Layer 1: deterministic scenario tests (Node, real Postgres)
A harness simulates N devices, each with a real SQLite (better-sqlite3 with the same schema as the app) and the real `sync-core`. A **fault-injecting transport** sits between each device and the server and can:

- drop the request before reaching the server
- drop the **response after the server committed** (the dangerous one)
- duplicate a request
- delay and reorder requests
- cut a pull or snapshot page in half
- skew the device clock by any offset or jump it backwards

### 4.2 Layer 2: randomised (property-based) tests
Generate random scripts: many devices, random sales/restocks/damage/repayments/voids, random go-offline and come-online times, random faults, random admin edits (price change, product delete, restock) in between. After every device finishes syncing, assert the **invariants**:

| ID | Invariant |
|---|---|
| I1 | Every event created on any device exists on the server exactly once (accepted, flagged, or in the dead-letter list with a reason) |
| I2 | For every `(store, product)`: `stock_levels.quantity = SUM(stock_movements.qty_delta)` |
| I3 | Server quantity + each device's unsynced movements = the number that device shows |
| I4 | After full sync, every device's local reference data equals the server's (products, prices, levels) |
| I5 | `customer balance = SUM(customer_ledger.amount)` on server and, after sync, on devices |
| I6 | No sale exists without its items and movements; no item row without a sale |
| I7 | Replaying the entire push log a second time changes nothing |
| I8 | Cursor monotonicity: a device never receives a change older than its cursor |
| I9 | Voided sales: movements and ledger fully reversed, no double reversal |

Run at least **1,000 random scripts** in CI per commit (about 5 minutes) and **50,000 nightly**. Any failing seed is stored as a permanent regression test.

### 4.3 Layer 3: real phones (two-phone manual script)
Executed with at least two physical Android devices (one Android Go, one mid-range) over real mobile data and with airplane mode toggles. Results recorded in a table with pass/fail and screenshots.

### 4.4 Layer 4: load and size
Simulated 500 devices, each pushing every minute for an hour, plus 20 devices doing initial sync of a 20,000-product catalogue at the same time. Measure latency, error rate, DB CPU, locks, and payload bytes.

---

## 5. Scenarios and pass criteria

All must pass. Scenarios 1 to 12 run in Layer 1 (deterministic) and, where marked, Layer 3.

| # | Scenario | Pass criteria | Phones? |
|---|---|---|---|
| 1 | Two offline devices sell the last unit, then sync | Stock −1, both sales stored, flagged `negative_stock`, alert created | Yes |
| 2 | Same push batch delivered 5 times (timeouts) | Exactly one copy of each event; later pushes return `duplicate` | |
| 3 | **Response lost after server commit**, client retries | No duplicates, outbox marked sent after retry | Yes |
| 4 | Device clock 3 hours fast, then 3 hours slow | Ordering by `received_at`/`seq` correct; `clock_skew` flagged; no rejection | Yes |
| 5 | Clock jumps backwards 2 hours mid-session | Events still saved; app flags and prompts sync | Yes |
| 6 | Admin deletes a product while device sells it offline | Sale accepted, flagged `deleted_product`, item snapshot intact, tombstone arrives | Yes |
| 7 | Admin changes price while device offline | Sale keeps device price, flagged `price_mismatch` (informational), device receives new price | |
| 8 | Initial sync interrupted (airplane mode, app kill) | Resumes from last page; final data identical to server | Yes |
| 9 | Catalogue changes during initial sync | After snapshot plus first pull, no missing or stale row | |
| 10 | App killed mid-sale (during DB transaction) | Sale fully present with items, movements, outbox entry, or entirely absent | Yes |
| 11 | Power loss simulation (kill -9 and, on phones, battery pull or forced restart) repeated 50 times | DB opens, integrity check passes, no partial sales | Yes |
| 12 | Device locked on server while offline; later syncs | Lock enforced at that sync; events created before lock accepted, after lock quarantined | |
| 13 | Offline beyond `max_offline_days` | Sync-required mode, no new events created, data kept; normal after sync | Yes |
| 14 | Tombstone retention exceeded (cursor too old) | `RESYNC_REQUIRED`, safe full resync, unsynced events preserved and then pushed | |
| 15 | Large backlog: 5,000 pending events pushed after a week offline | Completes in batches, resumable, no memory spike over budget | Yes |
| 16 | Malformed event in a batch of 50 | 49 accepted, 1 rejected into dead letter with reason; batch not blocked | |
| 17 | Void on one device of a sale made on another | Reversal correct; stock and ledger consistent; no double void if both devices void | |
| 18 | Credit sale and repayment on separate offline devices | Customer balance correct after both sync, in any order | |
| 19 | Concurrent pushes from 20 devices selling the same product | No deadlocks; final quantity equals the sum; p95 within budget | |
| 20 | Stock drift checker with deliberately corrupted `stock_levels` | Checker detects, reports exact difference, repair command restores | |

---

## 6. Performance and size budgets (measured, not assumed)

| Metric | Budget |
|---|---|
| Push of 50 events | p95 < 1.5 s server-side; request under 30 KB gzipped |
| Pull page of 500 rows | p95 < 1 s; under 150 KB gzipped |
| Typical store day (150 sales) | Total sync traffic under 200 KB gzipped |
| Initial sync, 20,000 products | Under 6 MB total gzipped; completes on a 3G-class link in under 5 minutes |
| Complete sale write on 2 GB phone (SQLCipher + WAL) | Under 200 ms |
| Memory during 5,000-event push | Under 250 MB total app memory |
| 500 devices, 1 push/min | CPU under 60% on a modest managed Postgres; no lock waits above 200 ms |

If a budget is missed, the report records the cause and a recommended fix (batching size, columns trimmed, indexes, compression).

---

## 7. Build vs buy evaluation (time-boxed to 2 days)

**Candidates:** PowerSync, ElectricSQL, and one lightweight alternative (for example a CRDT/replication library) if time allows. Evaluated **before** writing pull-side code, in days 1 to 2.

| Criterion | Weight | Question |
|---|---|---|
| Custom write handling | High | Can pushes run **our own** handlers (movements, flags, ledger) rather than raw row upserts? |
| Server-authoritative derived data | High | Can stock quantity be computed server-side and synced down as read-only? |
| Postgres source of truth | High | Works with our schema and node-pg-migrate migrations? |
| Multi-tenant scoping | High | Per-store sync rules without copying tenant data to every device? |
| React Native + SQLCipher | High | Compatible with encrypted SQLite and our target Android versions? |
| Low-end device footprint | High | APK size, memory, battery on a 2 GB phone |
| Offline policy control | Medium | Can we enforce the offline window, device lock, version gate? |
| Data efficiency | Medium | Delta size, compression, initial sync strategy |
| Hosting and cost | Medium | Self-host option, price at 500 businesses, vendor lock-in |
| Maturity and support | Medium | Maintenance activity, licence, community, documentation |
| Debuggability | Medium | Can we see queue, errors, and replay a bad event? |

**Method:** read docs, build a 3-hour proof for each candidate using the sale-plus-restock flow, score each criterion 0 to 3, record blockers. **Decision rule:** adopt only if it scores at least as well as our own design on all **High** criteria and saves a meaningful amount of work (estimated more than 3 weeks of build and maintenance) at acceptable cost. Otherwise proceed with our design.

The outcome is a one-page decision note (D6 in the server spec) added to the repo.

---

## 8. Plan for a solo builder working with Claude (4 weeks)

### 8.1 How we work (step by step)
Every step follows the same loop so progress is always verifiable:

1. **Claude** produces the code, migration, or test for the step (small, reviewable pieces) plus a short "how to run and what you should see" note.
2. **You** run it, then paste back the output, errors, or screenshots.
3. **Claude** diagnoses, fixes, and extends the tests. The step is **done only when its listed tests pass**.
4. Commit with the step ID in the message (for example `SP-3.2`). Nothing starts on the next step with red tests.

Claude writes most of the code and tests; you run them, operate the phones, make decisions, and handle anything needing your accounts and hardware. Claude cannot touch your staging database or phones, so results must be pasted back.

### 8.2 Scope control for a solo builder
To keep this at four weeks, the scenarios are split:

| Tier | Scenarios | Rule |
|---|---|---|
| **Must pass before GO** | 1, 2, 3, 4, 6, 8, 10, 11, 16, 17, 18, 19 | Blockers |
| **Should pass** | 5, 7, 9, 12, 13, 14, 15, 20 | Run in the harness; phone runs only for 13 and 15 |
| Layer 4 load test | 50 devices instead of 500, 10 minutes instead of 1 hour | Extrapolate and note the limit |
| Property-based runs | 1,000 seeds per commit locally, 20,000 overnight on your machine | CI can come later |

### 8.3 Week by week

**Week 1: Foundations and decision**
| Step | Task | Done when |
|---|---|---|
| SP-1.1 | `oshowo-shared` repo with `contracts` and `sync-core` packages, build, tests, packed-install check | `pnpm verify` passes and a separate project can install and import the packages |
| SP-1.2 | Archive old migrations; baseline migrations for the sync slice (events, change_log, stock_movements, stock_levels, sales, sale_items, payments, customers, customer_ledger, devices) | Migration up/down clean on a fresh DB |
| SP-1.3 | Zod schemas for every event and pull row | Schemas compile and have example fixtures |
| SP-1.4 | Build-vs-buy research and **two** short proofs (PowerSync, ElectricSQL), timeboxed to 2 days | One-page decision note committed |
| SP-1.5 | Device-side SQLite+SQLCipher+WAL timing test on the Android Go phone (insert a 5-item sale 500 times) | Timing table recorded; budget check against 200 ms |

*Gate 1:* if an existing engine clearly wins (section 7), stop and re-plan; otherwise continue with our design.

**Week 2: Server push and the simulation harness**
| Step | Task | Done when |
|---|---|---|
| SP-2.1 | Push handler: validate, authorise (simplified token), idempotent insert, sale and stock handlers, atomic `stock_levels` update | Unit tests pass |
| SP-2.2 | Flags, ledger and credit sales, voids | Scenarios 1, 16, 17, 18 pass at server level |
| SP-2.3 | Node harness: N simulated devices with better-sqlite3 and real `sync-core` outbox | Two simulated devices sync cleanly |
| SP-2.4 | Fault-injecting transport (drop before, drop response after commit, duplicate, delay, reorder, clock skew) | Scenarios 2, 3, 4 pass |
| SP-2.5 | Invariant checkers I1 to I9 | Checkers run after every scenario |

**Week 3: Pull, snapshot, property tests, locking**
| Step | Task | Done when |
|---|---|---|
| SP-3.1 | `change_log` triggers and pull handler with tombstones | Scenarios 6 and 7 pass |
| SP-3.2 | Snapshot endpoints with keyset pagination and resume; replay of changes made during snapshot | Scenarios 8, 9, 14 pass |
| SP-3.3 | Device status, lock enforcement, offline-window logic, clock-jump handling, drift checker | Scenarios 5, 12, 13, 20 pass |
| SP-3.4 | Property-based random runner with stored failing seeds | 1,000 seeds green |
| SP-3.5 | Concurrency review: ordered locking, indexes, 20-device simultaneous push | Scenario 19 passes without deadlocks |

**Week 4: Real phones, load, report**
| Step | Task | Done when |
|---|---|---|
| SP-4.1 | Minimal React Native harness app on the two phones using the real `sync-core` | Both phones sync with staging |
| SP-4.2 | Two-phone script: scenarios 1, 3, 4, 6, 8, 10, 11 (50 forced kills), 13, 15 | Results table filled with screenshots |
| SP-4.3 | Reduced load test (50 devices) and payload size measurements | Budgets table filled |
| SP-4.4 | Fix round: failures from 4.2 and 4.3, re-run affected tests | All must-pass scenarios green |
| SP-4.5 | 20,000-seed overnight run; spike report; spec amendments; go/no-go | Report committed |

### 8.4 Slack and slip rules
- Weeks 2 and 3 can each slip by 2 days; week 4 contains 2 days of fixes already.
- If the timeline will exceed 5 weeks, cut Layer 4 and the "should pass" phone runs first. **Never cut** scenarios 3 (response lost after commit), 10 and 11 (kills mid-sale), or the invariant checks.
- If you can only work part-time, multiply durations accordingly; the gates and tests do not change.

## 9. Deliverables

1. **Working code:** server sync module, `sync-core`, `contracts`, migrations, across the four repos, reviewed and merged to `main` behind `/api/v1/sync`.
2. **Test suite:** scenario tests, property-based runner, load scripts, with CI wiring and the stored regression seeds.
3. **Spike report** (markdown), containing:
   - results table for all 20 scenarios and invariants
   - measured budgets versus targets
   - build-vs-buy decision note
   - recommended parameters (batch size, backoff timings, page sizes, tombstone retention, offline window defaults, WAL `synchronous` setting)
   - list of defects found and fixed, and any unresolved risks
4. **Spec updates:** amendments to the server and mobile specs for anything learned.
5. **Go/no-go recommendation** with reasons.

---

## 10. Exit criteria

**GO (proceed to full build)** when all of the following hold:
- Scenarios 1 to 20 pass, including all phone scenarios on both devices
- Invariants I1 to I9 hold across 50,000 random scripts with zero failures
- Zero lost or duplicated sales in the fault-injection suite, including "response lost after commit"
- 50 forced kills during sale writes produce zero corrupt or partial sales
- Budgets in section 6 are met, or each miss has a measured, accepted fix
- Build-vs-buy decision recorded

**NO-GO or CHANGE** if any invariant fails and cannot be fixed within the spike, or low-end phones cannot meet sale-write and memory budgets. Fallback options in that case: simplify (larger batches, fewer synced tables), adopt a third-party engine for the pull side, or reduce SQLCipher scope to field-level encryption of sensitive columns.

---

## 11. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| SQLCipher slows low-end phones | Slow sales | Measure early (day 1 to 2); fallback to field-level encryption or encrypt only sensitive tables |
| Postgres lock contention on popular products | Slow pushes at peak | Atomic delta updates, ordered locking, test 19, optionally batch movements per product |
| `change_log` growth | DB bloat | Retention job after 90 days; partition by month if needed |
| Tombstone and cursor edge cases | Missed deletes | Scenario 14; `RESYNC_REQUIRED` tested with forced old cursors |
| Real-phone differences (OEM battery killers) | Background sync stops | Foreground sync on app open as the main path; document manufacturer settings; measure |
| Underestimating harness work | Spike slips | Harness built first (week 2), property tests reuse it |
| Prototype code temptation | Old model leaks in | Spike starts from clean schema and contracts; old sync code deleted |
| Solo builder, single point of failure | Delays, blind spots | Strict step loop (8.1), tests as the source of truth, regular commits, scope tiers in 8.2 |
| Claude cannot see staging or phones | Slower diagnosis | Always paste exact output, logs, and screenshots; a diagnostics export script is built in SP-4.1 |

---

## 12. Resources needed

- **You** (builder and phone operator) for about 4 weeks, plus Claude for code, tests and review
- **Test devices (confirmed):** one Android Go phone (1 to 2 GB RAM) and one mid-range Android phone; add an Android 8 phone if one can be borrowed
- Staging Postgres (paid tier, not a sleeping free instance) and a staging API instance
- A mobile data SIM for real-network tests (not Wi-Fi only) and a USB cable for debugging
- Your development machine running Postgres locally for the harness and overnight random runs
- A USB or Bluetooth printer is **not** needed for the spike

## 13. Decision register

| ID | Decision | Default | Status |
|---|---|---|---|
| SP1 | Spike duration and hard stop | About 4 weeks, solo with Claude | **Decided** |
| SP2 | Include build-vs-buy evaluation | Yes, 2-day box | Open |
| SP3 | Which engines to evaluate | PowerSync and ElectricSQL (plus one more if time) | Open |
| SP4 | Test devices available | One Android Go and one mid-range phone | **Decided** |
| SP5 | Team availability | Solo with Claude, about 4 weeks | **Decided** |
| SP6 | Go/no-go owner | You, based on the spike report | Open |
| SP7 | Tier split for scenarios (8.2) | Must-pass 12, should-pass 8, reduced load test | Open |
