/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * Baseline 1 of 4: tenancy, identity, files and devices.
 * Business > Stores > Devices. Users join a business through memberships.
 * UUID defaults use gen_random_uuid() (built in, PostgreSQL 13+).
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

	// Businesses (the tenant; owns the subscription)
	pgm.createTable("businesses", {
		id: pk,
		name: { type: "text", notNull: true },
		slug: { type: "text", notNull: true, unique: true },
		currency: { type: "char(3)", notNull: true, default: "NGN" },
		timezone: { type: "text", notNull: true, default: "Africa/Lagos" },
		plan: {
			type: "text",
			notNull: true,
			default: "trial",
			check: "plan IN ('trial', 'basic', 'pro')",
		},
		status: {
			type: "text",
			notNull: true,
			default: "active",
			check: "status IN ('active', 'suspended', 'expired')",
		},
		valid_until: "timestamptz",
		created_at: ts,
		updated_at: ts,
	});

	// Users (login by username or phone; email optional and used for resets)
	pgm.createTable("users", {
		id: pk,
		full_name: { type: "text", notNull: true },
		username: { type: "text", unique: true, check: "username = lower(username)" },
		email: { type: "text", unique: true, check: "email = lower(email)" },
		phone: { type: "text", unique: true },
		password_hash: { type: "text", notNull: true },
		pin_hash: "text",
		status: {
			type: "text",
			notNull: true,
			default: "pending",
			check: "status IN ('active', 'suspended', 'pending')",
		},
		is_platform_admin: { type: "boolean", notNull: true, default: false },
		last_login_at: "timestamptz",
		created_at: ts,
		updated_at: ts,
	});
	pgm.addConstraint("users", "users_login_identifier_check", {
		check: "username IS NOT NULL OR phone IS NOT NULL",
	});

	// Files (Backblaze B2 objects; only the key is stored, URLs are built at runtime)
	pgm.createTable("files", {
		id: pk,
		business_id: fk("businesses"),
		kind: {
			type: "text",
			notNull: true,
			check: "kind IN ('product_image', 'store_logo')",
		},
		b2_key: { type: "text", notNull: true, unique: true },
		mime_type: { type: "text", notNull: true },
		size_bytes: "bigint",
		uploaded_by: fk("users", "set null", false),
		created_at: ts,
		deleted_at: "timestamptz",
	});

	// Stores
	pgm.createTable("stores", {
		id: pk,
		business_id: fk("businesses"),
		name: { type: "text", notNull: true },
		address: "text",
		phone: "text",
		logo_file_id: fk("files", "set null", false),
		timezone: { type: "text", comment: "NULL means use the business timezone" },
		settings: { type: "jsonb", notNull: true, default: "{}" },
		created_at: ts,
		updated_at: ts,
		deleted_at: "timestamptz",
	});
	pgm.createIndex("stores", "business_id");
	pgm.sql(
		"CREATE UNIQUE INDEX stores_business_name_unique ON stores (business_id, lower(name)) WHERE deleted_at IS NULL;"
	);

	// Memberships (a user's role inside a business)
	pgm.createTable("memberships", {
		id: pk,
		user_id: fk("users"),
		business_id: fk("businesses"),
		role: {
			type: "text",
			notNull: true,
			check: "role IN ('owner', 'manager', 'cashier', 'stock_clerk', 'viewer')",
		},
		all_stores: { type: "boolean", notNull: true, default: false },
		active: { type: "boolean", notNull: true, default: true },
		created_at: ts,
		updated_at: ts,
	});
	pgm.addConstraint("memberships", "memberships_user_business_unique", {
		unique: ["user_id", "business_id"],
	});
	pgm.addConstraint("memberships", "memberships_owner_all_stores_check", {
		check: "role <> 'owner' OR all_stores",
	});
	pgm.createIndex("memberships", "business_id");

	// Store access for memberships that are not all_stores
	pgm.createTable("membership_stores", {
		membership_id: { ...fk("memberships"), primaryKey: true },
		store_id: { ...fk("stores"), primaryKey: true },
	});
	pgm.createIndex("membership_stores", "store_id");

	// Per-user permission overrides on top of the role defaults: grant adds, revoke removes.
	// Permission names are validated against @oshowo/contracts in the app, not by a table.
	// The owner role is never restricted (enforced in the app).
	pgm.createTable("membership_permission_overrides", {
		membership_id: { ...fk("memberships"), primaryKey: true },
		permission: {
			type: "text",
			notNull: true,
			primaryKey: true,
			check: "permission ~ '^[a-z_]+\\.[a-z_]+$'",
		},
		effect: { type: "text", notNull: true, check: "effect IN ('grant', 'revoke')" },
		created_by: fk("users", "set null", false),
		created_at: ts,
	});

	// Devices (always belong to one store)
	pgm.createTable("devices", {
		id: pk,
		business_id: fk("businesses"),
		store_id: fk("stores"),
		name: { type: "text", notNull: true },
		platform: {
			type: "text",
			notNull: true,
			check: "platform IN ('android', 'ios', 'windows', 'macos', 'linux')",
		},
		status: {
			type: "text",
			notNull: true,
			default: "pending",
			check: "status IN ('pending', 'active', 'locked', 'retired')",
		},
		device_identifier: { type: "text", unique: true },
		registered_by: fk("users", "set null", false),
		registered_at: "timestamptz",
		last_seen_at: "timestamptz",
		app_version: "text",
		locked_at: "timestamptz",
		created_at: ts,
		updated_at: ts,
	});
	pgm.createIndex("devices", "store_id");
	pgm.createIndex("devices", ["business_id", "status"]);

	// One-time pairing codes (only a hash is stored)
	pgm.createTable("device_pairing_codes", {
		id: pk,
		device_id: fk("devices"),
		code_hash: { type: "text", notNull: true },
		expires_at: { type: "timestamptz", notNull: true },
		used_at: "timestamptz",
		created_by: fk("users", "set null", false),
		created_at: ts,
	});
	pgm.createIndex("device_pairing_codes", "code_hash");

	// Refresh tokens (rotated on every use; a family is revoked together on reuse)
	pgm.createTable("refresh_tokens", {
		id: pk,
		user_id: fk("users"),
		device_id: fk("devices", "set null", false),
		family_id: { type: "uuid", notNull: true },
		token_hash: { type: "text", notNull: true, unique: true },
		expires_at: { type: "timestamptz", notNull: true },
		revoked_at: "timestamptz",
		replaced_by: "uuid",
		created_at: ts,
	});
	pgm.createIndex("refresh_tokens", "user_id");
	pgm.createIndex("refresh_tokens", "family_id");

	// Password resets (single use, hashed token)
	pgm.createTable("password_resets", {
		id: pk,
		user_id: fk("users"),
		token_hash: { type: "text", notNull: true, unique: true },
		expires_at: { type: "timestamptz", notNull: true },
		used_at: "timestamptz",
		created_at: ts,
	});
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
	for (const table of [
		"password_resets",
		"refresh_tokens",
		"device_pairing_codes",
		"devices",
		"membership_permission_overrides",
		"membership_stores",
		"memberships",
		"stores",
		"files",
		"users",
		"businesses",
	]) {
		pgm.dropTable(table, { ifExists: true, cascade: true });
	}
};
