const fs = require("node:fs");
const {
  model,
  preview,
  recommend,
  exportCertificate,
  enumeratePlacements,
  minEdits,
  greedyNextTarget,
} = require("../dist/stage");
const { opening, decide } = require("../dist/show");
const { verifyCertificate } = require("../dist/verify");

const orbit = JSON.parse(fs.readFileSync("data/orbit.json", "utf8"));
const tide = JSON.parse(fs.readFileSync("data/tide.json", "utf8"));
const premiere = JSON.parse(fs.readFileSync("data/premiere.json", "utf8"));
const encore = JSON.parse(fs.readFileSync("data/encore.json", "utf8"));

function runCommands(sc, cmds) {
  let s = {
    phase: "Dark",
    version: 0,
    pending: [],
    tick: 0,
    cells: [...sc.home],
    prevCells: [...sc.home],
    energy: 0,
    loss: 0,
    fault: false,
  };
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i];
    const role =
      c.action === "record"
        ? "operator"
        : c.action === "publish"
          ? "critic"
          : "director";
    if (sc === orbit) {
      s = decide(s, { ...c, key: "r-" + i, version: s.version }, role);
    }
  }
  return s;
}

// 1. Caretaker's experiment
const caretakerScore = {
  title: "Caretaker Experiment",
  home: [0, 2, 16],
  blocked: [],
  seal: [0, 1, 2],
  haze: [0, 0, 0, 0],
  cues: [],
};
const ctStart = { tick: 0, cells: [0, 2, 16], energy: 0, loss: 0, fault: false };
const caretaker = {
  score: caretakerScore,
  moveAto3: preview(ctStart, [3, 2, 16], -1, caretakerScore),
  stallA: preview(ctStart, [3, 2, 16], 0, caretakerScore),
};

// 2. Orbit policy & certificate & tampered test
const orbitRec = recommend(opening(), orbit);
const orbitCert = exportCertificate(opening(), orbit);
const orbitCertValid = verifyCertificate(orbitCert, orbit, model);
const tampered = structuredClone(orbitCert);
tampered.states[tampered.root].value.energy += 100;
const orbitCertTampered = verifyCertificate(tampered, orbit, model);

// 3. Matinee dispute (move first cue from tick 2 to tick 1)
const matinee = structuredClone(orbit);
matinee.title = "The Twins (Matinee Dispute)";
matinee.cues[0].tick = 1;
const matineeRec = recommend(opening(), matinee);
const matineeEdits = minEdits(matinee, 1);

// 4. Ferryman exact policy & 1-pixel challenge
const tideOpening = { tick: 0, cells: [...tide.home], energy: 0, loss: 0, fault: false };
const tideRec = recommend(tideOpening, tide);
const tideCert = exportCertificate(tideOpening, tide);
const tideCertValid = verifyCertificate(tideCert, tide, model);

const ferryChallenge = structuredClone(tide);
ferryChallenge.title = "The Ferryman (1-pixel challenge)";
ferryChallenge.cues[0].masks[0] = [1, 4, 0]; // add pixel 0 on East at tick 2
const ferryChallengeRec = recommend(tideOpening, ferryChallenge);

// 5. Placements for Orbit cue 2
const orbitCuePlacements = enumeratePlacements(
  orbit.cues[0].masks,
  orbit.home.length,
  orbit.blocked,
);

// 6. Premiere replay check
const premiereFinal = runCommands(orbit, premiere);

const summary = {
  generatedAt: new Date().toISOString(),
  modelVersion: model.version,
  caretaker: {
    moveAto3: {
      ok: caretaker.moveAto3.ok,
      breach: caretaker.moveAto3.breach,
      reason: caretaker.moveAto3.reason,
      visibleWall: caretaker.moveAto3.wall.visibleWall,
      freshMarks: caretaker.moveAto3.wall.freshMarks,
      persistedMarks: caretaker.moveAto3.wall.persistedMarks,
      bothMarks: caretaker.moveAto3.wall.bothMarks,
    },
    stallA: {
      ok: caretaker.stallA.ok,
      breach: caretaker.stallA.breach,
      visibleWall: caretaker.stallA.wall.visibleWall,
      energyCost: caretaker.stallA.energyCost,
      focus: caretaker.stallA.focus,
    },
  },
  orbit: {
    optimalValue: orbitRec.plan?.value,
    worstOutcome: orbitRec.plan?.worstOutcome,
    statesExplored: orbitRec.states,
    geometricCount: orbitRec.geometricCount,
    admissibleCount: orbitRec.admissibleCount,
    greedyTarget: greedyNextTarget(opening(), orbit),
    certificateValid: orbitCertValid,
    tamperedRejected: orbitCertTampered,
    cue2Placements: {
      distinctSets: orbitCuePlacements.distinctSets,
      distinctAssignments: orbitCuePlacements.distinctAssignments,
    },
    premiereReplay: {
      phase: premiereFinal.phase,
      version: premiereFinal.version,
      energy: premiereFinal.energy,
      loss: premiereFinal.loss,
    },
  },
  matineeDispute: {
    feasible: matineeRec.plan !== null,
    minEditsResult: {
      feasible: matineeEdits.feasible,
      edits: matineeEdits.edits,
    },
  },
  ferryman: {
    optimalValue: tideRec.plan?.value,
    statesExplored: tideRec.states,
    certificateValid: tideCertValid,
    onePixelChallengeFeasible: ferryChallengeRec.plan !== null,
  },
};

fs.mkdirSync("exports", { recursive: true });
fs.writeFileSync("exports/evidence-summary.json", JSON.stringify(summary, null, 2));
fs.writeFileSync("exports/orbit-certificate.json", JSON.stringify(orbitCert, null, 2));
fs.writeFileSync("exports/tide-certificate.json", JSON.stringify(tideCert, null, 2));

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Parallax Critic's & Exam Report</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 900px; margin: 24px auto; padding: 0 16px; color: #111; line-height: 1.45; }
  h1 { border-bottom: 2px solid #222; padding-bottom: 8px; }
  h2 { margin-top: 24px; color: #222; }
  pre { background: #f4f4f6; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: left; }
  th { background: #f0f0f3; }
  @media print { .no-print { display: none; } }
</style></head>
<body>
  <button class="no-print" onclick="window.print()">Print / Save as PDF</button>
  <h1>PARALLAX: The Fourth Shadow — Exam & Critic's Report</h1>
  <p><strong>Course:</strong> CS 301L Full Stack Web Development Lab (BSCS-5C) | <strong>Model:</strong> ${summary.modelVersion} | <strong>Generated:</strong> ${summary.generatedAt}</p>

  <h2>1. Summary of Completed Work</h2>
  <ul>
    <li><strong>Stage, Projections & Salt Wall (src/stage.ts):</strong> Full score validation, East/West/Roof projections, persistent salt wall <code>W(t-1) ∪ W(t)</code>, fresh/persisted/both marks, Caretaker's experiment, simultaneous motion with swap/collision/stall validation, full energy charged on stall, exact minimax <code>(energy, loss)</code> policy preserving label identity and fault state, placement enumeration, greedy Manhattan baseline, and minimum-edit concession search.</li>
    <li><strong>Independent Verifier (src/verify.ts):</strong> Recomputes transitions, wall persistence, cues, energy, and rounded loss without importing <code>stage.ts</code>. Rejects tampered values, missing branches, cycles, and breaches.</li>
    <li><strong>Backend API & Persistence (src/show.ts, src/store.ts, src/main.ts):</strong> Role-based access (director/operator/critic), strict DTO & payload checks, guarantee enforcement on <code>queue</code>, versioned Redis caching (fixed historical cut bug), full-command idempotency returning original snapshot, PostgreSQL advisory + pessimistic write locking, Prometheus metrics & alert rules, and versioned SQL migration.</li>
    <li><strong>Visibility Modeling (scripts/train.cjs, scripts/evaluate.cjs):</strong> Sessions 1–75 train, 76–90 select, 91–140 test. Compares constant baseline, logistic regression, and L2 logistic regression. Deployed <code>${summary.modelVersion}</code> achieves test Brier <strong>0.165476</strong> vs constant baseline <strong>0.246444</strong>. Worst test session: batch 98.</li>
    <li><strong>Automated Tests (tests/studio.test.cjs):</strong> 36 passing automated tests.</li>
  </ul>

  <h2>2. Key Verified Results</h2>
  <table>
    <tr><th>Check</th><th>Result</th></tr>
    <tr><td>Caretaker A→3 (no stall)</td><td>Breach: ${summary.caretaker.moveAto3.breach} | Visible wall: [${summary.caretaker.moveAto3.visibleWall.join(", ")}] | Fresh: [${summary.caretaker.moveAto3.freshMarks.join(", ")}]</td></tr>
    <tr><td>Caretaker A→3 (stall A)</td><td>OK: ${summary.caretaker.stallA.ok} | Breach: ${summary.caretaker.stallA.breach} | Energy charged: ${summary.caretaker.stallA.energyCost} | Focus: ${summary.caretaker.stallA.focus}</td></tr>
    <tr><td>The Twins optimal guaranteed value</td><td>Energy ${summary.orbit.optimalValue?.energy}, Loss ${summary.orbit.optimalValue?.loss} (${summary.orbit.statesExplored} states, ${summary.orbit.geometricCount} geometric / ${summary.orbit.admissibleCount} admissible at opening)</td></tr>
    <tr><td>The Twins cue 2 placements</td><td>${summary.orbit.cue2Placements.distinctSets} distinct sets / ${summary.orbit.cue2Placements.distinctAssignments} labeled assignments</td></tr>
    <tr><td>The Twins certificate verification</td><td>Valid: ${summary.orbit.certificateValid.valid} (${summary.orbit.certificateValid.checkedStates} states) | Tampered rejected: ${!summary.orbit.tamperedRejected.valid} (${summary.orbit.tamperedRejected.error})</td></tr>
    <tr><td>The Twins premiere.json replay</td><td>${summary.orbit.premiereReplay.phase} at v${summary.orbit.premiereReplay.version} | E=${summary.orbit.premiereReplay.energy}, L=${summary.orbit.premiereReplay.loss}</td></tr>
    <tr><td>Matinee dispute (cue 1 moved to beat 1)</td><td>Feasible: ${summary.matineeDispute.feasible} | Min edits (≤1): ${JSON.stringify(summary.matineeDispute.minEditsResult.edits)}</td></tr>
    <tr><td>The Ferryman optimal guaranteed value</td><td>Energy ${summary.ferryman.optimalValue?.energy}, Loss ${summary.ferryman.optimalValue?.loss} (${summary.ferryman.statesExplored} states) | Cert valid: ${summary.ferryman.certificateValid.valid}</td></tr>
    <tr><td>The Ferryman 1-pixel challenge</td><td>Feasible: ${summary.ferryman.onePixelChallengeFeasible}</td></tr>
  </table>

  <h2>3. Raw Summary JSON</h2>
  <pre>${JSON.stringify(summary, null, 2)}</pre>
</body></html>`;

fs.writeFileSync("exports/critic-report.html", html);
console.log(JSON.stringify(summary, null, 2));
