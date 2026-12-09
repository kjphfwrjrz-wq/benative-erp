// Presses every control on every screen of the preview harness and records what each one does.
// Chrome is driven over the DevTools protocol so each click is a real click in a real page.
const http = require("http");
const { spawn } = require("child_process");

const PORT = 9333;
const BASE = process.env.BASE || "http://localhost:8133";
const SCREENS = ["overview", "messages", "orders", "inventory", "procurement", "customers", "returns", "batches", "courier", "expenses", "accounting", "report", "backups"];

const get = (path) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: PORT, path }, (res) => {
    let body = "";
    res.on("data", (chunk) => (body += chunk));
    res.on("end", () => resolve(JSON.parse(body)));
  }).on("error", reject);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const tabs = await get("/json");
      const page = tabs.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  throw new Error("chrome did not come up");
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
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const ready = new Promise((resolve) => ws.addEventListener("open", resolve));
  return {
    ready,
    events,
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
  const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + " " + JSON.stringify(result.exceptionDetails.exception && result.exceptionDetails.exception.description));
  return result.result.value;
};

// Every control on the page, in document order, with a stable index.
const LIST = `(() => {
  const nodes = Array.from(document.querySelectorAll('button, a, input, select, textarea, [role=button]'));
  return nodes
    .filter((el) => el.offsetParent !== null || el.tagName === 'INPUT')
    .map((el, i) => ({
      i,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      label: (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || '').trim().replace(/\\s+/g, ' ').slice(0, 48),
      disabled: el.disabled === true,
    }));
})()`;

const SIGNATURE = `(() => document.body.innerText.length + '|' + document.querySelectorAll('.modal, .drawer, .search-panel, .order-card').length + '|' + (document.querySelector('.modal, .drawer') ? document.querySelector('.modal, .drawer').innerText.slice(0, 40) : ''))()`;

const CLICK = (index) => `(() => {
  const nodes = Array.from(document.querySelectorAll('button, a, input, select, textarea, [role=button]'));
  const visible = nodes.filter((el) => el.offsetParent !== null || el.tagName === 'INPUT');
  const el = visible[${index}];
  if (!el) return 'gone';
  el.scrollIntoView({ block: 'center' });
  el.click();
  return 'clicked';
})()`;

(async () => {
  const chrome = spawn("/usr/bin/google-chrome", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`, "--window-size=390,844", "about:blank",
  ], { stdio: "ignore" });

  const wsUrl = await connect();
  const cdp = client(wsUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");

  const report = [];
  for (let screen = 0; screen < SCREENS.length; screen++) {
    for (const lang of ["ar", "en"]) {
      await cdp.send("Page.navigate", { url: `${BASE}/preview?lang=${lang}&screen=${screen}` });
      await sleep(1400);
      const controls = await evaluate(cdp, LIST);
      for (const control of controls) {
        if (control.tag === "input" && ["text", "search", "number", "password"].includes(control.type || "text")) continue;
        // reset the screen before every press so each control starts from the same state
        await cdp.send("Page.navigate", { url: `${BASE}/preview?lang=${lang}&screen=${screen}` });
        await sleep(1100);
        const before = await evaluate(cdp, SIGNATURE);
        const errorsBefore = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Log.entryAdded" && e.params.entry.level === "error")).length;
        const clicked = await evaluate(cdp, CLICK(control.i));
        await sleep(700);
        const after = await evaluate(cdp, SIGNATURE);
        const errorsAfter = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Log.entryAdded" && e.params.entry.level === "error")).length;
        let effect = "no visible change";
        if (after !== before) {
          const [lenA, modsA, textA] = after.split("|");
          const [lenB, modsB, textB] = before.split("|");
          if (textA && textA !== textB) effect = `opened: ${textA}`;
          else if (modsA !== modsB) effect = `panels ${modsB} -> ${modsA}`;
          else effect = `content changed (${lenB} -> ${lenA} chars)`;
        }
        if (errorsAfter > errorsBefore) effect += " + PAGE ERROR";
        if (clicked !== "clicked") effect = clicked;
        report.push({ screen: SCREENS[screen], lang, tag: control.tag, type: control.type, label: control.label, disabled: control.disabled, effect });
      }
    }
  }
  require("fs").writeFileSync("/tmp/walk.json", JSON.stringify(report, null, 1));
  console.log("controls pressed:", report.length);
  const dead = report.filter((r) => r.effect === "no visible change");
  console.log("no visible change:", dead.length);
  cdp.close();
  chrome.kill();
  process.exit(0);
})().catch((error) => { console.error("FAILED", error.message); process.exit(1); });
