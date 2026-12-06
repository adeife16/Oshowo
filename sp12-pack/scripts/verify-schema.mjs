// Checks the baseline schema behaves as designed. Runs inside a transaction that is
// rolled back, so it leaves no data behind. Usage: node scripts/verify-schema.mjs
import "dotenv/config";
import pg from "pg";
import { randomUUID } from "node:crypto";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

let failures = 0;
const pass = (name) => console.log(`  PASS  ${name}`);
const fail = (name, why) => {
	failures++;
	console.log(`  FAIL  ${name}${why ? `  (${why})` : ""}`);
};

/** Runs sql inside a savepoint; resolves to { ok, error } and keeps the outer transaction usable. */
async function attempt(sql, params = []) {
	await client.query("SAVEPOINT s");
	try {
		const res = await client.query(sql, params);
		await client.query("RELEASE SAVEPOINT s");
		return { ok: true, res };
	} catch (error) {
		await client.query("ROLLBACK TO SAVEPOINT s");
		return { ok: false, error };
	}
}
const expectOk = async (name, sql, params) => {
	const r = await attempt(sql, params);
	r.ok ? pass(name) : fail(name, r.error.message);
	return r;
};
const expectFail = async (name, sql, params, code) => {
	const r = await attempt(sql, params);
	if (r.ok) return fail(name, "statement succeeded but should have failed");
	if (code && r.error.code !== code) return fail(name, `wrong error ${r.error.code}: ${r.error.message}`);
	pass(name);
};

try {
	await client.query("BEGIN");

	console.log("Tables");
	const expected = [
		"businesses", "users", "files", "stores", "memberships", "membership_stores",
		"membership_permission_overrides", "devices",
		"device_pairing_codes", "refresh_tokens", "password_resets", "categories", "products",
		"stock_movements", "stock_levels", "customers", "shifts", "sales", "sale_items", "payments",
		"sale_reversals", "customer_ledger", "events", "change_log", "device_sync_status",
		"audit_logs", "email_outbox", "flag_reviews", "stocktakes", "stocktake_lines",
	];
	const { rows } = await client.query(
		"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
	);
	const have = new Set(rows.map((r) => r.table_name));
	const missing = expected.filter((t) => !have.has(t));
	missing.length ? fail("all tables exist", `missing: ${missing.join(", ")}`) : pass(`all ${expected.length} tables exist`);
	const legacy = ["roles", "permissions", "transactions", "inventory", "store_daily_kpis", "countries"];
	const leftover = legacy.filter((t) => have.has(t));
	leftover.length ? fail("no legacy tables", leftover.join(", ")) : pass("no legacy tables remain");

	// ---- fixtures ----
	const biz = (await client.query("INSERT INTO businesses (name, slug) VALUES ('Test Co', $1) RETURNING id", [`t-${randomUUID()}`])).rows[0].id;
	const storeA = (await client.query("INSERT INTO stores (business_id, name) VALUES ($1, 'Store A') RETURNING id", [biz])).rows[0].id;
	const storeB = (await client.query("INSERT INTO stores (business_id, name) VALUES ($1, 'Store B') RETURNING id", [biz])).rows[0].id;
	const user = (await client.query("INSERT INTO users (full_name, username, password_hash) VALUES ('Ada', $1, 'x') RETURNING id", [`u${Date.now()}`])).rows[0].id;
	const dev = (await client.query("INSERT INTO devices (business_id, store_id, name, platform) VALUES ($1,$2,'Till 1','android') RETURNING id", [biz, storeA])).rows[0].id;

	console.log("Identity");
	await expectFail("user needs a username or phone", "INSERT INTO users (full_name, password_hash) VALUES ('No Login','x')", [], "23514");
	await expectFail("username must be lower-case", "INSERT INTO users (full_name, username, password_hash) VALUES ('X','UPPER','x')", [], "23514");
	await expectOk("user with phone only is allowed", "INSERT INTO users (full_name, phone, password_hash) VALUES ('Phone User', $1, 'x')", [`080${Date.now()}`]);
	await expectFail("owner must have all_stores", "INSERT INTO memberships (user_id, business_id, role, all_stores) VALUES ($1,$2,'owner',false)", [user, biz], "23514");
	const mem = await expectOk("manager with store list is allowed", "INSERT INTO memberships (user_id, business_id, role) VALUES ($1,$2,'manager') RETURNING id", [user, biz]);
	const memId = mem.res.rows[0].id;
	await expectOk("permission override: revoke sales.void", "INSERT INTO membership_permission_overrides (membership_id, permission, effect) VALUES ($1,'sales.void','revoke')", [memId]);
	await expectFail("one override per permission per membership", "INSERT INTO membership_permission_overrides (membership_id, permission, effect) VALUES ($1,'sales.void','grant')", [memId], "23505");
	await expectFail("override effect restricted to grant/revoke", "INSERT INTO membership_permission_overrides (membership_id, permission, effect) VALUES ($1,'stock.adjust','allow')", [memId], "23514");
	await expectFail("override permission name format enforced", "INSERT INTO membership_permission_overrides (membership_id, permission, effect) VALUES ($1,'DROP TABLE','grant')", [memId], "23514");
	await expectFail("one membership per user per business", "INSERT INTO memberships (user_id, business_id, role) VALUES ($1,$2,'cashier')", [user, biz], "23505");
	await client.query("DELETE FROM memberships WHERE id = $1", [memId]);
	const left = (await client.query("SELECT count(*)::int AS n FROM membership_permission_overrides WHERE membership_id = $1", [memId])).rows[0].n;
	left === 0 ? pass("deleting a membership removes its overrides") : fail("override cascade", `${left} rows left`);
	await expectFail("store names unique per business (case-insensitive)", "INSERT INTO stores (business_id, name) VALUES ($1,'store a')", [biz], "23505");
	await expectFail("device platform restricted", "INSERT INTO devices (business_id, store_id, name, platform) VALUES ($1,$2,'x','palmpilot')", [biz, storeA], "23514");

	console.log("Catalogue and stock");
	const p1 = (await client.query("INSERT INTO products (business_id, store_id, name, sku, barcode, price) VALUES ($1,$2,'Rice 5kg','RC5','111',125000) RETURNING id", [biz, storeA])).rows[0].id;
	await expectFail("sku unique within a store", "INSERT INTO products (business_id, store_id, name, sku, price) VALUES ($1,$2,'Dup','RC5',1)", [biz, storeA], "23505");
	await expectOk("same sku allowed in another store", "INSERT INTO products (business_id, store_id, name, sku, price) VALUES ($1,$2,'Rice 5kg','RC5',125000)", [biz, storeB]);
	await expectFail("barcode unique within a store", "INSERT INTO products (business_id, store_id, name, barcode, price) VALUES ($1,$2,'Dup','111',1)", [biz, storeA], "23505");
	await expectFail("negative price rejected", "INSERT INTO products (business_id, store_id, name, price) VALUES ($1,$2,'Bad',-1)", [biz, storeA], "23514");
	await client.query("UPDATE products SET deleted_at = now() WHERE id = $1", [p1]);
	await expectOk("soft-deleting a product frees its sku", "INSERT INTO products (business_id, store_id, name, sku, price) VALUES ($1,$2,'Rice again','RC5',1)", [biz, storeA]);
	const p2 = (await client.query("INSERT INTO products (business_id, store_id, name, price) VALUES ($1,$2,'Salt',50000) RETURNING id", [biz, storeA])).rows[0].id;
	await expectOk("stock level may go negative (overdraft)", "INSERT INTO stock_levels (store_id, product_id, quantity) VALUES ($1,$2,-3)", [storeA, p2]);
	await expectFail("zero stock movement rejected", "INSERT INTO stock_movements (business_id, store_id, product_id, type, qty_delta, source) VALUES ($1,$2,$3,'sale',0,'device')", [biz, storeA, p2], "23514");
	const ev1 = randomUUID();
	await expectOk("movement linked to an event line", "INSERT INTO stock_movements (business_id, store_id, product_id, type, qty_delta, source, source_event_id, line_no) VALUES ($1,$2,$3,'sale',-1,'device',$4,0)", [biz, storeA, p2, ev1]);
	await expectFail("same event line cannot create a second movement", "INSERT INTO stock_movements (business_id, store_id, product_id, type, qty_delta, source, source_event_id, line_no) VALUES ($1,$2,$3,'sale',-1,'device',$4,0)", [biz, storeA, p2, ev1], "23505");

	console.log("Sales and credit");
	const sale = randomUUID();
	const saleSql = "INSERT INTO sales (id, business_id, store_id, device_id, receipt_no, subtotal, total, payment_method, device_time) VALUES ($1,$2,$3,$4,$5,100,100,'cash',now())";
	await expectOk("sale inserts", saleSql, [sale, biz, storeA, dev, "D01-1"]);
	await expectFail("duplicate sale id rejected", saleSql, [sale, biz, storeA, dev, "D01-2"], "23505");
	await expectFail("receipt number unique per device", saleSql, [randomUUID(), biz, storeA, dev, "D01-1"], "23505");
	await expectFail("payment label restricted", "INSERT INTO sales (id, business_id, store_id, receipt_no, subtotal, total, payment_method, device_time) VALUES ($1,$2,$3,'R9',1,1,'bitcoin',now())", [randomUUID(), biz, storeA], "23514");
	await expectFail("sale item quantity must be positive", "INSERT INTO sale_items (sale_id, product_name, unit_price, quantity, line_total) VALUES ($1,'x',1,0,0)", [sale], "23514");
	await expectOk("custom item without a product is allowed", "INSERT INTO sale_items (sale_id, product_name, unit_price, quantity, line_total) VALUES ($1,'Loose sugar',500,2,1000)", [sale]);
	await expectOk("flags default to empty and accept values", "UPDATE sales SET flags = ARRAY['negative_stock','clock_skew'] WHERE id = $1", [sale]);
	await expectOk("first void accepted", "INSERT INTO sale_reversals (id, business_id, sale_id, type, reason, amount) VALUES ($1,$2,$3,'void','wrong item',100)", [randomUUID(), biz, sale]);
	await expectFail("a sale cannot be voided twice", "INSERT INTO sale_reversals (id, business_id, sale_id, type, reason, amount) VALUES ($1,$2,$3,'void','again',100)", [randomUUID(), biz, sale], "23505");
	const cust = randomUUID();
	await client.query("INSERT INTO customers (id, business_id, name, phone) VALUES ($1,$2,'Mama Ngozi','08011112222')", [cust, biz]);
	await expectFail("customer phone unique per business", "INSERT INTO customers (id, business_id, name, phone) VALUES ($1,$2,'Dup','08011112222')", [randomUUID(), biz], "23505");
	await client.query("INSERT INTO customer_ledger (id, business_id, customer_id, type, amount) VALUES ($1,$2,$3,'credit_sale',300000)", [randomUUID(), biz, cust]);
	await client.query("INSERT INTO customer_ledger (id, business_id, customer_id, type, amount) VALUES ($1,$2,$3,'repayment',-100000)", [randomUUID(), biz, cust]);
	const bal = (await client.query("SELECT SUM(amount)::bigint AS b FROM customer_ledger WHERE customer_id = $1", [cust])).rows[0].b;
	String(bal) === "200000" ? pass("customer balance = SUM(ledger) = 200000") : fail("customer balance", `got ${bal}`);
	await expectFail("ledger type restricted", "INSERT INTO customer_ledger (id, business_id, customer_id, type, amount) VALUES ($1,$2,$3,'gift',1)", [randomUUID(), biz, cust], "23514");

	console.log("Sync");
	const evSql = "INSERT INTO events (id, business_id, store_id, device_id, type, payload, device_time, status) VALUES ($1,$2,$3,$4,'sale.created','{}',now(),'accepted') ON CONFLICT (id) DO NOTHING";
	const evId = randomUUID();
	const first = await client.query(evSql, [evId, biz, storeA, dev]);
	const second = await client.query(evSql, [evId, biz, storeA, dev]);
	first.rowCount === 1 && second.rowCount === 0 ? pass("replaying an event id inserts nothing (idempotent)") : fail("idempotent event insert", `rowCounts ${first.rowCount}/${second.rowCount}`);
	await expectFail("event status restricted", "INSERT INTO events (id, business_id, store_id, type, payload, device_time, status) VALUES ($1,$2,$3,'x','{}',now(),'maybe')", [randomUUID(), biz, storeA], "23514");
	const c1 = (await client.query("INSERT INTO change_log (business_id, store_id, table_name, row_id, op) VALUES ($1,$2,'products',$3,'upsert') RETURNING seq, txid::text AS txid", [biz, storeA, p2])).rows[0];
	const c2 = (await client.query("INSERT INTO change_log (business_id, table_name, row_id, op) VALUES ($1,'stores',$2,'delete') RETURNING seq", [biz, storeA])).rows[0];
	Number(c2.seq) > Number(c1.seq) ? pass("change_log seq increases") : fail("change_log seq increases");
	c1.txid ? pass("change_log records the writing transaction id") : fail("change_log txid default");
	const visible = await client.query("SELECT count(*)::int AS n FROM change_log WHERE business_id = $1 AND txid < pg_snapshot_xmin(pg_current_snapshot())", [biz]);
	visible.rows[0].n === 0 ? pass("rows of the still-open transaction are excluded by the xmin filter") : fail("xmin filter", `saw ${visible.rows[0].n} rows`);
} finally {
	await client.query("ROLLBACK");
	await client.end();
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
