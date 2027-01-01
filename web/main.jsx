import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useSelector, useDispatch } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";

const desk = createSlice({
  name: "stage",
  initialState: { show: null, events: [], score: null },
  reducers: { load: (s, a) => ({ ...s, ...a.payload }) },
});
const store = configureStore({ reducer: desk.reducer });
const letters = ["A", "B", "C", "D"];

function coord(i) {
  return [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)];
}

function projectMasks(cells) {
  const pts = cells.map(coord);
  const uniq = (a) => Array.from(new Set(a)).sort((x, y) => x - y);
  return [
    uniq(pts.map(([x, , z]) => x + 3 * z)),
    uniq(pts.map(([, y, z]) => y + 3 * z)),
    uniq(pts.map(([x, y]) => x + 3 * y)),
    uniq(pts.map(([x, y, z]) => x + y + 5 * z)),
  ];
}

function Grid({
  name,
  pixels,
  width = 3,
  height = 2,
  ghost = [],
  offset = 0,
  cells,
  selectedPixel,
  onSelectPixel,
  highlightCubes = [],
  screenIndex,
  freshMarks = [],
  persistedMarks = [],
}) {
  return (
    <article>
      <h3>{name}</h3>
      <div
        className="pixels"
        style={{ gridTemplateColumns: "repeat(" + width + ",1fr)" }}
      >
        {Array.from({ length: width * height }, (_, i) => {
          const p = i + offset;
          const hit = pixels.includes(p);
          const cubeIdx = cells ? cells.indexOf(p) : -1;
          const isFresh = screenIndex === 3 && freshMarks.includes(p);
          const isPersisted = screenIndex === 3 && persistedMarks.includes(p);
          const isHighlighted =
            cubeIdx >= 0 && highlightCubes.includes(cubeIdx);
          const isSelected =
            selectedPixel &&
            selectedPixel.screen === screenIndex &&
            selectedPixel.pixel === p;
          const cls = [
            hit ? "occupied" : "",
            ghost.includes(p) ? "guide" : "",
            isSelected || isHighlighted ? "border border-warning border-3" : "",
            isFresh ? "bg-danger text-white" : "",
            isPersisted ? "bg-secondary text-white" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <span
              key={i}
              className={cls}
              title={
                "Pixel " +
                p +
                (isFresh ? " (fresh)" : isPersisted ? " (persisted)" : "")
              }
              style={{ cursor: onSelectPixel ? "pointer" : "default" }}
              onClick={() => onSelectPixel && onSelectPixel(screenIndex, p)}
            >
              {hit && cells ? letters[cubeIdx] : p}
            </span>
          );
        })}
      </div>
    </article>
  );
}

function readUrlState() {
  const params = new URLSearchParams(location.search);
  return {
    id: params.get("show") || "night",
    at: params.get("at") || "",
    tab: params.get("tab") || "stage",
  };
}

function Studio() {
  const dispatch = useDispatch();
  const { show: s, events, score } = useSelector((x) => x);
  const initialUrl = readUrlState();
  const [role, R] = useState("director");
  const [pass, P] = useState("");
  const [id, I] = useState(initialUrl.id);
  const [token, T] = useState("");
  const [error, E] = useState("");
  const [at, A] = useState(initialUrl.at);
  const [tab, setTab] = useState(initialUrl.tab);
  const [target, D] = useState("");
  const [previewStall, PS] = useState(-1);
  const [preview, V] = useState(null);
  const [plan, F] = useState(null);
  const [cert, C] = useState(null);
  const [caretaker, setCaretaker] = useState(null);
  const [busy, B] = useState(false);
  const [selectedPixel, SP] = useState(null);
  const [selectedCube, SC] = useState(null);
  const [hideCube, setHideCube] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [statusLabel, SL] = useState("Ready");

  const path = "api/show/" + id;
  const query = at === "" ? "" : "?at=" + at;

  useEffect(() => {
    const params = new URLSearchParams();
    params.set("show", id);
    if (at !== "") params.set("at", at);
    if (tab !== "stage") params.set("tab", tab);
    history.replaceState(null, "", "?" + params.toString());
  }, [id, at, tab]);

  async function api(url, body) {
    const res = await fetch("/" + url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    if (res.status === 401 && token) {
      SL("Session expired");
      T("");
      throw Error("Session expired — please sign in again");
    }
    const data = await res.json();
    if (!res.ok) throw Error(data.message || res.status);
    SL("Connected");
    return data;
  }

  async function run(fn) {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
      if (e.message.includes("Failed to fetch")) SL("Offline");
    } finally {
      B(false);
    }
  }

  async function refresh() {
    const [show, events, score] = await Promise.all([
      api(path + query),
      api(path + "/events"),
      api("api/score"),
    ]);
    dispatch(desk.actions.load({ show, events, score }));
  }

  useEffect(() => {
    if (!token) return;
    run(refresh);
    const t = setInterval(() => refresh().catch((e) => E(e.message)), 5000);
    return () => clearInterval(t);
  }, [token, at]);

  useEffect(() => {
    if (tab === "caretaker" && token && !caretaker) {
      run(async () => setCaretaker(await api("api/caretaker")));
    }
  }, [tab, token]);

  // Replay animation across recorded versions
  useEffect(() => {
    if (!playing || !events.length) return;
    const maxV = events.length;
    const cur = at === "" ? 0 : Number(at);
    if (cur >= maxV) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => A(String(cur + 1)), 900);
    return () => clearTimeout(timer);
  }, [playing, at, events.length]);

  const move = () => target.trim().split(/[ ,]+/).map(Number);
  const commit = (action, extra = {}) =>
    run(async () => {
      await api(path, {
        action,
        key: crypto.randomUUID(),
        version: s.version,
        ...extra,
      });
      V(null);
      F(null);
      await refresh();
    });

  const rayCubes =
    s && selectedPixel
      ? s.cells
          .map((c, idx) => {
            const [x, y, z] = coord(c);
            const proj = [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z];
            return proj[selectedPixel.screen] === selectedPixel.pixel
              ? idx
              : -1;
          })
          .filter((idx) => idx >= 0)
      : selectedCube !== null
        ? [selectedCube]
        : [];

  const displayMasks =
    s && hideCube && selectedCube !== null
      ? projectMasks(s.cells.filter((_, i) => i !== selectedCube))
      : s?.masks || [];

  if (!token)
    return (
      <main className="login">
        <div className="brand">PARALLAX / 04</div>
        <h1>Shadow studio</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              T((await api("login", { name: role, password: pass })).token);
              P("");
            });
          }}
        >
          <label>
            Desk
            <select value={role} onChange={(e) => R(e.target.value)}>
              {["director", "operator", "critic"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Access phrase
            <input
              type="password"
              value={pass}
              onChange={(e) => P(e.target.value)}
              required
            />
          </label>
          <label>
            Show
            <input
              required
              pattern="[a-z0-9-]{1,40}"
              value={id}
              onChange={(e) => I(e.target.value)}
            />
          </label>
          <button>Enter studio</button>
        </form>
        <p role="alert">{error}</p>
      </main>
    );

  if (!s) return <main>{error || "Opening stage…"}</main>;

  return (
    <main>
      <header>
        <b className="brand">PARALLAX / {id}</b>
        <span>
          <small className="me-2">{statusLabel}</small>
          {role}{" "}
          <button
            onClick={() => {
              T("");
              SL("Signed out");
            }}
          >
            Exit
          </button>
        </span>
      </header>
      <h1>{score.title}</h1>
      <div className="rail">
        <strong>
          {s.phase} · v{s.version}
        </strong>
        <span>
          Beat {s.tick} / {score.haze.length}
        </span>
        <span>Energy {s.energy}</span>
        <span>Loss {s.loss}</span>
        <span>Stall {s.fault ? "used" : "available"}</span>
        <span>Model {score.model?.version}</span>
      </div>

      <nav className="mb-3 d-flex gap-2">
        {[
          ["stage", "Stage"],
          ["policy", "Policy"],
          ["caretaker", "Caretaker"],
          ["journal", "Journal & Report"],
        ].map(([k, label]) => (
          <button
            key={k}
            className={
              "btn btn-sm " +
              (tab === k ? "btn-dark" : "btn-outline-secondary")
            }
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </nav>

      <p role="alert">{error}</p>

      {tab === "stage" && (
        <>
          <div className="views">
            {displayMasks.map((m, i) => (
              <Grid
                key={i}
                screenIndex={i}
                name={["East", "West", "Roof", "Fourth wall"][i]}
                pixels={m}
                width={i === 3 ? 5 : 3}
                height={i === 2 ? 3 : 2}
                ghost={i === 3 ? score.seal : s.next?.masks[i]}
                selectedPixel={selectedPixel}
                onSelectPixel={(scr, px) => {
                  SC(null);
                  setHideCube(false);
                  SP({ screen: scr, pixel: px });
                }}
                freshMarks={hideCube ? [] : s.freshMarks || []}
                persistedMarks={hideCube ? [] : s.persistedMarks || []}
              />
            ))}
          </div>
          <p>
            Outlines mark {s.next ? "cue " + s.next.tick + " and " : ""}the seal
            on the fourth wall. Salt wall:{" "}
            <b className="text-danger">red = fresh</b>,{" "}
            <b className="text-secondary">grey = persisted</b>, dark = both.
            {selectedPixel && (
              <>
                {" "}
                Selected ray hits:{" "}
                <b>
                  {rayCubes.length
                    ? rayCubes.map((i) => letters[i]).join(", ")
                    : "none"}
                </b>{" "}
                <button
                  className="btn btn-sm btn-link p-0"
                  onClick={() => SP(null)}
                >
                  Clear
                </button>
              </>
            )}
            {selectedCube !== null && (
              <>
                {" "}
                <label className="ms-2">
                  <input
                    type="checkbox"
                    checked={hideCube}
                    onChange={(e) => setHideCube(e.target.checked)}
                  />{" "}
                  Preview screens without {letters[selectedCube]}
                </label>
              </>
            )}
          </p>

          <div className="views">
            {[0, 1].map((z) => (
              <Grid
                key={z}
                name={"Level " + z}
                pixels={s.cells}
                cells={s.cells}
                height={3}
                offset={9 * z}
                ghost={score.blocked}
                highlightCubes={rayCubes}
                onSelectPixel={(_scr, px) => {
                  const ci = s.cells.indexOf(px);
                  if (ci >= 0) {
                    SP(null);
                    setHideCube(false);
                    SC(selectedCube === ci ? null : ci);
                  }
                }}
              />
            ))}
            <article>
              <h3>Stage coordinates</h3>
              {s.cells.map((p, i) => (
                <p
                  key={i}
                  style={{
                    cursor: "pointer",
                    fontWeight: selectedCube === i ? "bold" : "normal",
                  }}
                  onClick={() => {
                    SP(null);
                    SC(selectedCube === i ? null : i);
                  }}
                >
                  {letters[i]} · cell {p} ({p % 3}, {Math.floor(p / 3) % 3},{" "}
                  {Math.floor(p / 9)})
                </p>
              ))}
              <small>Click a cube to inspect or hide it in preview.</small>
            </article>
          </div>

          <section>
            <h2>Control desk</h2>
            <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
              <label>
                Version{" "}
                <select
                  value={at}
                  onChange={(e) => {
                    setPlaying(false);
                    A(e.target.value);
                    F(null);
                    V(null);
                  }}
                >
                  <option value="">Live</option>
                  {[0, ...events.map((e) => e.version)].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn btn-sm btn-outline-secondary"
                disabled={!events.length}
                onClick={() => {
                  setPlaying(false);
                  const cur = at === "" ? events.length : Number(at);
                  A(String(Math.max(0, cur - 1)));
                }}
              >
                Prev
              </button>
              <button
                className="btn btn-sm btn-outline-secondary"
                disabled={!events.length}
                onClick={() => {
                  if (!playing && (at === "" || Number(at) >= events.length))
                    A("0");
                  setPlaying(!playing);
                }}
              >
                {playing ? "Pause" : "Replay"}
              </button>
              <button
                className="btn btn-sm btn-outline-secondary"
                disabled={!events.length}
                onClick={() => {
                  setPlaying(false);
                  const cur = at === "" ? events.length : Number(at);
                  A(String(Math.min(events.length, cur + 1)));
                }}
              >
                Next
              </button>
              {at !== "" && (
                <button
                  className="btn btn-sm btn-dark"
                  onClick={() => {
                    setPlaying(false);
                    A("");
                  }}
                >
                  Return to Live
                </button>
              )}
            </div>

            <fieldset disabled={busy || at !== ""}>
              {role === "director" && s.phase === "Dark" && (
                <button onClick={() => commit("open")}>Open show</button>
              )}
              {s.phase === "Live" && s.tick < score.haze.length && (
                <>
                  <label>
                    Target cells
                    <input
                      placeholder={s.cells.join(", ")}
                      value={target}
                      onChange={(e) => D(e.target.value)}
                    />
                  </label>
                  <label>
                    Preview outcome
                    <select
                      value={previewStall}
                      onChange={(e) => PS(Number(e.target.value))}
                    >
                      <option value={-1}>Full execution</option>
                      {s.cells.map((_, i) => (
                        <option key={i} value={i}>
                          Stall {letters[i]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    onClick={() =>
                      run(async () =>
                        V(
                          await api(path + "/check", {
                            target: move(),
                            stall: previewStall,
                          }),
                        ),
                      )
                    }
                  >
                    Preview
                  </button>
                  {role === "director" && (
                    <button onClick={() => commit("queue", { target: move() })}>
                      Queue frame
                    </button>
                  )}
                </>
              )}
              {s.phase === "Pending" && (
                <>
                  <p>Queued · {s.pending.join(", ")}</p>
                  {role === "operator" &&
                    [
                      -1,
                      ...s.pending
                        .map((p, i) => i)
                        .filter((i) => s.pending[i] !== s.cells[i] && !s.fault),
                    ].map((i) => (
                      <button
                        key={i}
                        onClick={() => commit("record", { stall: i })}
                      >
                        {i < 0 ? "All moved" : "Stall " + letters[i]}
                      </button>
                    ))}
                </>
              )}
              {role === "director" &&
                s.phase === "Live" &&
                s.tick === score.haze.length && (
                  <button onClick={() => commit("submit")}>Submit</button>
                )}
              {role === "critic" && s.phase === "Review" && (
                <button onClick={() => commit("publish")}>Publish</button>
              )}
            </fieldset>

            {preview && (
              <div className="mt-2 p-2 border">
                <strong>
                  {preview.ok ? "Legal" : "Rejected: " + preview.reason}
                </strong>
                <div>
                  Proposed: {preview.proposed?.join(", ")} · Realised:{" "}
                  {preview.realised?.join(", ") || "—"}
                </div>
                <div>
                  Energy +{preview.energyCost} · Loss +{preview.lossCost} ·
                  Focus {preview.focus} · Contrast {preview.contrast} · p=
                  {preview.probability?.toFixed(4)}
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {tab === "policy" && (
        <section>
          <h2>Exact Minimax Policy & Certificate</h2>
          <div className="d-flex gap-2 mb-3">
            <button
              disabled={busy}
              onClick={() => run(async () => F(await api(path + "/plan")))}
            >
              Calculate exact route
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => C(await api(path + "/certificate")))
              }
            >
              Export certificate
            </button>
          </div>
          {plan && (
            <div className="p-3 border mb-3">
              <p>
                <strong>{plan.states}</strong> states explored ·{" "}
                <strong>{plan.geometricCount}</strong> geometric /{" "}
                <strong>{plan.admissibleCount}</strong> admissible targets ·{" "}
                {plan.elapsedMs?.toFixed(1)} ms · Model {plan.modelVersion}
              </p>
              {plan.plan ? (
                <>
                  <p>
                    Guaranteed value:{" "}
                    <strong>
                      ({plan.plan.value.energy}, {plan.plan.value.loss})
                    </strong>{" "}
                    · Worst outcome:{" "}
                    {plan.plan.worstOutcome < 0
                      ? "full execution"
                      : "stall " + letters[plan.plan.worstOutcome]}{" "}
                    · Greedy Manhattan target:{" "}
                    <code>
                      {plan.greedyTarget
                        ? plan.greedyTarget.join(", ")
                        : "none"}
                    </code>
                  </p>
                  <p>Optimal worst-branch path:</p>
                  <div className="d-flex flex-wrap gap-2">
                    {plan.plan.path.map((a, i) => (
                      <button
                        key={i}
                        className="btn btn-sm btn-outline-dark"
                        onClick={() => {
                          D(a.join(","));
                          setTab("stage");
                        }}
                      >
                        Beat {s.tick + i + 1}: [{a.join(", ")}]
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p>No guaranteed route exists from this state.</p>
              )}
            </div>
          )}
          {cert && (
            <div className="p-3 border">
              <strong>
                Certificate ready ({cert.feasible ? "feasible" : "infeasible"})
              </strong>{" "}
              <a
                download={id + "-certificate.json"}
                href={
                  "data:application/json;charset=utf-8," +
                  encodeURIComponent(JSON.stringify(cert, null, 2))
                }
              >
                Download JSON
              </a>
            </div>
          )}
        </section>
      )}

      {tab === "caretaker" && (
        <section>
          <h2>The Caretaker's Experiment (Isolated Studio)</h2>
          <p>
            Home cells <code>[0, 2, 16]</code>, no blocked cells, seal pixels{" "}
            <code>[0, 1, 2]</code>. Comparing proposed move A → 3 with and
            without a stall of A.
          </p>
          {caretaker && (
            <div className="row g-3">
              <div className="col-md-6">
                <div className="p-3 border border-danger">
                  <h3>Move A → 3 (Full Execution)</h3>
                  <p>
                    Status:{" "}
                    <strong>
                      {caretaker.moveAto3.ok ? "Legal" : "BREACH"}
                    </strong>{" "}
                    — {caretaker.moveAto3.reason}
                  </p>
                  <p>
                    Visible wall:{" "}
                    <code>
                      [{caretaker.moveAto3.wall.visibleWall.join(", ")}]
                    </code>{" "}
                    (fresh:{" "}
                    <code>
                      [{caretaker.moveAto3.wall.freshMarks.join(", ")}]
                    </code>
                    , persisted:{" "}
                    <code>
                      [{caretaker.moveAto3.wall.persistedMarks.join(", ")}]
                    </code>
                    )
                  </p>
                  <p>
                    Energy: {caretaker.moveAto3.energyCost} · Focus:{" "}
                    {caretaker.moveAto3.focus}
                  </p>
                </div>
              </div>
              <div className="col-md-6">
                <div className="p-3 border border-success">
                  <h3>Move A → 3 (Stall A)</h3>
                  <p>
                    Status:{" "}
                    <strong>
                      {caretaker.stallA.ok ? "SAFE (no breach)" : "BREACH"}
                    </strong>
                  </p>
                  <p>
                    Visible wall:{" "}
                    <code>
                      [{caretaker.stallA.wall.visibleWall.join(", ")}]
                    </code>{" "}
                    (fresh:{" "}
                    <code>[{caretaker.stallA.wall.freshMarks.join(", ")}]</code>
                    )
                  </p>
                  <p>
                    Energy charged: {caretaker.stallA.energyCost} (full
                    requested energy) · Focus: {caretaker.stallA.focus}
                  </p>
                </div>
              </div>
              <div className="col-12">
                <p className="text-muted">
                  <em>Why the operator's receipt matters:</em> A photograph
                  alone shows the union of two consecutive beats on the salt
                  wall. Only the operator's receipt tells whether the intended
                  move completed or stalled — proving whether the royal seal
                  actually appeared.
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "journal" && (
        <section>
          <h2>Performance Record & Printable Report</h2>
          <div className="d-flex gap-2 mb-3">
            <a
              className="btn btn-sm btn-outline-dark"
              download={id + ".json"}
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(JSON.stringify(events, null, 2))
              }
            >
              Export journal JSON
            </a>
            <button
              className="btn btn-sm btn-dark"
              onClick={() => window.print()}
            >
              Print / Save Critic's Report PDF
            </button>
          </div>
          {events.map((e) => (
            <div className="entry" key={e.version}>
              <button
                onClick={() => {
                  A(String(e.version));
                  setTab("stage");
                }}
              >
                v{e.version}
              </button>{" "}
              {e.actor} / {e.command.action} · [{e.snapshot.cells.join(", ")}]
              (E={e.snapshot.energy}, L={e.snapshot.loss}, fault=
              {String(e.snapshot.fault)}) · {e.at}
            </div>
          ))}
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <Studio />
  </Provider>,
);
