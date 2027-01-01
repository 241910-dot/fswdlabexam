import { readFileSync } from "node:fs";

const data = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));

export type Cue = { tick: number; masks: number[][] };
export type Score = {
  title: string;
  home: number[];
  blocked: number[];
  seal: number[];
  haze: number[];
  cues: Cue[];
};
export type CostPair = { energy: number; loss: number };

export const score: Score = data(
  process.env.SCORE === "tide" ? "tide" : "orbit",
);
export const model: {
  version: string;
  w: number[];
  brier?: number;
  trainingRows?: number;
  features?: string[];
  calibration?: string;
} = data("model");

export type Position = {
  cells: number[];
  tick: number;
  energy: number;
  loss: number;
  fault: boolean;
};

export function probability(s: {
  contrast: number;
  focus: number;
  haze: number;
}): number {
  const x = [1, s.contrast / 100, s.focus / 100, s.haze / 25];
  return 1 / (1 + Math.exp(-x.reduce((a, v, i) => a + v * model.w[i], 0)));
}

export const coord = (i: number): [number, number, number] => [
  i % 3,
  Math.floor(i / 3) % 3,
  Math.floor(i / 9),
];

const unique = (a: number[]) => Array.from(new Set(a)).sort((a, b) => a - b);

export function project(a: number[]): number[][] {
  const pixels = a
    .map(coord)
    .map(([x, y, z]) => [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z]);
  return [0, 1, 2, 3].map((k) => unique(pixels.map((p) => p[k])));
}

export function validateScore(sc: Score): string[] {
  const errors: string[] = [];
  if (!sc || typeof sc.title !== "string" || !sc.title.trim())
    errors.push("Missing title");
  if (
    !Array.isArray(sc.home) ||
    sc.home.length < 2 ||
    sc.home.length > 4 ||
    !sc.home.every((c) => Number.isInteger(c) && c >= 0 && c < 18)
  )
    errors.push("home must have 2 to 4 integers in 0..17");
  if (Array.isArray(sc.home) && unique(sc.home).length !== sc.home.length)
    errors.push("home contains duplicate cells");
  if (
    !Array.isArray(sc.blocked) ||
    sc.blocked.length > 4 ||
    !sc.blocked.every((c) => Number.isInteger(c) && c >= 0 && c < 18)
  )
    errors.push("blocked must have at most 4 integers in 0..17");
  if (
    Array.isArray(sc.home) &&
    Array.isArray(sc.blocked) &&
    sc.home.some((c) => sc.blocked.includes(c))
  )
    errors.push("home overlaps blocked cells");
  if (
    !Array.isArray(sc.seal) ||
    sc.seal.length === 0 ||
    !sc.seal.every((p) => Number.isInteger(p) && p >= 0 && p < 10)
  )
    errors.push("seal must be nonempty integers in 0..9");
  if (Array.isArray(sc.seal) && unique(sc.seal).length !== sc.seal.length)
    errors.push("seal contains duplicate pixels");
  if (
    !Array.isArray(sc.haze) ||
    sc.haze.length < 4 ||
    sc.haze.length > 8 ||
    !sc.haze.every((h) => Number.isInteger(h) && h >= 0 && h <= 25)
  )
    errors.push("haze must have 4 to 8 integers in 0..25");
  if (!Array.isArray(sc.cues)) {
    errors.push("cues must be an array");
  } else {
    let prevTick = 0;
    for (const cue of sc.cues) {
      if (
        !Number.isInteger(cue.tick) ||
        cue.tick < 1 ||
        cue.tick > (sc.haze?.length ?? 0)
      )
        errors.push(`Invalid cue tick ${cue.tick}`);
      if (cue.tick <= prevTick)
        errors.push(`Cue ticks must be strictly increasing (${cue.tick})`);
      prevTick = cue.tick;
      if (!Array.isArray(cue.masks) || cue.masks.length !== 3) {
        errors.push(`Cue at tick ${cue.tick} must have 3 masks`);
      } else {
        const limits = [6, 6, 9];
        cue.masks.forEach((m, k) => {
          if (
            !Array.isArray(m) ||
            !m.every((p) => Number.isInteger(p) && p >= 0 && p < limits[k])
          )
            errors.push(`Cue ${cue.tick} mask ${k} out of range`);
          else if (unique(m).length !== m.length)
            errors.push(`Cue ${cue.tick} mask ${k} has duplicate pixels`);
        });
      }
    }
  }
  if (errors.length === 0) {
    const w0 = project(sc.home)[3];
    if (sc.seal.every((p) => w0.includes(p)))
      errors.push("Opening pose breaches the salt wall seal");
  }
  return errors;
}

export function roundLoss(prob: number): number {
  return Math.floor(1000 * (1 - prob) + 0.5);
}

export function compareCost(a: CostPair, b: CostPair): number {
  if (a.energy !== b.energy) return a.energy - b.energy;
  return a.loss - b.loss;
}

export function wallDetail(prevCells: number[], curCells: number[]) {
  const prevWall = project(prevCells)[3];
  const curWall = project(curCells)[3];
  const visibleWall = unique([...prevWall, ...curWall]);
  const freshMarks = curWall.filter((p) => !prevWall.includes(p));
  const persistedMarks = prevWall.filter((p) => !curWall.includes(p));
  const bothMarks = curWall.filter((p) => prevWall.includes(p));
  return { prevWall, curWall, visibleWall, freshMarks, persistedMarks, bothMarks };
}

export function analyse(s: Position, sc: Score = score, prevCells?: number[]) {
  const masks = project(s.cells);
  const wDetail = prevCells
    ? wallDetail(prevCells, s.cells)
    : {
        prevWall: masks[3],
        curWall: masks[3],
        visibleWall: masks[3],
        freshMarks: [] as number[],
        persistedMarks: [] as number[],
        bothMarks: masks[3],
      };
  const cue = sc.cues.find((c) => c.tick === s.tick);
  const distance =
    cue?.masks.map(
      (m, i) =>
        m.filter((p) => !masks[i].includes(p)).length +
        masks[i].filter((p) => !m.includes(p)).length,
    ) ?? [];
  const breach = sc.seal.every((p) => wDetail.visibleWall.includes(p));
  return {
    masks: [masks[0], masks[1], masks[2], wDetail.visibleWall],
    frameWall: masks[3],
    ...wDetail,
    breach,
    distance,
    match: cue
      ? cue.masks.every((m, i) => {
          const u = unique(m);
          return (
            u.length === masks[i].length &&
            u.every((p, idx) => p === masks[i][idx])
          );
        })
      : true,
    next: sc.cues.find((c) => c.tick > s.tick),
  };
}

function isUnitStep(a: number, b: number): boolean {
  const [x1, y1, z1] = coord(a);
  const [x2, y2, z2] = coord(b);
  return Math.abs(x1 - x2) + Math.abs(y1 - y2) + Math.abs(z1 - z2) === 1;
}

export function inspect(
  s: Position,
  target: number[],
  stall = -1,
  sc: Score = score,
): Position | null {
  const p = preview(s, target, stall, sc);
  return p.ok ? p.frame! : null;
}

export type PreviewResult = {
  ok: boolean;
  reason?: string;
  proposed: number[];
  realised?: number[];
  moving: number[];
  actualMoved: number[];
  stall: number;
  energyCost: number;
  lossCost: number;
  contrast: number;
  focus: number;
  haze: number;
  probability: number;
  masks?: number[][];
  wall?: ReturnType<typeof wallDetail>;
  breach?: boolean;
  cueDiff?: { screen: number; missing: number[]; extra: number[] }[];
  frame?: Position;
};

export function preview(
  s: Position,
  target: number[],
  stall = -1,
  sc: Score = score,
): PreviewResult {
  const base: PreviewResult = {
    ok: false,
    proposed: target,
    moving: [],
    actualMoved: [],
    stall,
    energyCost: 0,
    lossCost: 0,
    contrast: 0,
    focus: 100,
    haze: sc.haze[s.tick] ?? 0,
    probability: 1,
  };
  if (
    !Array.isArray(target) ||
    target.length !== s.cells.length ||
    !target.every((i) => Number.isInteger(i) && i >= 0 && i < 18)
  )
    return { ...base, reason: "Target must be valid cell indices in 0..17" };
  if (target.some((i) => sc.blocked.includes(i)))
    return { ...base, reason: "Target occupies a blocked cell" };
  if (unique(target).length !== target.length)
    return { ...base, reason: "Target contains duplicate destinations" };
  if (s.tick >= sc.haze.length)
    return { ...base, reason: "Show has already reached closing beat" };

  const moving = target
    .map((v, i) => (v !== s.cells[i] ? i : -1))
    .filter((i) => i >= 0);
  base.moving = moving;

  if (moving.length > 2)
    return { ...base, reason: "At most two cubes may move in one beat" };
  if (moving.some((i) => !isUnitStep(s.cells[i], target[i])))
    return {
      ...base,
      reason: "Each move must change exactly one coordinate by 1",
    };
  // Check swap on proposed full execution
  for (let i = 0; i < target.length; i++) {
    for (let j = i + 1; j < target.length; j++) {
      if (s.cells[i] === target[j] && s.cells[j] === target[i])
        return { ...base, reason: "Two cubes may not exchange positions" };
    }
  }
  if (stall !== -1) {
    if (!Number.isInteger(stall) || stall < 0 || stall >= s.cells.length)
      return { ...base, reason: "Invalid stall index" };
    if (s.fault) return { ...base, reason: "Stall allowance already used" };
    if (!moving.includes(stall))
      return { ...base, reason: "A stationary cube cannot stall" };
  }

  const cells = target.map((v, i) => (i === stall ? s.cells[i] : v));
  const actualMoved = cells
    .map((v, i) => (v !== s.cells[i] ? i : -1))
    .filter((i) => i >= 0);
  base.realised = cells;
  base.actualMoved = actualMoved;

  if (unique(cells).length !== cells.length)
    return {
      ...base,
      reason: "Collision: two cubes occupy the same cell after stall",
    };
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      if (s.cells[i] === cells[j] && s.cells[j] === cells[i])
        return { ...base, reason: "Collision: cubes exchange positions" };
    }
  }

  const wd = wallDetail(s.cells, cells);
  const masks = project(cells);
  const breach = sc.seal.every((p) => wd.visibleWall.includes(p));
  const energyCost = moving.reduce(
    (n, i) => n + (Math.abs(target[i] - s.cells[i]) === 9 ? 2 : 1),
    0,
  );
  const contrast = 20 * wd.freshMarks.length;
  const focus = 100 - 20 * actualMoved.length;
  const haze = sc.haze[s.tick];
  const light = probability({ contrast, focus, haze });
  const lossCost = roundLoss(light);
  const cue = sc.cues.find((c) => c.tick === s.tick + 1);
  const cueDiff = cue
    ? cue.masks.map((m, k) => ({
        screen: k,
        missing: m.filter((p) => !masks[k].includes(p)),
        extra: masks[k].filter((p) => !m.includes(p)),
      }))
    : [];
  const cueOk = cueDiff.every(
    (d) => d.missing.length === 0 && d.extra.length === 0,
  );
  const frame: Position = {
    tick: s.tick + 1,
    cells,
    energy: s.energy + energyCost,
    loss: s.loss + lossCost,
    fault: s.fault || stall >= 0,
  };

  let reason: string | undefined;
  if (breach) reason = "Salt wall seal breached";
  else if (!cueOk) reason = "Does not match required audience cue";

  return {
    ok: !reason,
    reason,
    proposed: target,
    realised: cells,
    moving,
    actualMoved,
    stall,
    energyCost,
    lossCost,
    contrast,
    focus,
    haze,
    probability: light,
    masks: [masks[0], masks[1], masks[2], wd.visibleWall],
    wall: wd,
    breach,
    cueDiff,
    frame,
  };
}

export function geometricTargets(s: Position, sc: Score = score): number[][] {
  if (s.tick >= sc.haze.length) return [];
  const out: number[][] = [];
  function visit(a: number[], moves: number) {
    const i = a.length;
    if (i === s.cells.length) {
      if (unique(a).length !== a.length) return;
      for (let x = 0; x < a.length; x++)
        for (let y = x + 1; y < a.length; y++)
          if (s.cells[x] === a[y] && s.cells[y] === a[x]) return;
      out.push(a);
      return;
    }
    const [cx, cy, cz] = coord(s.cells[i]);
    const deltas: number[] = [0];
    if (moves < 2) {
      if (cz > 0) deltas.push(-9);
      if (cy > 0) deltas.push(-3);
      if (cx > 0) deltas.push(-1);
      if (cx < 2) deltas.push(1);
      if (cy < 2) deltas.push(3);
      if (cz < 1) deltas.push(9);
    }
    for (const d of deltas) {
      const next = s.cells[i] + d;
      if (sc.blocked.includes(next)) continue;
      visit([...a, next], moves + Number(d !== 0));
    }
  }
  visit([], 0);
  out.sort(compareTargets);
  return out;
}

export function compareTargets(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function permittedOutcomes(
  s: Position,
  target: number[],
): number[] {
  const moving = target
    .map((v, i) => (v !== s.cells[i] ? i : -1))
    .filter((i) => i >= 0);
  if (s.fault) return [-1];
  return [-1, ...moving];
}

export function options(s: Position, sc: Score = score): number[][] {
  return geometricTargets(s, sc).filter((t) => inspect(s, t, -1, sc) !== null);
}

export type PolicyNode = {
  value: CostPair;
  target: number[];
  branches: Record<string, { outcome: number; imm: CostPair; nextKey: string; total: CostPair }>;
  worstOutcome: number;
};

export function recommend(s: Position, sc: Score = score) {
  const t0 = performance.now();
  const memo = new Map<string, PolicyNode | null>();
  const stateKey = (a: Position) =>
    `${a.tick}:${a.fault ? 1 : 0}:${a.cells.join(",")}`;

  function search(a: Position): PolicyNode | null {
    if (a.tick === sc.haze.length) {
      const ok = a.cells.every((v, i) => v === sc.home[i]);
      return ok
        ? {
            value: { energy: 0, loss: 0 },
            target: [],
            branches: {},
            worstOutcome: -1,
          }
        : null;
    }
    const key = stateKey(a);
    if (memo.has(key)) return memo.get(key)!;

    let best: PolicyNode | null = null;
    for (const target of geometricTargets(a, sc)) {
      const outcomes = permittedOutcomes(a, target);
      let admissible = true;
      let worst: CostPair = { energy: -1, loss: -1 };
      let worstOutcome = -1;
      const branches: PolicyNode["branches"] = {};

      for (const out of outcomes) {
        const p = preview(a, target, out, sc);
        if (!p.ok || !p.frame) {
          admissible = false;
          break;
        }
        const tail = search(p.frame);
        if (!tail) {
          admissible = false;
          break;
        }
        const imm: CostPair = { energy: p.energyCost, loss: p.lossCost };
        const total: CostPair = {
          energy: imm.energy + tail.value.energy,
          loss: imm.loss + tail.value.loss,
        };
        branches[String(out)] = {
          outcome: out,
          imm,
          nextKey: stateKey(p.frame),
          total,
        };
        if (worst.energy < 0 || compareCost(total, worst) > 0) {
          worst = total;
          worstOutcome = out;
        }
      }

      if (!admissible) continue;
      if (
        !best ||
        compareCost(worst, best.value) < 0 ||
        (compareCost(worst, best.value) === 0 &&
          compareTargets(target, best.target) < 0)
      ) {
        best = { value: worst, target, branches, worstOutcome };
      }
    }

    memo.set(key, best);
    return best;
  }

  const root = search(s);
  const elapsedMs = performance.now() - t0;

  // Build path along worst outcome and uninterrupted path
  const path: number[][] = [];
  const worstTrace: {
    tick: number;
    cells: number[];
    target: number[];
    outcome: number;
    imm: CostPair;
  }[] = [];
  let cur: Position = { ...s };
  while (cur.tick < sc.haze.length) {
    const node = memo.get(stateKey(cur));
    if (!node || !node.target.length) break;
    path.push(node.target);
    const b = node.branches[String(node.worstOutcome)];
    worstTrace.push({
      tick: cur.tick,
      cells: cur.cells,
      target: node.target,
      outcome: node.worstOutcome,
      imm: b.imm,
    });
    const nextP = preview(cur, node.target, node.worstOutcome, sc);
    if (!nextP.ok || !nextP.frame) break;
    cur = nextP.frame;
  }

  let uninterrupted: CostPair | null = { energy: 0, loss: 0 };
  let uCur: Position = { ...s };
  while (uCur.tick < sc.haze.length) {
    const node = memo.get(stateKey(uCur));
    if (!node || !node.target.length) {
      uninterrupted = null;
      break;
    }
    const p = preview(uCur, node.target, -1, sc);
    if (!p.ok || !p.frame) {
      uninterrupted = null;
      break;
    }
    uninterrupted.energy += p.energyCost;
    uninterrupted.loss += p.lossCost;
    uCur = p.frame;
  }

  // Admissible targets at current state
  const geomCount = geometricTargets(s, sc).length;
  const admissibleTargets = geometricTargets(s, sc).filter((target) =>
    permittedOutcomes(s, target).every((out) => {
      const p = preview(s, target, out, sc);
      if (!p.ok || !p.frame) return false;
      return search(p.frame) !== null;
    }),
  );

  return {
    plan: root
      ? {
          cost: root.value.energy,
          value: root.value,
          target: root.target,
          path,
          worstOutcome: root.worstOutcome,
          worstTrace,
          uninterrupted,
        }
      : null,
    states: memo.size,
    elapsedMs,
    peakMemoryBytes: process.memoryUsage().rss,
    geometricCount: geomCount,
    admissibleCount: admissibleTargets.length,
    modelVersion: model.version,
    scoreTitle: sc.title,
  };
}

export function isAdmissible(
  s: Position,
  target: number[],
  sc: Score = score,
): boolean {
  const outcomes = permittedOutcomes(s, target);
  if (!outcomes.every((out) => preview(s, target, out, sc).ok)) return false;
  return outcomes.every((out) => {
    const p = preview(s, target, out, sc);
    if (!p.ok || !p.frame) return false;
    return recommend(p.frame, sc).plan !== null;
  });
}

export function exportCertificate(s: Position, sc: Score = score) {
  const states: Record<string, any> = {};
  const memo = new Map<string, PolicyNode | null>();
  const stateKey = (a: Position) =>
    `${a.tick}:${a.fault ? 1 : 0}:${a.cells.join(",")}`;

  function search(a: Position): PolicyNode | null {
    if (a.tick === sc.haze.length) {
      const ok = a.cells.every((v, i) => v === sc.home[i]);
      const node: PolicyNode | null = ok
        ? {
            value: { energy: 0, loss: 0 },
            target: [],
            branches: {},
            worstOutcome: -1,
          }
        : null;
      memo.set(stateKey(a), node);
      return node;
    }
    const key = stateKey(a);
    if (memo.has(key)) return memo.get(key)!;
    let best: PolicyNode | null = null;
    for (const target of geometricTargets(a, sc)) {
      const outcomes = permittedOutcomes(a, target);
      let admissible = true;
      let worst: CostPair = { energy: -1, loss: -1 };
      let worstOutcome = -1;
      const branches: PolicyNode["branches"] = {};
      for (const out of outcomes) {
        const p = preview(a, target, out, sc);
        if (!p.ok || !p.frame) {
          admissible = false;
          break;
        }
        const tail = search(p.frame);
        if (!tail) {
          admissible = false;
          break;
        }
        const imm = { energy: p.energyCost, loss: p.lossCost };
        const total = {
          energy: imm.energy + tail.value.energy,
          loss: imm.loss + tail.value.loss,
        };
        branches[String(out)] = {
          outcome: out,
          imm,
          nextKey: stateKey(p.frame),
          total,
        };
        if (worst.energy < 0 || compareCost(total, worst) > 0) {
          worst = total;
          worstOutcome = out;
        }
      }
      if (!admissible) continue;
      if (
        !best ||
        compareCost(worst, best.value) < 0 ||
        (compareCost(worst, best.value) === 0 &&
          compareTargets(target, best.target) < 0)
      ) {
        best = { value: worst, target, branches, worstOutcome };
      }
    }
    memo.set(key, best);
    return best;
  }

  const root = search(s);
  if (!root) {
    // Build finite failure-proof DAG for losing states reachable from opening
    const losingProof: Record<
      string,
      { target: number[]; violation?: string; losingOutcome?: number; nextKey?: string }[]
    > = {};
    const pVisited = new Set<string>();
    const pStack: Position[] = [s];
    while (pStack.length && pVisited.size < 200) {
      const cur = pStack.pop()!;
      const ck = stateKey(cur);
      if (pVisited.has(ck) || cur.tick >= sc.haze.length) continue;
      pVisited.add(ck);
      const refutations: {
        target: number[];
        violation?: string;
        losingOutcome?: number;
        nextKey?: string;
      }[] = [];
      for (const target of geometricTargets(cur, sc)) {
        const outcomes = permittedOutcomes(cur, target);
        let refuted = false;
        for (const out of outcomes) {
          const p = preview(cur, target, out, sc);
          if (!p.ok || !p.frame) {
            refutations.push({
              target,
              violation: p.reason || "Invalid transition",
              losingOutcome: out,
            });
            refuted = true;
            break;
          }
          const nk = stateKey(p.frame);
          const tail = search(p.frame);
          if (!tail) {
            refutations.push({
              target,
              violation:
                p.frame.tick === sc.haze.length
                  ? "Closing pose does not match home"
                  : "Leads to losing state",
              losingOutcome: out,
              nextKey: nk,
            });
            if (p.frame.tick < sc.haze.length && !pVisited.has(nk))
              pStack.push(p.frame);
            refuted = true;
            break;
          }
        }
        if (!refuted) {
          refutations.push({ target, violation: "Unexpectedly admissible" });
        }
      }
      losingProof[ck] = refutations;
    }
    return {
      feasible: false,
      scoreTitle: sc.title,
      modelVersion: model.version,
      root: stateKey(s),
      losingStatesCount: Object.keys(losingProof).length,
      losingProof,
    };
  }

  // Collect reachable subgraph
  const visited = new Set<string>();
  const stack = [stateKey(s)];
  while (stack.length) {
    const k = stack.pop()!;
    if (visited.has(k)) continue;
    visited.add(k);
    const node = memo.get(k);
    if (!node) continue;
    states[k] = {
      value: node.value,
      target: node.target,
      worstOutcome: node.worstOutcome,
      branches: node.branches,
    };
    for (const b of Object.values(node.branches)) {
      if (!visited.has(b.nextKey)) stack.push(b.nextKey);
    }
  }

  return {
    feasible: true,
    scoreTitle: sc.title,
    modelVersion: model.version,
    root: stateKey(s),
    value: root.value,
    states,
  };
}

export function enumeratePlacements(cueMasks: number[][], numCubes = score.home.length, blocked = score.blocked) {
  const validCells: number[] = [];
  for (let c = 0; c < 18; c++) {
    if (blocked.includes(c)) continue;
    const [x, y, z] = coord(c);
    if (
      cueMasks[0].includes(x + 3 * z) &&
      cueMasks[1].includes(y + 3 * z) &&
      cueMasks[2].includes(x + 3 * y)
    )
      validCells.push(c);
  }
  const sets: number[][] = [];
  const assignments: number[][] = [];
  function choose(start: number, picked: number[]) {
    if (picked.length === numCubes) {
      const m = project(picked);
      const ok = [0, 1, 2].every((k) => {
        const u = unique(cueMasks[k]);
        return u.length === m[k].length && u.every((p, i) => p === m[k][i]);
      });
      if (ok) {
        sets.push([...picked]);
        permute(picked, [], assignments);
      }
      return;
    }
    for (let i = start; i < validCells.length; i++) {
      choose(i + 1, [...picked, validCells[i]]);
    }
  }
  function permute(rem: number[], cur: number[], out: number[][]) {
    if (rem.length === 0) {
      out.push(cur);
      return;
    }
    for (let i = 0; i < rem.length; i++) {
      permute(
        [...rem.slice(0, i), ...rem.slice(i + 1)],
        [...cur, rem[i]],
        out,
      );
    }
  }
  choose(0, []);
  return {
    distinctSets: sets.length,
    distinctAssignments: assignments.length,
    sets,
    assignments,
  };
}

export function minEdits(sc: Score = score, maxEdits = 2) {
  const basePos: Position = {
    tick: 0,
    cells: sc.home,
    energy: 0,
    loss: 0,
    fault: false,
  };
  if (recommend(basePos, sc).plan) {
    return { edits: [], score: sc, feasible: true };
  }
  const limits = [6, 6, 9];
  const candidates: [number, number, number][] = [];
  for (const cue of sc.cues) {
    for (let screen = 0; screen < 3; screen++) {
      for (let pixel = 0; pixel < limits[screen]; pixel++) {
        candidates.push([cue.tick, screen, pixel]);
      }
    }
  }
  function applyEdits(edits: [number, number, number][]): Score {
    const copy: Score = structuredClone(sc);
    for (const [tick, screen, pixel] of edits) {
      const cue = copy.cues.find((c) => c.tick === tick)!;
      const arr = cue.masks[screen];
      const idx = arr.indexOf(pixel);
      if (idx >= 0) arr.splice(idx, 1);
      else {
        arr.push(pixel);
        arr.sort((a, b) => a - b);
      }
    }
    return copy;
  }
  for (let size = 1; size <= maxEdits; size++) {
    let found: { edits: [number, number, number][]; score: Score } | null = null;
    function dfs(start: number, picked: [number, number, number][]) {
      if (found) return;
      if (picked.length === size) {
        const mod = applyEdits(picked);
        if (recommend(basePos, mod).plan) {
          found = { edits: [...picked], score: mod };
        }
        return;
      }
      for (let i = start; i < candidates.length; i++) {
        dfs(i + 1, [...picked, candidates[i]]);
        if (found) return;
      }
    }
    dfs(0, []);
    if (found) return { ...(found as any), feasible: true };
  }
  return { edits: null, score: sc, feasible: false };
}

export function greedyNextTarget(s: Position, sc: Score = score): number[] | null {
  const nextCue = sc.cues.find((c) => c.tick > s.tick);
  const goals = nextCue
    ? enumeratePlacements(nextCue.masks, s.cells.length, sc.blocked).assignments
    : [sc.home];
  const legal = options(s, sc);
  if (!legal.length || !goals.length) return null;
  let best: number[] | null = null;
  let bestDist = Infinity;
  const dist = (a: number[], b: number[]) =>
    a.reduce((sum, cell, i) => {
      const [x1, y1, z1] = coord(cell);
      const [x2, y2, z2] = coord(b[i]);
      return sum + Math.abs(x1 - x2) + Math.abs(y1 - y2) + Math.abs(z1 - z2);
    }, 0);
  for (const t of legal) {
    let minD = Infinity;
    for (const g of goals) {
      const d = dist(t, g);
      if (d < minD) minD = d;
    }
    if (
      minD < bestDist ||
      (minD === bestDist && best && compareTargets(t, best) < 0)
    ) {
      bestDist = minD;
      best = t;
    }
  }
  return best;
}
