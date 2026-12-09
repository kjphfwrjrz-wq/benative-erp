import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { getDb, getPool, pingDb } from "../db";
import { appRouter } from "../routers";
import { initAuth, registerAuthRoutes } from "./auth";
import { backupOnBoot } from "./backup";
import { registerDataRoutes } from "./dataRoutes";
import { registerPreviewRoutes } from "./previewRoutes";
import { createContext } from "./context";
import { ENV } from "./env";
import { runMigrations } from "./migrate";
import { serveStatic, setupVite } from "./vite";
import { ensureWebhookSubscriptions, shopifyConfigured, shopifyIdentity, syncShopify } from "./shopify";
import { registerShopifyWebhook } from "./shopifyWebhook";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Render terminates TLS in front of the app; trust its forwarded headers so
  // the login rate limit keys on the real client address.
  app.set("trust proxy", 1);
  // Data routes first: the attachment upload parses its own larger body, and a
  // route registered after the global parser would never see more than 2 MB.
  registerDataRoutes(app);
  // The webhook reads its own raw body, so it goes on before the JSON parser.
  registerShopifyWebhook(app);
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ limit: "2mb", extended: true }));

  // Keep-alive target: proves the app AND the database are awake.
  app.get("/health", async (_req, res) => {
    try {
      const ok = await pingDb();
      if (!ok) {
        res.status(503).json({ status: "error", db: "unconfigured" });
        return;
      }
      res.json({ status: "ok", db: "ok", uptime: Math.round(process.uptime()) });
    } catch (error) {
      res.status(503).json({ status: "error", db: "down", message: (error as Error).message });
    }
  });

  registerAuthRoutes(app);
  // Dev-only preview harness; registers nothing unless PREVIEW_HARNESS=1.
  registerPreviewRoutes(app);

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const pool = getPool();
  if (!pool) {
    console.warn("[db] DATABASE_URL is not set: data endpoints will fail and /health will answer 503.");
  } else if (ENV.runMigrations) {
    try {
      await runMigrations(pool);
    } catch (error) {
      console.error("[migrate] failed:", error);
      process.exit(1);
    }
  }

  try {
    await initAuth();
  } catch (error) {
    console.error("[auth] could not load the team password:", (error as Error).message);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", (error) => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on port ${port}`);
    // Free instances sleep, so "nightly" means "the first boot of the day".
    // A short delay keeps the first health check fast.
    const runBackupTask = () => {
      const activePool = getPool();
      if (!activePool) return;
      backupOnBoot(activePool, ENV.appName).catch((error) =>
        console.error("[backup] boot task failed:", (error as Error).message),
      );
    };
    // The keep-alive cron keeps the free instance awake for most of the day, so a
    // boot-only check could go days without running. Check hourly as well.
    setTimeout(runBackupTask, 8000);
    setInterval(runBackupTask, 60 * 60 * 1000).unref();

    // Shopify webhooks are the live path; this pull is the safety net for a
    // missed delivery or a change made while the instance was asleep.
    const runSyncTask = async () => {
      const activeDb = getDb();
      if (!activeDb || !shopifyConfigured()) return;
      try {
        const summary = await syncShopify(activeDb);
        console.log("[shopify] scheduled sync:", summary.note);
      } catch (error) {
        console.error("[shopify] scheduled sync failed:", (error as Error).message);
        const { recordSync } = await import("./shopify");
        await recordSync(activeDb, "shopify", "failed", (error as Error).message).catch(() => undefined);
      }
    };
    const publicUrl = (process.env.RENDER_EXTERNAL_URL ?? "").trim();
    const registerWebhooks = async () => {
      const activeDb = getDb();
      if (!activeDb || !shopifyConfigured() || !publicUrl) return;
      try {
        const result = await ensureWebhookSubscriptions(activeDb, publicUrl);
        console.log(
          `[shopify] webhooks: ${result.created.length} added, ${result.existing} already live` +
            (result.errors.length ? `, refused: ${result.errors.join(" | ")}` : ""),
        );
      } catch (error) {
        console.error("[shopify] webhook registration failed:", (error as Error).message);
      }
    };
    const checkIdentity = async () => {
      const activeDb = getDb();
      if (!activeDb || !shopifyConfigured()) return;
      try {
        const identity = await shopifyIdentity(activeDb);
        console.log(
          `[shopify] token works on ${identity.shop} (${identity.name}, ${identity.currency}); granted scopes: ${identity.scopes.join(", ") || "none reported"}`,
        );
      } catch (error) {
        console.error("[shopify] token check failed:", (error as Error).message);
      }
    };
    setTimeout(checkIdentity, 15_000);
    setTimeout(runSyncTask, 25_000);
    setInterval(runSyncTask, 30 * 60 * 1000).unref();
    setTimeout(registerWebhooks, 35_000);
  });
}

startServer().catch((error) => {
  console.error(error);
  process.exit(1);
});
