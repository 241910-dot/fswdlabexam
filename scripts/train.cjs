const rows = require("../data/studio.json");
const fs = require("node:fs");

const features = (s) => [1, s.contrast / 100, s.focus / 100, s.haze / 25];
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const predictWith = (w) => (s) =>
  sigmoid(features(s).reduce((a, b, i) => a + b * w[i], 0));

const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const brier = (data, pred) =>
  data.reduce((a, s) => a + (s.visible - pred(s)) ** 2, 0) / data.length;

function fitLogit(data, l2 = 0, epochs = 180, lr = 0.03) {
  const w = [0, 0, 0, 0];
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const s of data) {
      const p = predictWith(w)(s);
      const delta = s.visible - p;
      const x = features(s);
      for (let i = 0; i < w.length; i++) {
        const reg = i === 0 ? 0 : l2 * w[i];
        w[i] += lr * (x[i] * delta - reg);
      }
    }
  }
  return w;
}

const train = rows.filter((r) => r.batch >= 1 && r.batch <= 75);
const select = rows.filter((r) => r.batch >= 76 && r.batch <= 90);
const test = rows.filter((r) => r.batch >= 91 && r.batch <= 140);

const baseRate = mean(train.map((s) => s.visible));
const wLogit = fitLogit(train, 0);
const wL2 = fitLogit(train, 0.002);

const selScores = {
  constant: brier(select, () => baseRate),
  logit: brier(select, predictWith(wLogit)),
  logitL2: brier(select, predictWith(wL2)),
};

const selectedMethod =
  selScores.logitL2 <= selScores.logit ? "logitL2" : "logit";
const refitData = rows.filter((r) => r.batch >= 1 && r.batch <= 90);
const finalW = fitLogit(refitData, selectedMethod === "logitL2" ? 0.002 : 0);
const finalBrier = brier(test, predictWith(finalW));

const model = {
  version: selectedMethod === "logitL2" ? "logit-l2-2" : "logit-2",
  w: finalW,
  brier: Number(finalBrier.toFixed(6)),
  trainingRows: refitData.length,
  selectionBrier: selScores,
  features: ["intercept", "contrast/100", "focus/100", "haze/25"],
  split: { train: "1-75", select: "76-90", test: "91-140" },
};

fs.writeFileSync("data/model.json", JSON.stringify(model, null, 2));
console.log(JSON.stringify(model, null, 2));
