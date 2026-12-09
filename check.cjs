const http = require("http");
const { spawn } = require("child_process");
const PORT = 9336;
const BASE = "http://localhost:8133";
const get = (p) => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: PORT, path: p }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => res(JSON.parse(b))); }).on("error", rej));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const chrome = spawn("/usr/bin/google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`, "--window-size=390,844", "about:blank"], { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 60; i++) { try { const t = (await get("/json")).find((x) => x.type === "page"); if (t) { ws = t.webSocketDebuggerUrl; break; } } catch (e) {} await sleep(250); }
  const sock = new WebSocket(ws); let id = 0; const pend = new Map();
  sock.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
  await new Promise((r) => sock.addEventListener("open", r));
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); sock.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  await send("Runtime.enable");
  await send("Page.enable");
  const targets = [
    { label: "View all / اعرض الكل", match: "View all|اعرض الكل" },
    { label: "View connection details / تفاصيل الاتصال", match: "View connection details|تفاصيل الاتصال" },
    { label: "Sync store / زامن المتجر", match: "Sync store|زامن المتجر" },
  ];
  for (const lang of ["en", "ar"]) {
    for (const t of targets) {
      await send("Page.navigate", { url: `${BASE}/preview?lang=${lang}&screen=0` });
      await sleep(1200);
      const out = await ev(`(() => {
        const re = new RegExp(${JSON.stringify(t.match)});
        const el = Array.from(document.querySelectorAll('button, a')).find((n) => re.test((n.getAttribute('aria-label') || n.innerText || '').trim()) && n.offsetParent !== null);
        if (!el) return { found: false };
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { found: true, tag: el.tagName, cls: el.className, href: el.getAttribute('href') || null, onclick: String(el.getAttribute('onclick') || '') };
      })()`);
      await sleep(900);
      const after = await ev(`(() => ({ url: location.pathname + location.search, drawer: !!document.querySelector('.drawer'), sidebarOpen: !!document.querySelector('.sidebar-open'), modal: !!document.querySelector('.modal'), text: document.body.innerText.slice(0, 160).replace(/\\s+/g,' ') }))()`);
      console.log(lang, "|", t.label, "|", JSON.stringify(out), "=>", JSON.stringify(after));
    }
  }
  sock.close(); chrome.kill(); process.exit(0);
})();
