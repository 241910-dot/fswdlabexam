// 3 End-to-End Browser Journeys against the live Parallax deployment using headless Chrome + CDP
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const assert = require("node:assert/strict");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8088";
const DIRECTOR_PASSWORD = process.env.DIRECTOR_PASSWORD || "director-local";
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9222;
const SHOW_ID = "e2e-" + Date.now();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForJson(url, retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  throw Error("Timeout waiting for " + url);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(Error(msg.error.message));
        else res(msg.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const out = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails) throw Error(out.exceptionDetails.text);
    return out.result.value;
  }
  close() {
    this.ws.close();
  }
}

async function run() {
  const userData = require("node:os").tmpdir() + "\\parallax-cdp-" + Date.now();
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userData}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    const targets = await waitForJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const page = targets.find((t) => t.type === "page") || targets[0];
    cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // Journey 1: Login as director and open a fresh show
    await cdp.send("Page.navigate", { url: `${BASE}/?show=${SHOW_ID}` });
    await sleep(1200);
    const title = await cdp.eval("document.body.innerText");
    assert.ok(title.includes("Shadow studio"), "Login screen did not render");

    await cdp.eval(`(() => {
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.querySelector('input[type="password"]'), ${JSON.stringify(DIRECTOR_PASSWORD)});
      document.querySelector('form button').click();
    })()`);
    await sleep(2000);
    let body = await cdp.eval("document.body.innerText");
    assert.ok(
      body.toLowerCase().includes("parallax / " + SHOW_ID.toLowerCase()),
      "Stage header missing after login. Got: " + body.slice(0, 200),
    );
    assert.ok(body.includes("Dark · v0"), "Expected Dark v0 state. Got: " + body.slice(0, 200));

    // Click Open show
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Open show');
      if (btn) btn.click();
    })()`);
    await sleep(1200);
    body = await cdp.eval("document.body.innerText");
    assert.ok(body.includes("Live · v1"), "Expected Live v1 after opening show");
    console.log("PASS Journey 1: Director login & open show -> Live v1");

    // Journey 2: Policy exact route + Caretaker isolated studio
    await cdp.eval(`Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.includes('Policy')).click()`);
    await sleep(400);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Calculate exact route')).click()`);
    await sleep(1200);
    body = await cdp.eval("document.body.innerText");
    assert.ok(body.includes("Guaranteed value:"), "Policy guaranteed value missing");
    assert.ok(body.includes("states explored"), "States explored missing");

    await cdp.eval(`Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.includes('Caretaker')).click()`);
    await sleep(1000);
    body = await cdp.eval("document.body.innerText");
    assert.ok(body.includes("BREACH"), "Caretaker breach panel missing");
    assert.ok(body.includes("SAFE"), "Caretaker safe stall panel missing");
    console.log("PASS Journey 2: Policy route & Caretaker isolated studio verified");

    // Save a screenshot of the Caretaker view for evidence
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync("exports", { recursive: true });
    fs.writeFileSync("exports/ui-caretaker.png", Buffer.from(shot.data, "base64"));

    // Journey 3: Journal tab + sign out
    await cdp.eval(`Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.includes('Journal')).click()`);
    await sleep(500);
    body = await cdp.eval("document.body.innerText");
    assert.ok(body.includes("Print / Save Critic's Report PDF"), "Print button missing");
    assert.ok(body.includes("director / open"), "Journal open entry missing");

    await cdp.eval(`Array.from(document.querySelectorAll('header button')).find(b => b.textContent.trim() === 'Exit').click()`);
    await sleep(500);
    body = await cdp.eval("document.body.innerText");
    assert.ok(body.includes("Enter studio"), "Did not return to login screen after Exit");
    console.log("PASS Journey 3: Journal & Report verified, sign-out returns to login");

    // Capture Stage screenshot after quick re-login
    await cdp.eval(`(() => {
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(document.querySelector('input[type=password]'), ${JSON.stringify(DIRECTOR_PASSWORD)});
      document.querySelector('form button').click();
    })()`);
    await sleep(1200);
    const shot2 = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("exports/ui-stage.png", Buffer.from(shot2.data, "base64"));

    console.log("ALL 3 E2E BROWSER JOURNEYS PASSED");
  } finally {
    if (cdp) cdp.close();
    proc.kill();
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}

run().catch((e) => {
  console.error("E2E FAILED:", e);
  process.exit(1);
});
