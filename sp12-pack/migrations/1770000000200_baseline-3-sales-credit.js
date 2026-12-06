/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * Baseline 3 of 4: customers, shifts, sales and the credit ledger.
 * Event-origin rows (sales, ledger, reversals, shifts, customers) take their id from the
 * device event, so there is no default and retries cannot create duplicates.
 * Money is bigint kobo. payment_method is a LABEL only; nothing is verified.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
	const pk = { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") };
	const clientPk = { type: "uuid", primaryKey: true };
	const ts = { type: "timestamptz", notNull: true, default: pgm.func("now()") };
	const fk = (table, onDelete = "cascade", notNull = true) => ({
		type: "uuid",
		notNull,
		references: `${table}(id)`,
		onDelete,
	});
	const labels = "('cash', 'card', 'transfer', 'credit')";

	// Customers belong to the business so a debtor's balance is the same in every store
	pgm.createTable("customers", {
		id: clientPk,
		business_id: fk("businesses"),
		name: { type: "text", notNull: true },
		phone: "text",
		notes: "text",
		created_at: ts,
		updated_at: ts,
		deleted_at: "timestamptz",
	});
	pgm.sql(
		"CREATE UNIQUE INDEX customers_business_phone_unique ON customers (business_id, phone) WHERE deleted_at IS NULL AND phone IS NOT NULL;"
	);
	pgm.createIndex("customers", ["business_id", "name"]);

	pgm.createTable("shifts", {
		id: clientPk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		device_id: fk("devices", "set null", false),
		user_id: fk("users", "set null", false),
		opened_at: { type: "timestamptz", notNull: true },
		closed_at: "timestamptz",
		opening_cash: { type: "bigint", notNull: true, default: 0 },
		counted_cash: "bigint",
		expected_cash: "bigint",
		notes: "text",
		received_at: ts,
	});
	pgm.createIndex("shifts", ["store_id", "opened_at"]);

	pgm.createTable("sales", {
		id: clientPk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		device_id: fk("devices", "set null", false),
		receipt_no: { type: "text", notNull: true },
		user_id: fk("users", "set null", false),
		customer_id: fk("customers", "set null", false),
		shift_id: fk("shifts", "set null", false),
		subtotal: { type: "bigint", notNull: true },
		discount: { type: "bigint", notNull: true, default: 0 },
		tax: { type: "bigint", notNull: true, default: 0 },
		total: { type: "bigint", notNull: true },
		payment_method: {
			type: "text",
			notNull: true,
			check: `payment_method IN ${labels}`,
			comment: "Label only; never verified",
		},
		status: {
			type: "text",
			notNull: true,
			default: "completed",
			check: "status IN ('completed', 'voided', 'refunded_partial', 'refunded')",
		},
		flags: {
			type: "text[]",
			notNull: true,
			default: "{}",
			comment: "negative_stock | deleted_product | price_mismatch | clock_skew",
		},
		device_time: { type: "timestamptz", notNull: true },
		received_at: ts,
	});
	pgm.addConstraint("sales", "sales_device_receipt_unique", {
		unique: ["device_id", "receipt_no"],
	});
	pgm.createIndex("sales", ["store_id", "received_at"]);
	pgm.createIndex("sales", ["business_id", "received_at"]);
	pgm.createIndex("sales", "customer_id");
	pgm.sql("CREATE INDEX sales_flagged_idx ON sales (business_id) WHERE cardinality(flags) > 0;");

	pgm.createTable("sale_items", {
		id: pk,
		sale_id: fk("sales"),
		line_no: { type: "smallint", notNull: true, default: 0 },
		product_id: { ...fk("products", "set null", false), comment: "NULL = custom item" },
		product_name: { type: "text", notNull: true, comment: "snapshot at time of sale" },
		sku: "text",
		unit_price: { type: "bigint", notNull: true, check: "unit_price >= 0" },
		quantity: { type: "integer", notNull: true, check: "quantity > 0" },
		line_discount: { type: "bigint", notNull: true, default: 0 },
		line_total: { type: "bigint", notNull: true },
	});
	pgm.createIndex("sale_items", "sale_id");
	pgm.createIndex("sale_items", "product_id");

	// Seam for future gateways. verified stays false while payments are labels only.
	pgm.createTable("payments", {
		id: pk,
		sale_id: fk("sales"),
		method: { type: "text", notNull: true, check: `method IN ${labels}` },
		amount: { type: "bigint", notNull: true },
		reference: "text",
		verified: { type: "boolean", notNull: true, default: false },
		created_at: ts,
	});
	pgm.createIndex("payments", "sale_id");

	pgm.createTable("sale_reversals", {
		id: clientPk,
		business_id: fk("businesses"),
		sale_id: fk("sales"),
		type: { type: "text", notNull: true, check: "type IN ('void', 'refund')" },
		reason: { type: "text", notNull: true },
		user_id: fk("users", "set null", false),
		amount: { type: "bigint", notNull: true },
		items: { type: "jsonb", comment: "refunded lines; NULL for a full void" },
		device_time: "timestamptz",
		received_at: ts,
	});
	pgm.createIndex("sale_reversals", "sale_id");
	// A sale can be voided only once
	pgm.sql(
		"CREATE UNIQUE INDEX sale_reversals_one_void ON sale_reversals (sale_id) WHERE type = 'void';"
	);

	// Debt is always SUM(amount): positive = customer owes more, negative = repayment
	pgm.createTable("customer_ledger", {
		id: clientPk,
		business_id: fk("businesses"),
		customer_id: fk("customers"),
		type: {
			type: "text",
			notNull: true,
			check: "type IN ('credit_sale', 'repayment', 'adjustment')",
		},
		amount: { type: "bigint", notNull: true },
		sale_id: fk("sales", "set null", false),
		method_label: { type: "text", check: `method_label IN ${labels}` },
		note: "text",
		user_id: fk("users", "set null", false),
		device_id: fk("devices", "set null", false),
		device_time: "timestamptz",
		received_at: ts,
	});
	pgm.createIndex("customer_ledger", ["customer_id", "received_at"]);
	pgm.createIndex("customer_ledger", "sale_id");
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
	for (const table of [
		"customer_ledger",
		"sale_reversals",
		"payments",
		"sale_items",
		"sales",
		"shifts",
		"customers",
	]) {
		pgm.dropTable(table, { ifExists: true, cascade: true });
	}
};
