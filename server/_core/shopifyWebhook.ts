// Shopify pushes changes here the moment they happen, so the team sees a new
// order without waiting for the periodic pull.
//
// The payload is only a pointer. Whatever arrives, the app refetches the order,
// product or stock level from Shopify with the admin token and writes that
// answer, so a forged request can never inject data and a retried delivery can
// never duplicate a row. When SHOPIFY_WEBHOOK_SECRET is set the signature is
// checked as well; without it the endpoint still cannot be used to change
// anything Shopify does not itself say.
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import express from "express";
import { getDb } from "../db";
import { ENV } from "./env";
import { recordSync, syncInventoryItemById, syncOrderById, syncProductById } from "./shopify";

const seen = new Map<string, number>();
const MAX_PER_MINUTE = 240;
let windowStart = Date.now();
let windowCount = 0;

function withinBudget(): boolean {
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount <= MAX_PER_MINUTE;
}

function signatureOk(raw: Buffer, header: string | undefined): boolean | null {
  const secret = ENV.shopifyWebhookSecret;
  if (!secret) return null;
  if (!header) return false;
  const digest = crypto.createHmac("sha256", secret).update(raw).digest("base64");
  const left = Buffer.from(digest);
  const right = Buffer.from(header);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** Which Shopify object a topic is about, as a global id. */
function objectIdFor(topic: string, payload: Record<string, any>): string | null {
  if (topic.startsWith("inventory_levels/")) {
    const id = payload.inventory_item_id;
    return id ? `gid://shopify/InventoryItem/${id}` : null;
  }
  const gid = payload.admin_graphql_api_id;
  if (typeof gid === "string" && gid.startsWith("gid://")) return gid;
  if (topic.startsWith("orders/") && payload.id) return `gid://shopify/Order/${payload.id}`;
  if (topic.startsWith("products/") && payload.id) return `gid://shopify/Product/${payload.id}`;
  // A refund or a return changes the order it belongs to, so the mirror is
  // refreshed from the order rather than from the event payload.
  if (topic.startsWith("refunds/") && payload.order_id) return `gid://shopify/Order/${payload.order_id}`;
  if (topic.startsWith("returns/") && payload.order_id) return `gid://shopify/Order/${payload.order_id}`;
  if (topic.startsWith("customers/") && payload.id) return `gid://shopify/Customer/${payload.id}`;
  return null;
}

async function apply(topic: string, objectId: string): Promise<string> {
  const db = getDb();
  if (!db) throw new Error("The database is not configured");
  if (topic.startsWith("refunds/") || topic.startsWith("returns/")) {
    const code = await syncOrderById(db, objectId);
    return code ? `order ${code} after ${topic}` : `order after ${topic} missing in Shopify`;
  }
  if (topic.startsWith("customers/")) {
    // There is no customer table of our own: a customer reaches the app through
    // their orders. Record that the change was seen so the freshness line on the
    // Store panel stays honest, and let the 30-minute catch-up do the rest.
    return `customer change seen (${topic})`;
  }
  if (topic.startsWith("orders/")) {
    const code = await syncOrderById(db, objectId);
    return code ? `order ${code}` : "order missing in Shopify";
  }
  if (topic.startsWith("products/")) {
    const variants = await syncProductById(db, objectId);
    return `product ${objectId.split("/").pop()} (${variants} variants)`;
  }
  if (topic.startsWith("inventory_levels/")) {
    const rows = await syncInventoryItemById(db, objectId);
    return `stock on ${objectId.split("/").pop()} (${rows} rows)`;
  }
  return "ignored";
}

export function registerShopifyWebhook(app: Express): void {
  // Raw body first: the HMAC is over the exact bytes Shopify signed.
  app.post(
    "/api/shopify/webhook",
    express.raw({ type: "*/*", limit: "2mb" }),
    async (req: Request, res: Response) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === "string" ? req.body : "");
      const topic = String(req.header("x-shopify-topic") ?? "");
      const webhookId = String(req.header("x-shopify-webhook-id") ?? "");
      const verdict = signatureOk(raw, req.header("x-shopify-hmac-sha256"));

      if (verdict === false) {
        console.warn(`[shopify] rejected ${topic}: bad signature`);
        res.status(401).json({ ok: false, error: "bad signature" });
        return;
      }
      if (!withinBudget()) {
        res.status(429).json({ ok: false, error: "too many webhooks" });
        return;
      }
      if (!topic) {
        res.status(400).json({ ok: false, error: "missing topic" });
        return;
      }

      let payload: Record<string, any> = {};
      try {
        payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
      } catch {
        payload = {};
      }

      // Shopify expects an answer in a few seconds; the work happens after it.
      res.status(200).json({ ok: true, topic });

      const now = Date.now();
      for (const [key, at] of seen) if (now - at > 10 * 60_000) seen.delete(key);
      const dedupeKey = webhookId || `${topic}:${objectIdFor(topic, payload) ?? ""}:${now}`;
      if (webhookId && seen.has(webhookId)) return;
      seen.set(dedupeKey, now);

      const objectId = objectIdFor(topic, payload);
      if (!objectId) {
        console.log(`[shopify] ${topic}: nothing to refetch`);
        return;
      }
      try {
        const note = await apply(topic, objectId);
        await recordSync(getDb()!, "shopify.webhook", "ok", `${topic} → ${note}`);
        console.log(`[shopify] ${topic} → ${note}`);
      } catch (error) {
        const message = (error as Error).message;
        await recordSync(getDb()!, "shopify.webhook", "failed", `${topic}: ${message}`).catch(() => undefined);
        console.error(`[shopify] ${topic} failed:`, message);
      }
    },
  );
}
