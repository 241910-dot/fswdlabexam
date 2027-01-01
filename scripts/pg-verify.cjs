const { Client } = require("pg");
const fs = require("node:fs");

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("Set DATABASE_URL to run PostgreSQL verification");
  const c1 = new Client({ connectionString: url });
  const c2 = new Client({ connectionString: url });
  await c1.connect();
  await c2.connect();

  // Apply migration safely
  const mig = fs.readFileSync("ops/migrations/001_init.sql", "utf8");
  await c1.query(mig);

  // Seed synthetic decisions for EXPLAIN ANALYZE
  const synShow = "pg-explain-bench";
  await c1.query(
    "INSERT INTO show (id, state) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
    [synShow, JSON.stringify({ phase: "Dark", version: 0 })],
  );
  for (let v = 1; v <= 50; v++) {
    await c1.query(
      `INSERT INTO decision (show, version, actor, key, command, snapshot, "at")
       VALUES ($1, $2, 'director', $3, '{}', '{}', $4)
       ON CONFLICT DO NOTHING`,
      [synShow, v, `bench-key-${v}`, new Date().toISOString()],
    );
  }
  await c1.query("ANALYZE decision");

  const plan = await c1.query(
    "EXPLAIN (ANALYZE, BUFFERS) SELECT version, actor, key FROM decision WHERE show = $1 ORDER BY version ASC",
    [synShow],
  );

  // Demonstrate 2-connection advisory lock contention
  const lockId = "lock-demo-show";
  await c1.query("BEGIN");
  await c1.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lockId]);

  await c2.query("BEGIN");
  const tLock = await c2.query(
    "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
    [lockId],
  );
  const unrelatedLock = await c2.query(
    "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
    ["unrelated-show"],
  );
  await c2.query("ROLLBACK");
  await c1.query("ROLLBACK");

  const evidence = {
    timestamp: new Date().toISOString(),
    migrationApplied: "001_init",
    explainPlan: plan.rows.map((r) => r["QUERY PLAN"]),
    lockDemo: {
      sameShowLockAcquiredByConn2WhileConn1HoldsIt: tLock.rows[0].acquired,
      unrelatedShowLockAcquiredByConn2: unrelatedLock.rows[0].acquired,
    },
  };

  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync("exports/pg-evidence.json", JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));

  await c1.end();
  await c2.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
