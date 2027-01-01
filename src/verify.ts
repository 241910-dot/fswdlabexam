// Independent policy certificate verifier.
// Intentionally does NOT import transition or scoring functions from stage.ts.

type CertScore = {
  title: string;
  home: number[];
  blocked: number[];
  seal: number[];
  haze: number[];
  cues: { tick: number; masks: number[][] }[];
};

type CertModel = {
  version: string;
  w: number[];
};

function vCoord(c: number): [number, number, number] {
  return [c % 3, Math.floor(c / 3) % 3, Math.floor(c / 9)];
}

function vUniq(arr: number[]): number[] {
  return Array.from(new Set(arr)).sort((a, b) => a - b);
}

function vProject(cells: number[]) {
  const pts = cells.map(vCoord);
  return {
    east: vUniq(pts.map(([x, , z]) => x + 3 * z)),
    west: vUniq(pts.map(([, y, z]) => y + 3 * z)),
    roof: vUniq(pts.map(([x, y]) => x + 3 * y)),
    wall: vUniq(pts.map(([x, y, z]) => x + y + 5 * z)),
  };
}

function vParseKey(k: string): { tick: number; fault: boolean; cells: number[] } | null {
  const m = /^(\d+):([01]):([\d,]+)$/.exec(k);
  if (!m) return null;
  return {
    tick: Number(m[1]),
    fault: m[2] === "1",
    cells: m[3].split(",").map(Number),
  };
}

function vLoss(
  contrast: number,
  focus: number,
  haze: number,
  model: CertModel,
): number {
  const z =
    model.w[0] +
    model.w[1] * (contrast / 100) +
    model.w[2] * (focus / 100) +
    model.w[3] * (haze / 25);
  const p = 1 / (1 + Math.exp(-z));
  return Math.floor(1000 * (1 - p) + 0.5);
}

function vEqArr(a: number[], b: number[]): boolean {
  const ua = vUniq(a),
    ub = vUniq(b);
  return ua.length === ub.length && ua.every((v, i) => v === ub[i]);
}

function vCmp(a: { energy: number; loss: number }, b: { energy: number; loss: number }) {
  return a.energy !== b.energy ? a.energy - b.energy : a.loss - b.loss;
}

export function verifyCertificate(
  cert: any,
  sc: CertScore,
  model: CertModel,
): { valid: boolean; error?: string; checkedStates: number } {
  if (!cert || !cert.feasible || !cert.root || !cert.states)
    return { valid: false, error: "Certificate missing required fields", checkedStates: 0 };

  const visiting = new Set<string>();
  const verified = new Set<string>();

  function dfs(key: string): { ok: true; value: { energy: number; loss: number } } | { ok: false; error: string } {
    if (visiting.has(key))
      return { ok: false, error: `Cycle detected at state ${key}` };
    const st = vParseKey(key);
    if (!st) return { ok: false, error: `Malformed state key ${key}` };

    // Closing beat
    if (st.tick === sc.haze.length) {
      if (!st.cells.every((v, i) => v === sc.home[i]))
        return { ok: false, error: `Closing state ${key} does not match home` };
      verified.add(key);
      return { ok: true, value: { energy: 0, loss: 0 } };
    }

    const node = cert.states[key];
    if (!node) return { ok: false, error: `Missing state entry ${key}` };
    if (verified.has(key)) return { ok: true, value: node.value };

    const target: number[] = node.target;
    if (!Array.isArray(target) || target.length !== sc.home.length)
      return { ok: false, error: `Invalid target at ${key}` };
    if (target.some((c) => !Number.isInteger(c) || c < 0 || c >= 18 || sc.blocked.includes(c)))
      return { ok: false, error: `Target out of bounds or blocked at ${key}` };
    if (vUniq(target).length !== target.length)
      return { ok: false, error: `Duplicate destination in target at ${key}` };

    const moving = target
      .map((v, i) => (v !== st.cells[i] ? i : -1))
      .filter((i) => i >= 0);
    if (moving.length > 2)
      return { ok: false, error: `More than 2 cubes moving at ${key}` };
    for (const i of moving) {
      const [x1, y1, z1] = vCoord(st.cells[i]);
      const [x2, y2, z2] = vCoord(target[i]);
      if (Math.abs(x1 - x2) + Math.abs(y1 - y2) + Math.abs(z1 - z2) !== 1)
        return { ok: false, error: `Non-unit move at ${key}` };
    }

    const expectedOutcomes = st.fault ? [-1] : [-1, ...moving];
    visiting.add(key);

    let worst = { energy: -1, loss: -1 };
    for (const out of expectedOutcomes) {
      const b = node.branches?.[String(out)];
      if (!b) return { ok: false, error: `Missing branch ${out} at ${key}` };

      const realised = target.map((v, i) => (i === out ? st.cells[i] : v));
      if (vUniq(realised).length !== realised.length)
        return { ok: false, error: `Collision in outcome ${out} at ${key}` };
      for (let i = 0; i < realised.length; i++) {
        for (let j = i + 1; j < realised.length; j++) {
          if (st.cells[i] === realised[j] && st.cells[j] === realised[i])
            return { ok: false, error: `Swap collision in outcome ${out} at ${key}` };
        }
      }

      const prevWall = vProject(st.cells).wall;
      const curProj = vProject(realised);
      const visible = vUniq([...prevWall, ...curProj.wall]);
      if (sc.seal.every((p) => visible.includes(p)))
        return { ok: false, error: `Salt wall breach in outcome ${out} at ${key}` };

      const cue = sc.cues.find((c) => c.tick === st.tick + 1);
      if (cue) {
        if (
          !vEqArr(cue.masks[0], curProj.east) ||
          !vEqArr(cue.masks[1], curProj.west) ||
          !vEqArr(cue.masks[2], curProj.roof)
        )
          return { ok: false, error: `Cue mismatch in outcome ${out} at ${key}` };
      }

      const energy = moving.reduce(
        (acc, i) => acc + (Math.abs(target[i] - st.cells[i]) === 9 ? 2 : 1),
        0,
      );
      const fresh = curProj.wall.filter((p) => !prevWall.includes(p)).length;
      const actualMoved = realised.filter((v, i) => v !== st.cells[i]).length;
      const loss = vLoss(20 * fresh, 100 - 20 * actualMoved, sc.haze[st.tick], model);

      if (!b.imm || b.imm.energy !== energy || b.imm.loss !== loss)
        return { ok: false, error: `Immediate cost mismatch in branch ${out} at ${key}` };

      const expectedNext = `${st.tick + 1}:${st.fault || out >= 0 ? 1 : 0}:${realised.join(",")}`;
      if (b.nextKey !== expectedNext)
        return { ok: false, error: `Next state mismatch in branch ${out} at ${key}` };

      const child = dfs(expectedNext);
      if (!child.ok) return child;

      const total = {
        energy: energy + child.value.energy,
        loss: loss + child.value.loss,
      };
      if (!b.total || b.total.energy !== total.energy || b.total.loss !== total.loss)
        return { ok: false, error: `Branch total mismatch in branch ${out} at ${key}` };

      if (worst.energy < 0 || vCmp(total, worst) > 0) worst = total;
    }

    visiting.delete(key);
    if (!node.value || node.value.energy !== worst.energy || node.value.loss !== worst.loss)
      return { ok: false, error: `Node value mismatch at ${key}` };

    verified.add(key);
    return { ok: true, value: worst };
  }

  const res = dfs(cert.root);
  if (!res.ok) return { valid: false, error: res.error, checkedStates: verified.size };
  if (
    cert.value &&
    (cert.value.energy !== res.value.energy || cert.value.loss !== res.value.loss)
  )
    return { valid: false, error: "Root value mismatch", checkedStates: verified.size };

  return { valid: true, checkedStates: verified.size };
}
