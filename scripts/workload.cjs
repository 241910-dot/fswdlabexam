const base = process.env.BASE_URL || "http://127.0.0.1:8080";
const fs = require("node:fs");

async function rawReq(path, token, body) {
  const t0 = performance.now();
  const r = await fetch(base + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ms = performance.now() - t0;
  const node = r.headers.get("x-node") || "unknown";
  let data = null;
  try {
    data = await r.json();
  } catch {}
  return { ok: r.ok, status: r.status, ms, node, data };
}

async function login(name) {
  const password =
    process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local";
  const res = await rawReq("login", "", { name, password });
  if (!res.ok) throw Error(`Login failed for ${name}: ${res.status}`);
  return res.data.token;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function main() {
  const label = process.argv[2] || "healthy";
  const dirToken = await login("director");
  const criticToken = await login("critic");
  const prefix = "wl-" + label + "-" + Date.now();

  // Warmup: 100 reads
  for (let i = 0; i < 100; i++) {
    await rawReq("api/show/" + prefix + "-warm", criticToken);
  }

  // 1000 measured operations: 20 concurrent clients × 50 ops each
  // First 5 ops per client = 100 open decisions across independent shows (100 decisions total)
  // Remaining 45 ops per client = 900 reads
  const totalOps = 1000;
  const clients = 20;
  const opsPerClient = totalOps / clients;
  const readTimes = [];
  const writeTimes = [];
  const nodes = {};
  let unexpectedErrors = 0;
  let conflicts = 0;
  let acceptedWrites = 0;
  const acceptedKeys = [];

  const tStart = performance.now();
  await Promise.all(
    Array.from({ length: clients }, async (_, ci) => {
      for (let oi = 0; oi < opsPerClient; oi++) {
        let res;
        if (oi < 5) {
          const showId = `${prefix}-c${ci}-s${oi}`;
          const key = `k-${ci}-${oi}`;
          res = await rawReq(`api/show/${showId}`, dirToken, {
            action: "open",
            version: 0,
            key,
          });
          nodes[res.node] = (nodes[res.node] || 0) + 1;
          if (res.ok) {
            writeTimes.push(res.ms);
            acceptedWrites++;
            acceptedKeys.push({ showId, key });
          } else if (res.status === 409) conflicts++;
          else unexpectedErrors++;
        } else {
          const target = `${prefix}-c${ci}-s${oi % 5}`;
          res = await rawReq(`api/show/${target}`, criticToken);
          nodes[res.node] = (nodes[res.node] || 0) + 1;
          if (res.ok) readTimes.push(res.ms);
          else if (res.status === 409) conflicts++;
          else unexpectedErrors++;
        }
      }
    }),
  );
  const elapsedSec = (performance.now() - tStart) / 1000;

  readTimes.sort((a, b) => a - b);
  writeTimes.sort((a, b) => a - b);

  const report = {
    label,
    base,
    timestamp: new Date().toISOString(),
    totalOps,
    clients,
    elapsedSec: Number(elapsedSec.toFixed(3)),
    throughputRps: Number((totalOps / elapsedSec).toFixed(2)),
    reads: {
      count: readTimes.length,
      p50Ms: percentile(readTimes, 0.5),
      p95Ms: percentile(readTimes, 0.95),
    },
    writes: {
      count: writeTimes.length,
      accepted: acceptedWrites,
      p50Ms: percentile(writeTimes, 0.5),
      p95Ms: percentile(writeTimes, 0.95),
    },
    conflicts,
    unexpectedErrors,
    nodeDistribution: nodes,
    acceptedKeysCount: acceptedKeys.length,
  };

  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync(
    `exports/workload-${label}.json`,
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
