// Presses every distinct control on the given screens at both widths and both languages,
// and appends one structured row per press to /tmp/walk.jsonl.
const http = require("http");
const fs = require("fs");
const { spawn } = require("child_process");

const PORT = Number(process.env.CDP_PORT || 9334);
const BASE = process.env.BASE || "http://localhost:8133";
const NAMES = ["overview", "messages", "orders", "inventory", "procurement", "customers", "returns", "batches", "courier", "expenses", "accounting", "report", "backups"];
const screens = (process.env.SCREENS || "0").split(",").map(Number);
const widths = (process.env.WIDTHS || "390,1280").split(",").map(Number);
const langs = (process.env.LANGS || "ar,en").split(",");
const OUT = process.env.OUT || "/tmp/walk.jsonl";

const get = (path) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: PORT, path }, (res) => {
    let body = "";
    res.on("data", (c) => (body += c));
    res.on("end", () => resolve(JSON.parse(body)));
  }).on("error", reject);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const tabs = await get("/json");
      const page = tabs.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(250);
  }
  throw new Error("chrome did not start");
}

function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) events.push(msg);
  });
  const ready = new Promise((resolve) => ws.addEventListener("open", resolve));
  return {
    ready, events,
    send(method, params = {}) {
      const msgId = ++id;
      return new Promise((resolve, reject) => {
        pending.set(msgId, { resolve, reject });
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    },
    close() { ws.close(); },
  };
}

const evaluate = async (cdp, expression) => {
  const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __error: r.exceptionDetails.text };
  return r.result.value;
};

const LIST = `(() => {
  const nodes = Array.from(document.querySelectorAll('button, a, select, [role=button]'));
  const visible = nodes.filter((el) => el.offsetParent !== null);
  const seen = new Set();
  const out = [];
  visible.forEach((el, i) => {
    const label = (el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
    const key = el.tagName + '|' + (el.getAttribute('type') || '') + '|' + label;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ i, tag: el.tagName.toLowerCase(), label, disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true' });
  });
  return out;
})()`;

const SIGNATURE = `(() => {
  const panel = document.querySelector('.modal, .drawer, .search-panel, .sheet-card');
  return document.body.innerText.length + '|' + document.querySelectorAll('.modal, .drawer, .search-panel, .sheet-card').length + '|' + (panel ? panel.innerText.slice(0, 50).replace(/\\s+/g, ' ') : '');
})()`;

const CLICK = (index) => `(() => {
  const nodes = Array.from(document.querySelectorAll('button, a, select, [role=button]')).filter((el) => el.offsetParent !== null);
  const el = nodes[${index}];
  if (!el) return 'gone';
  el.scrollIntoView({ block: 'center' });
  el.click();
  return 'ok';
})()`;

(async () => {
  const chrome = spawn("/usr/bin/google-chrome", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`, "--window-size=390,844", "about:blank",
  ], { stdio: "ignore" });
  const cdp = client(await connect());
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");
  const rows = [];
  for (const width of widths) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: width < 500 ? 844 : 720, deviceScaleFactor: 1, mobile: width < 500 });
    for (const screen of screens) {
      for (const lang of langs) {
        const url = `${BASE}/preview?lang=${lang}&screen=${screen}`;
        await cdp.send("Page.navigate", { url });
        await sleep(900);
        const controls = await evaluate(cdp, LIST);
        if (!Array.isArray(controls)) continue;
        for (const control of controls) {
          await cdp.send("Page.navigate", { url });
          await sleep(750);
          const before = await evaluate(cdp, SIGNATURE);
          const errorsBefore = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown").length;
          const clicked = await evaluate(cdp, CLICK(control.i));
          await sleep(450);
          const after = await evaluate(cdp, SIGNATURE);
          const errorsAfter = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown").length;
          let effect = "no visible change";
          if (after !== before) {
            const [lenA, modsA, textA] = String(after).split("|");
            const [lenB, modsB, textB] = String(before).split("|");
            if (textA && textA !== textB) effect = `opened panel: ${textA}`;
            else if (modsA !== modsB) effect = `panel count ${modsB} -> ${modsA}`;
            else effect = `content changed ${lenB} -> ${lenA}`;
          }
          if (errorsAfter > errorsBefore) effect += " | PAGE ERROR";
          if (clicked !== "ok") effect = String(clicked);
          const row = { screen: NAMES[screen], lang, width, tag: control.tag, control: control.label, disabled: control.disabled, effect, worked: !/no visible change|gone|ERROR/.test(effect) };
          rows.push(row);
          fs.appendFileSync(OUT, JSON.stringify(row) + "\n");
        }
      }
    }
  }
  console.log("rows:", rows.length, "dead:", rows.filter((r) => !r.worked).length);
  for (const r of rows.filter((x) => !x.worked)) console.log(`  ${r.screen} ${r.lang} ${r.width} [${r.tag}] ${r.control} -> ${r.effect}`);
  cdp.close();
  chrome.kill();
  process.exit(0);
})().catch((e) => { console.error("FAILED", e.message); process.exit(1); });
