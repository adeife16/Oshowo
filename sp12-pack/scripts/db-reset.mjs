// Wipes the public schema so the baseline migrations can run on a clean database.
// Safe-guards: refuses in production and refuses non-local databases unless forced.
import "dotenv/config";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
	console.error("DATABASE_URL is not set.");
	process.exit(1);
}
if (process.env.NODE_ENV === "production") {
	console.error("Refusing to reset a database when NODE_ENV=production.");
	process.exit(1);
}

const host = new URL(url).hostname;
const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]", "db"].includes(host);
if (!isLocal && !process.argv.includes("--force-remote")) {
	console.error(`Refusing to reset non-local database host "${host}".`);
	console.error("If you really mean it (for example a throwaway staging DB), add --force-remote.");
	process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
	await client.query("DROP SCHEMA public CASCADE");
	await client.query("CREATE SCHEMA public");
	console.log(`Database on ${host} reset: schema "public" recreated.`);
} finally {
	await client.end();
}
