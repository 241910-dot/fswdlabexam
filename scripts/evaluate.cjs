const rows = require("../data/studio.json");
const { probability, model } = require("../dist/stage");

const train = rows.filter((r) => r.batch >= 1 && r.batch <= 75);
const select = rows.filter((r) => r.batch >= 76 && r.batch <= 90);
const test = rows.filter((r) => r.batch >= 91 && r.batch <= 140);

const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const constantRate = mean(train.map((s) => s.visible));

function fitLogit(data, l2 = 0, epochs = 180, lr = 0.03) {
  const w = [0, 0, 0, 0];
  const feat = (s) => [1, s.contrast / 100, s.focus / 100, s.haze / 25];
  for (let e = 0; e < epochs; e++) {
    for (const s of data) {
      const x = feat(s);
      const p = 1 / (1 + Math.exp(-x.reduce((a, b, i) => a + b * w[i], 0)));
      const d = s.visible - p;
      for (let i = 0; i < w.length; i++)
        w[i] += lr * (x[i] * d - (i === 0 ? 0 : l2 * w[i]));
    }
  }
  return (s) =>
    1 /
    (1 + Math.exp(-feat(s).reduce((a, b, i) => a + b * w[i], 0)));
}

function summary(predict, data) {
  const bins = Array.from({ length: 5 }, () => []);
  const obs = data.map((row) => {
    const p = predict(row);
    const idx = p === 1 ? 4 : Math.min(4, Math.floor(p * 5));
    bins[idx].push({ p, y: row.visible });
    return (p - row.visible) ** 2;
  });
  return {
    n: obs.length,
    brier: Number(mean(obs).toFixed(6)),
    bands: bins.map((b, i) => ({
      range: i === 4 ? `[${(i / 5).toFixed(1)}, 1.0]` : `[${(i / 5).toFixed(1)}, ${((i + 1) / 5).toFixed(1)})`,
      n: b.length,
      empty: b.length === 0,
      predicted: b.length ? Number(mean(b.map((s) => s.p)).toFixed(4)) : null,
      observed: b.length ? Number(mean(b.map((s) => s.y)).toFixed(4)) : null,
    })),
  };
}

// Worst session on test set for deployed model
const byBatch = new Map();
for (const r of test) {
  if (!byBatch.has(r.batch)) byBatch.set(r.batch, []);
  byBatch.get(r.batch).push(r);
}
let worstSession = null;
for (const [batch, list] of byBatch.entries()) {
  const err = mean(list.map((r) => (probability(r) - r.visible) ** 2));
  if (!worstSession || err > worstSession.brier) {
    worstSession = {
      batch,
      n: list.length,
      brier: Number(err.toFixed(6)),
      observedRate: Number(mean(list.map((r) => r.visible)).toFixed(4)),
      predictedMean: Number(mean(list.map((r) => probability(r))).toFixed(4)),
    };
  }
}

const logitPred = fitLogit(train, 0);
const logitL2Pred = fitLogit(train, 0.002);

console.log(
  JSON.stringify(
    {
      modelVersion: model.version,
      selection: {
        constant: summary(() => constantRate, select).brier,
        logit: summary(logitPred, select).brier,
        logitL2: summary(logitL2Pred, select).brier,
      },
      test: {
        constant: summary(() => constantRate, test),
        deployed: summary(probability, test),
      },
      worstSession,
    },
    null,
    2,
  ),
);
