import { type Express } from "express";
import fs from "fs";
import path from "path";

/**
 * Preview harness.
 *
 * A dev-only way to look at every screen at a chosen width without a session
 * and without touching real data. It is off unless PREVIEW_HARNESS=1, and when
 * it is off no route is registered at all, so the paths below do not exist.
 *
 * It works by serving the normal app with one extra script in front of the
 * bundle. That script answers the app's API calls from a committed fixture file
 * at the network boundary, so no component is rewritten and the real API is
 * never reached. Fixtures live in preview/fixtures.json and are built from the
 * tables of a database dump, never from a live query.
 */
const SHIM = `(function () {
  var cached = null;
  function fixtures() {
    if (!cached) {
      cached = fetch("/preview-fixtures.json").then(function (response) {
        return response.json();
      });
    }
    return cached;
  }
  var original = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.indexOf("/api/trpc") === -1) return original(input, init);
    var pathPart = url.split("/api/trpc/")[1] || "";
    var procedures = pathPart.split("?")[0].split(",");
    return fixtures().then(function (data) {
      var body = procedures.map(function (name) {
        var value = data[name];
        return { result: { data: { json: value === undefined ? null : value } } };
      });
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
  };
  // ?lang=en|ar picks the language before the app boots, and ?screen=<n>
  // clicks the nth item in the main navigation so each screen can be captured
  // without a session. Both are read here, in the harness only.
  // The app routes on the path and would answer /preview with its own 404, so
  // the address is rewritten to the root before the bundle boots. The query
  // string (language, screen) is kept.
  if (window.location.pathname.indexOf("/preview") === 0) {
    window.history.replaceState(null, "", "/" + window.location.search);
  }
  var params = new URLSearchParams(window.location.search);
  var lang = params.get("lang");
  if (lang === "en" || lang === "ar") {
    try {
      window.localStorage.setItem("erp-language", lang);
    } catch (error) {
      // A blocked storage still leaves the app usable in its default language.
    }
  }
  var screen = params.get("screen");
  if (screen !== null && screen !== "") {
    var index = parseInt(screen, 10);
    var tries = 0;
    var timer = setInterval(function () {
      var items = document.querySelectorAll(".main-nav .nav-item");
      if (items.length > index) {
        items[index].click();
        clearInterval(timer);
        return;
      }
      if (++tries > 60) clearInterval(timer);
    }, 200);
  }
  window.__PREVIEW_HARNESS__ = true;
})();`;

/** First existing candidate wins, so the harness works from a bundle or a checkout. */
function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function distIndex(): string | null {
  return firstExisting([
    path.resolve(process.cwd(), "dist", "public", "index.html"),
    path.resolve(import.meta.dirname, "public", "index.html"),
    path.resolve(import.meta.dirname, "../..", "dist", "public", "index.html"),
  ]);
}

function fixturesFile(): string | null {
  return firstExisting([
    path.resolve(process.cwd(), "preview", "fixtures.json"),
    path.resolve(import.meta.dirname, "../preview", "fixtures.json"),
    path.resolve(import.meta.dirname, "../../preview", "fixtures.json"),
  ]);
}

export function previewHarnessEnabled(): boolean {
  return process.env.PREVIEW_HARNESS === "1";
}

export function registerPreviewRoutes(app: Express): void {
  // Off by default: when the flag is not set these paths are never registered,
  // so a request to them falls through to the app's normal 404 behaviour.
  if (!previewHarnessEnabled()) return;

  app.get("/preview-shim.js", (_req, res) => {
    res.type("application/javascript").send(SHIM);
  });

  app.get("/preview-fixtures.json", (_req, res) => {
    const file = fixturesFile();
    if (!file) {
      res.status(503).json({ error: "preview fixtures are missing" });
      return;
    }
    res.type("application/json").send(fs.readFileSync(file, "utf8"));
  });

  app.get(["/preview", "/preview/*"], (_req, res) => {
    const index = distIndex();
    if (!index) {
      res.status(503).send("the client build is missing");
      return;
    }
    const html = fs
      .readFileSync(index, "utf8")
      .replace('<script type="module"', '<script src="/preview-shim.js"></script><script type="module"');
    res.type("html").send(html);
  });
}

