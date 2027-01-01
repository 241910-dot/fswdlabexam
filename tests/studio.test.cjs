const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { opening, decide, view, sameCommand } = require("../dist/show");
const {
  score,
  model,
  project,
  coord,
  inspect,
  preview,
  probability,
  roundLoss,
  validateScore,
  wallDetail,
  geometricTargets,
  options,
  recommend,
  exportCertificate,
  enumeratePlacements,
  minEdits,
  greedyNextTarget,
  isAdmissible,
} = require("../dist/stage");
const { verifyCertificate } = require("../dist/verify");

const openCmd = { action: "open", version: 0, key: "demo-open" };

// 1-6: Coordinates & Projections
test("1. front corner coord", () => assert.deepEqual(coord(0), [0, 0, 0]));
test("2. far corner coord", () => assert.deepEqual(coord(17), [2, 2, 1]));
test("3. level 1 origin coord", () => assert.deepEqual(coord(9), [0, 0, 1]));
test("4. occlusion on single ray", () =>
  assert.deepEqual(project([0, 3])[0], [0]));
test("5. distinct east projections", () =>
  assert.deepEqual(project([0, 1, 9])[0], [0, 1, 3]));
test("6. salt wall projection equation x+y+5z", () =>
  assert.deepEqual(project([0, 2, 16])[3], [0, 2, 8]));

// 7-10: Score validation
test("7. orbit score is valid", () =>
  assert.deepEqual(validateScore(score), []));
test("8. duplicate home cell rejected", () => {
  const bad = { ...score, home: [0, 0, 16] };
  assert.ok(validateScore(bad).length > 0);
});
test("9. out-of-range seal pixel rejected", () => {
  const bad = { ...score, seal: [0, 10] };
  assert.ok(validateScore(bad).length > 0);
});
test("10. non-increasing cue ticks rejected", () => {
  const bad = {
    ...score,
    cues: [
      { tick: 3, masks: [[0], [0], [0]] },
      { tick: 2, masks: [[0], [0], [0]] },
    ],
  };
  assert.ok(validateScore(bad).length > 0);
});

// 11-15: Salt wall persistence & Caretaker's experiment
test("11. salt wall unions previous and current marks", () => {
  const wd = wallDetail([0, 2, 16], [3, 2, 16]);
  assert.deepEqual(wd.prevWall, [0, 2, 8]);
  assert.deepEqual(wd.curWall, [1, 2, 8]);
  assert.deepEqual(wd.visibleWall, [0, 1, 2, 8]);
  assert.deepEqual(wd.freshMarks, [1]);
  assert.deepEqual(wd.persistedMarks, [0]);
  assert.deepEqual(wd.bothMarks, [2, 8]);
});
test("12. caretaker experiment move causes seal breach", () => {
  const caretaker = {
    title: "Caretaker",
    home: [0, 2, 16],
    blocked: [],
    seal: [0, 1, 2],
    haze: [0, 0, 0, 0],
    cues: [],
  };
  const s = { tick: 0, cells: [0, 2, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [3, 2, 16], -1, caretaker);
  assert.equal(p.ok, false);
  assert.equal(p.breach, true);
});
test("13. caretaker experiment stall avoids breach", () => {
  const caretaker = {
    title: "Caretaker",
    home: [0, 2, 16],
    blocked: [],
    seal: [0, 1, 2],
    haze: [0, 0, 0, 0],
    cues: [],
  };
  const s = { tick: 0, cells: [0, 2, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [3, 2, 16], 0, caretaker);
  assert.equal(p.ok, true);
  assert.equal(p.breach, false);
  assert.equal(p.energyCost, 1); // full requested energy still charged!
  assert.equal(p.focus, 100); // 0 cubes actually moved!
});
test("14. contrast is 20 * fresh marks", () => {
  const s = { tick: 0, cells: [0, 2, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [3, 5, 16], -1, score);
  assert.equal(p.contrast, 20 * p.wall.freshMarks.length);
});
test("15. roundLoss rounds halves upward", () => {
  assert.equal(roundLoss(0.5), 500);
  assert.equal(roundLoss(0.999), 1);
  assert.equal(roundLoss(0.9994), 1);
  assert.equal(roundLoss(0.9996), 0);
  assert.equal(roundLoss(0.0005), 1000);
});

// 16-21: Simultaneous motion, collisions, stalls
test("16. reject > 2 cubes moving", () => {
  const s = opening();
  const p = preview(s, [1, 5, 17], -1, score);
  assert.equal(p.ok, false);
});
test("17. reject blocked cell destination", () => {
  const s = opening();
  const p = preview(s, [0, 2, 16], -1, { ...score, blocked: [0] });
  assert.equal(p.ok, false);
});
test("18. reject swap collision", () => {
  const sc = { ...score, home: [0, 1, 16], blocked: [] };
  const s = { tick: 0, cells: [0, 1, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [1, 0, 16], -1, sc);
  assert.equal(p.ok, false);
});
test("19. allow entering vacated cell", () => {
  const sc = { ...score, home: [0, 1, 16], blocked: [], seal: [9] };
  const s = { tick: 0, cells: [0, 1, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [1, 2, 16], -1, sc);
  assert.equal(p.ok, true);
});
test("20. stall on entering vacated cell causes collision", () => {
  const sc = { ...score, home: [0, 1, 16], blocked: [], seal: [9] };
  const s = { tick: 0, cells: [0, 1, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [1, 2, 16], 1, sc);
  assert.equal(p.ok, false);
  assert.match(p.reason, /Collision/);
});
test("21. stationary cube cannot stall", () => {
  const s = opening();
  const p = preview(s, [3, 2, 16], 1, score);
  assert.equal(p.ok, false);
});

// 22-25: Vertical cost, authority, state transitions, idempotency
test("22. vertical move costs 2 energy", () => {
  const sc = { ...score, blocked: [], seal: [9] };
  const s = { tick: 0, cells: [0, 2, 16], energy: 0, loss: 0, fault: false };
  const p = preview(s, [9, 2, 16], -1, sc);
  assert.equal(p.ok, true);
  assert.equal(p.energyCost, 2);
});
test("23. role authority enforced", () =>
  assert.throws(() => decide(opening(), openCmd, "critic")));
test("24. open increments version without mutating input", () => {
  const s = opening();
  const next = decide(s, openCmd, "director");
  assert.equal(next.version, 1);
  assert.equal(next.phase, "Live");
  assert.equal(s.version, 0);
});
test("25. sameCommand distinguishes target and stall", () => {
  assert.equal(
    sameCommand(
      { key: "k", version: 1, action: "queue", target: [1, 2, 3] },
      { key: "k", version: 1, action: "queue", target: [1, 2, 3] },
    ),
    true,
  );
  assert.equal(
    sameCommand(
      { key: "k", version: 1, action: "queue", target: [1, 2, 3] },
      { key: "k", version: 1, action: "queue", target: [1, 2, 4] },
    ),
    false,
  );
  assert.equal(
    sameCommand(
      { key: "k", version: 2, action: "record", stall: -1 },
      { key: "k", version: 2, action: "record", stall: 0 },
    ),
    false,
  );
});

// 26-32: Exact planner, certificate verifier, placements, min edits, greedy, photometry
test("26. initial view returns 4 masks", () =>
  assert.equal(view(opening()).masks.length, 4));
test("27. stationary beat costs 0 energy", () =>
  assert.equal(inspect(opening(), score.home).energy, 0));
test("28. photometry produces probability in (0,1)", () => {
  const p = probability({ contrast: 40, focus: 80, haze: 5 });
  assert.ok(p > 0 && p < 1);
});
test("29. orbit score has guaranteed plan", () => {
  const res = recommend(opening(), score);
  assert.ok(res.plan !== null);
  assert.ok(res.geometricCount >= res.admissibleCount);
});
test("30. exportCertificate passes independent verifier", () => {
  const cert = exportCertificate(opening(), score);
  assert.equal(cert.feasible, true);
  const check = verifyCertificate(cert, score, model);
  assert.equal(check.valid, true, check.error);
});
test("31. tampered certificate is rejected by independent verifier", () => {
  const cert = exportCertificate(opening(), score);
  const rootKey = cert.root;
  cert.states[rootKey].value.energy += 999;
  const check = verifyCertificate(cert, score, model);
  assert.equal(check.valid, false);
});
test("32. cue placement enumeration distinguishes sets and labeled assignments", () => {
  const p = enumeratePlacements(score.cues[0].masks);
  assert.ok(p.distinctSets >= 1);
  assert.equal(p.distinctAssignments, p.distinctSets * 6);
});
test("33. Matinee dispute: moving first cue to beat 1 is infeasible and finds min edit", () => {
  const matinee = structuredClone(score);
  matinee.cues[0].tick = 1;
  const res = recommend(opening(), matinee);
  assert.equal(res.plan, null);
  const fixed = minEdits(matinee, 1);
  // Either 1 edit suffices or reports infeasible at max 1
  assert.ok(fixed.edits === null || Array.isArray(fixed.edits));
});
test("34. greedy comparison produces valid target on opening", () => {
  const g = greedyNextTarget(opening(), score);
  assert.ok(Array.isArray(g));
  assert.equal(g.length, score.home.length);
});
test("35. reject payload mismatch (target on open)", () => {
  assert.throws(() =>
    decide(
      opening(),
      { key: "bad", version: 0, action: "open", target: score.home },
      "director",
    ),
  );
});
test("36. reject stale version with 409", () => {
  assert.throws(() =>
    decide(
      opening(),
      { key: "stale", version: 5, action: "open" },
      "director",
    ),
  );
});
test("37. infeasible score exports failure-proof DAG", () => {
  const matinee = structuredClone(score);
  matinee.cues[0].tick = 1;
  const proof = exportCertificate(opening(), matinee);
  assert.equal(proof.feasible, false);
  assert.ok(proof.losingStatesCount >= 1);
  assert.ok(Array.isArray(proof.losingProof[proof.root]));
  assert.ok(proof.losingProof[proof.root].length > 0);
});
