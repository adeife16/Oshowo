/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * Baseline 4 of 4: sync infrastructure, audit, email queue, review and counting tables.
 *
 * change_log.txid exists because bigserial values can COMMIT out of order. A pull must only
 * read rows whose txid is below pg_snapshot_xmin(pg_current_snapshot()); otherwise a device can
 * advance its cursor past a row that is not yet visible and miss it forever.
 * Triggers that fill change_log are added in the sync step (SP-3.1), not here.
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

	// Every device event, kept for idempotency, audit and the dead-letter list
	pgm.createTable("events", {
		id: { type: "uuid", primaryKey: true, comment: "UUIDv7 from the device; idempotency key" },
		business_id: fk("businesses"),
		store_id: fk("stores"),
		device_id: fk("devices", "set null", false),
		type: { type: "text", notNull: true },
		v: { type: "smallint", notNull: true, default: 1 },
		device_seq: "integer",
		payload: { type: "jsonb", notNull: true },
		device_time: { type: "timestamptz", notNull: true },
		received_at: ts,
		status: {
			type: "text",
			notNull: true,
			check: "status IN ('accepted', 'flagged', 'rejected')",
		},
		flags: { type: "text[]", notNull: true, default: "{}" },
		error: "text",
	});
	pgm.createIndex("events", ["device_id", "received_at"]);
	pgm.createIndex("events", ["business_id", "received_at"]);
	pgm.sql("CREATE INDEX events_rejected_idx ON events (business_id) WHERE status = 'rejected';");

	// Ordered feed of reference-data changes for pulls. version == seq.
	pgm.createTable("change_log", {
		seq: { type: "bigserial", primaryKey: true },
		business_id: fk("businesses"),
		store_id: { ...fk("stores"), notNull: false, comment: "NULL = visible to every store" },
		table_name: { type: "text", notNull: true },
		row_id: { type: "text", notNull: true },
		op: { type: "text", notNull: true, check: "op IN ('upsert', 'delete')" },
		txid: {
			type: "xid8",
			notNull: true,
			default: pgm.func("pg_current_xact_id()"),
			comment: "transaction that wrote the row; used to avoid skipping uncommitted seqs",
		},
		created_at: ts,
	});
	pgm.createIndex("change_log", ["business_id", "seq"]);

	pgm.createTable("device_sync_status", {
		device_id: { ...fk("devices"), primaryKey: true },
		last_push_at: "timestamptz",
		last_pull_at: "timestamptz",
		last_cursor: { type: "bigint", notNull: true, default: 0 },
		pending_count: { type: "integer", notNull: true, default: 0 },
		last_error: "text",
		clock_offset_ms: "bigint",
		app_version: "text",
		os_version: "text",
		free_storage_mb: "integer",
		updated_at: ts,
	});

	pgm.createTable("audit_logs", {
		id: pk,
		business_id: fk("businesses", "set null", false),
		store_id: fk("stores", "set null", false),
		user_id: fk("users", "set null", false),
		device_id: fk("devices", "set null", false),
		action: { type: "text", notNull: true },
		target_type: "text",
		target_id: "text",
		metadata: { type: "jsonb", notNull: true, default: "{}" },
		ip: "text",
		created_at: ts,
	});
	pgm.createIndex("audit_logs", ["business_id", "created_at"]);
	pgm.createIndex("audit_logs", ["user_id", "created_at"]);

	// Outgoing mail queue (Mailjet failures must never break an API call)
	pgm.createTable("email_outbox", {
		id: pk,
		business_id: fk("businesses", "set null", false),
		template: { type: "text", notNull: true },
		to_address: { type: "text", notNull: true },
		payload: { type: "jsonb", notNull: true, default: "{}" },
		status: {
			type: "text",
			notNull: true,
			default: "pending",
			check: "status IN ('pending', 'sent', 'failed')",
		},
		attempts: { type: "integer", notNull: true, default: 0 },
		next_attempt_at: ts,
		sent_at: "timestamptz",
		last_error: "text",
		created_at: ts,
	});
	pgm.createIndex("email_outbox", ["status", "next_attempt_at"]);

	// Review of flagged sales and events
	pgm.createTable("flag_reviews", {
		id: pk,
		business_id: fk("businesses"),
		target_type: { type: "text", notNull: true, check: "target_type IN ('sale', 'event')" },
		target_id: { type: "uuid", notNull: true },
		flag: { type: "text", notNull: true },
		action: { type: "text", notNull: true, check: "action IN ('dismissed', 'resolved')" },
		note: "text",
		reviewed_by: fk("users", "set null", false),
		reviewed_at: ts,
	});
	pgm.createIndex("flag_reviews", ["target_type", "target_id"]);

	// Stocktake drafts
	pgm.createTable("stocktakes", {
		id: pk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		status: {
			type: "text",
			notNull: true,
			default: "draft",
			check: "status IN ('draft', 'confirmed', 'cancelled')",
		},
		category_id: fk("categories", "set null", false),
		started_by: fk("users", "set null", false),
		started_at: ts,
		confirmed_at: "timestamptz",
	});
	pgm.createIndex("stocktakes", ["store_id", "status"]);

	pgm.createTable("stocktake_lines", {
		id: pk,
		stocktake_id: fk("stocktakes"),
		product_id: fk("products"),
		expected_qty: { type: "integer", notNull: true },
		counted_qty: "integer",
		note: "text",
	});
	pgm.addConstraint("stocktake_lines", "stocktake_lines_unique", {
		unique: ["stocktake_id", "product_id"],
	});
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
	for (const table of [
		"stocktake_lines",
		"stocktakes",
		"flag_reviews",
		"email_outbox",
		"audit_logs",
		"device_sync_status",
		"change_log",
		"events",
	]) {
		pgm.dropTable(table, { ifExists: true, cascade: true });
	}
};
