// Demonstrates why change_log needs the txid / xmin filter.
// Two writers get seq numbers in one order but COMMIT in the opposite order.
import "dotenv/config";
import pg from "pg";

const mk = async () => {
	const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
	await c.connect();
	return c;
};
const [setup, a, b, reader] = [await mk(), await mk(), await mk(), await mk()];

const biz = (await setup.query("INSERT INTO businesses (name, slug) VALUES ('Order Test', $1) RETURNING id", ["o-" + Date.now()])).rows[0].id;
const ins = "INSERT INTO change_log (business_id, table_name, row_id, op) VALUES ($1,'products',$2,'upsert') RETURNING seq";
const naive = "SELECT seq FROM change_log WHERE business_id = $1 AND seq > $2 ORDER BY seq";
const safe = "SELECT seq FROM change_log WHERE business_id = $1 AND seq > $2 AND txid < pg_snapshot_xmin(pg_current_snapshot()) ORDER BY seq";
const seqs = async (sql, cursor) => (await reader.query(sql, [biz, cursor])).rows.map((r) => Number(r.seq));

try {
	await a.query("BEGIN");
	const seqA = Number((await a.query(ins, [biz, "A"])).rows[0].seq); // gets the LOWER seq, stays open
	await b.query("BEGIN");
	const seqB = Number((await b.query(ins, [biz, "B"])).rows[0].seq); // gets the HIGHER seq
	await b.query("COMMIT"); // B commits first
	console.log(`A holds seq ${seqA} (uncommitted). B committed seq ${seqB}.`);

	const naiveSeen = await seqs(naive, 0);
	const safeSeen = await seqs(safe, 0);
	console.log(`Naive pull sees:  [${naiveSeen}]  -> device cursor jumps to ${Math.max(...naiveSeen)}`);
	console.log(`Safe pull sees:   [${safeSeen}]  -> nothing until A commits`);

	await a.query("COMMIT");
	const naiveAfter = await seqs(naive, Math.max(...naiveSeen));
	const safeAfter = await seqs(safe, 0);
	console.log(`After A commits, naive pull from its advanced cursor sees: [${naiveAfter}]  (seq ${seqA} is LOST FOREVER)`);
	console.log(`After A commits, safe pull sees: [${safeAfter}]`);

	const ok = naiveSeen.includes(seqB) && !naiveAfter.includes(seqA) && safeSeen.length === 0 &&
		safeAfter.join() === [seqA, seqB].join();
	console.log(ok ? "\nPROVEN: the naive cursor loses a change; the xmin filter does not." : "\nUNEXPECTED RESULT");
	process.exitCode = ok ? 0 : 1;
} finally {
	await setup.query("DELETE FROM businesses WHERE id = $1", [biz]);
	await Promise.all([setup, a, b, reader].map((c) => c.end()));
}
