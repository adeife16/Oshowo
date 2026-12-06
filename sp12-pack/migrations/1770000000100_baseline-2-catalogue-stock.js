/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * Baseline 2 of 4: per-store catalogue and movement-based stock.
 * Money columns are bigint kobo. Stock quantity is DERIVED: stock_levels is a cache
 * of SUM(stock_movements.qty_delta) and may legitimately go negative (overdraft).
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
	const pk = { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") };
	const ts = { type: "timestamptz", notNull: true, default: pgm.func("now()") };
	const fk = (table, onDelete = "cascade", notNull = true) => ({
		type: "uuid",
		notNull,
		references: `${table}(id)`,
		onDelete,
	});

	pgm.createTable("categories", {
		id: pk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		name: { type: "text", notNull: true },
		created_at: ts,
		updated_at: ts,
		deleted_at: "timestamptz",
	});
	pgm.sql(
		"CREATE UNIQUE INDEX categories_store_name_unique ON categories (store_id, lower(name)) WHERE deleted_at IS NULL;"
	);

	pgm.createTable("products", {
		id: pk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		category_id: fk("categories", "set null", false),
		name: { type: "text", notNull: true },
		description: "text",
		sku: "text",
		barcode: "text",
		price: { type: "bigint", notNull: true, check: "price >= 0", comment: "kobo" },
		cost_price: { type: "bigint", check: "cost_price >= 0", comment: "kobo" },
		tax_rate: {
			type: "numeric(5,2)",
			notNull: true,
			default: 0,
			check: "tax_rate >= 0 AND tax_rate <= 100",
		},
		track_stock: { type: "boolean", notNull: true, default: true },
		reorder_level: { type: "integer", check: "reorder_level >= 0" },
		image_file_id: fk("files", "set null", false),
		is_active: { type: "boolean", notNull: true, default: true },
		created_at: ts,
		updated_at: ts,
		deleted_at: "timestamptz",
	});
	pgm.sql(
		"CREATE UNIQUE INDEX products_store_sku_unique ON products (store_id, sku) WHERE deleted_at IS NULL AND sku IS NOT NULL;"
	);
	pgm.sql(
		"CREATE UNIQUE INDEX products_store_barcode_unique ON products (store_id, barcode) WHERE deleted_at IS NULL AND barcode IS NOT NULL;"
	);
	pgm.createIndex("products", ["store_id", "name"]);
	pgm.createIndex("products", "category_id");

	// Stock movements: append-only facts. id is supplied by the client for device events.
	pgm.createTable("stock_movements", {
		id: pk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		product_id: fk("products", "restrict"),
		type: {
			type: "text",
			notNull: true,
			check: "type IN ('sale', 'restock', 'damage', 'return', 'adjustment')",
		},
		qty_delta: { type: "integer", notNull: true, check: "qty_delta <> 0" },
		reason: "text",
		user_id: fk("users", "set null", false),
		device_id: fk("devices", "set null", false),
		source: {
			type: "text",
			notNull: true,
			check: "source IN ('device', 'dashboard', 'system')",
		},
		source_event_id: { type: "uuid", comment: "events.id that produced this movement" },
		line_no: { type: "smallint", notNull: true, default: 0 },
		device_time: "timestamptz",
		received_at: ts,
	});
	pgm.createIndex("stock_movements", ["store_id", "product_id"]);
	pgm.createIndex("stock_movements", ["store_id", "received_at"]);
	// Safety net against double-applying an event: one movement per (event, line)
	pgm.sql(
		"CREATE UNIQUE INDEX stock_movements_event_line_unique ON stock_movements (source_event_id, line_no) WHERE source_event_id IS NOT NULL;"
	);

	// Cached totals; may be negative on purpose
	pgm.createTable("stock_levels", {
		store_id: { ...fk("stores"), primaryKey: true },
		product_id: { ...fk("products"), primaryKey: true },
		quantity: { type: "integer", notNull: true, default: 0 },
		updated_at: ts,
	});
	pgm.createIndex("stock_levels", "product_id");
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
	for (const table of ["stock_levels", "stock_movements", "products", "categories"]) {
		pgm.dropTable(table, { ifExists: true, cascade: true });
	}
};
