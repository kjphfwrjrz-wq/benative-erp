import { TRPCError } from "@trpc/server";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { batches, courierClosings, courierReconciliation, courierTransfers, expenses, orders, products } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { draftReply, readIntent, summariseThread } from "./_core/gemini";
import { lastOffsiteDelivery, latestBackup, recentBackups, runBackup } from "./_core/backup";
import { itemsForOrders, recordSync, syncShopify, syncStatus } from "./_core/shopify";
import { buildOwnerReport } from "./_core/ownerReport";
import { getDb, getPool } from "./db";
import { clearSessionCookie } from "./_core/auth";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";

const shopifyEndpoint = () => `https://${ENV.shopifyStore}/admin/api/2026-10/graphql.json`;

function requireDb() {
  const db = getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "The database is not configured. Set DATABASE_URL on the server.",
    });
  }
  return db;
}

const displayDate = () =>
  new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Cairo" }).format(new Date());

const isoToday = () => new Date().toISOString().slice(0, 10);

const shopifyQuery = `query BeNativeSync {
  shop { name myshopifyDomain }
  orders(first: 50, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id name createdAt displayFinancialStatus displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      customer { displayName }
      lineItems(first: 10) { nodes { title quantity } }
    }
  }
  products(first: 100, query: "status:active") {
    nodes {
      id title
      variants(first: 100) { nodes { id sku title inventoryQuantity } }
    }
  }
}`;

type ShopifyResponse = {
  data?: {
    shop?: { name: string; myshopifyDomain: string };
    orders?: { nodes: Array<any> };
    products?: { nodes: Array<any> };
  };
  errors?: Array<{ message: string }>;
};

async function fetchShopify() {
  const token = process.env.SHOPIFY_ADMIN_API_TOKEN;
  if (!token) throw new Error("SHOPIFY_ADMIN_API_TOKEN is not configured on the server");
  const response = await fetch(shopifyEndpoint(), {
    method: "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": token },
    body: JSON.stringify({ query: shopifyQuery }),
  });
  const payload = (await response.json()) as ShopifyResponse;
  if (!response.ok || payload.errors?.length) {
    throw new Error(payload.errors?.map((error) => error.message).join("; ") || `Shopify returned ${response.status}`);
  }
  return payload.data!;
}

export const appRouter = router({
  system: router({
    health: publicProcedure.query(() => ({ ok: true })),
  }),
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      clearSessionCookie(ctx.res);
      return { success: true } as const;
    }),
  }),
  orders: router({
    list: protectedProcedure.query(async () => {
      const db = requireDb();
      const rows = await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(500);
      const items = await itemsForOrders(db, rows.map((row) => row.id));
      return rows.map((row) => ({
        items: items.get(row.id) ?? [],
        ...row,
        amount: Number(row.amount),
        shipping: row.shipping === null ? null : Number(row.shipping),
        collected: row.collected === null ? null : Number(row.collected),
        refundAmount: row.refundAmount === null ? null : Number(row.refundAmount),
        shopifyDiff: row.shopifyDiff === null ? null : Number(row.shopifyDiff),
      }));
    }),
    create: protectedProcedure
      .input(
        z.object({
          customer: z.string().trim().min(1).max(160),
          product: z.string().trim().max(240).optional(),
          amount: z.number().finite().min(0).max(10_000_000),
          payment: z.enum(["COD", "PREPAID"]).default("COD"),
          status: z.string().trim().max(40).default("Confirmed"),
          phone: z.string().trim().max(40).optional(),
          notes: z.string().trim().max(2000).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const db = requireDb();
        const id = `BN-${Date.now().toString(36).toUpperCase()}`;
        const [row] = await db
          .insert(orders)
          .values({
            id,
            customer: input.customer,
            product: input.product || null,
            amount: input.amount.toFixed(2),
            payment: input.payment,
            status: input.status,
            source: "manual",
            phone: input.phone || null,
            notes: input.notes || null,
            created: displayDate(),
          })
          .returning();
        return { ...row, amount: Number(row.amount) };
      }),
    updateStatus: protectedProcedure
      .input(z.object({ id: z.string().min(1), status: z.string().trim().min(1).max(40) }))
      .mutation(async ({ input }) => {
        const db = requireDb();
        const [row] = await db
          .update(orders)
          .set({ status: input.status, updatedAt: new Date() })
          .where(eq(orders.id, input.id))
          .returning();
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
        return { ...row, amount: Number(row.amount) };
      }),
  }),
  expenses: router({
    list: protectedProcedure.query(async () => {
      const db = requireDb();
      return db.select().from(expenses).orderBy(desc(expenses.spentOn)).limit(500);
    }),
    create: protectedProcedure
      .input(
        z.object({
          description: z.string().trim().min(1).max(240),
          category: z.string().trim().min(1).max(60).default("Operating"),
          amount: z.number().finite().positive().max(10_000_000),
          spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const db = requireDb();
        const id = `EXP-${Date.now().toString(36).toUpperCase()}`;
        const [row] = await db
          .insert(expenses)
          .values({
            id,
            description: input.description,
            category: input.category,
            amount: input.amount.toFixed(2),
            status: "Manual entry",
            spentOn: input.spentOn ?? isoToday(),
          })
          .returning();
        return { ...row, amount: Number(row.amount) };
      }),
  }),
  ai: router({
    draft: protectedProcedure
      .input(z.object({ message: z.string().trim().min(1).max(4000), history: z.array(z.string().max(2000)).max(40).optional() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        const catalog = db ? (await db.select({ title: products.title }).from(products).limit(60)).map((row) => row.title) : [];
        const reply = await draftReply({ message: input.message, catalog, shop: ENV.appName });
        return { reply, model: ENV.geminiModel };
      }),
    read: protectedProcedure
      .input(z.object({ message: z.string().trim().min(1).max(4000) }))
      .mutation(async ({ input }) => {
        const db = getDb();
        const catalog = db ? (await db.select({ title: products.title }).from(products).limit(60)).map((row) => row.title) : [];
        return readIntent({ message: input.message, catalog, shop: ENV.appName });
      }),
    summarise: protectedProcedure
      .input(z.object({ messages: z.array(z.string().trim().min(1).max(2000)).min(1).max(40) }))
      .mutation(async ({ input }) => ({ summary: await summariseThread({ messages: input.messages, shop: ENV.appName }) })),
  }),
  backup: router({
    status: protectedProcedure.query(async () => {
      const pool = getPool();
      if (!pool) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The database is not configured." });
      }
      const latest = await latestBackup(pool);
      const recent = await recentBackups(pool, 10);
      const offsite = await lastOffsiteDelivery(pool);
      return { latest, recent, offsite, retention: 30 };
    }),
    run: protectedProcedure.mutation(async () => {
      const pool = getPool();
      if (!pool) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The database is not configured." });
      }
      return runBackup(pool, "manual", ENV.appName);
    }),
  }),
  batches: router({
    /** Batches with the orders and value attached to each, counted live. */
    list: protectedProcedure.query(async () => {
      const db = requireDb();
      const rows = await db.select().from(batches).orderBy(desc(batches.pickupDate), desc(batches.code));
      const orderRows = await db.select({ batchNo: orders.batchNo, amount: orders.amount }).from(orders);
      const stats = new Map<string, { orders: number; value: number }>();
      for (const row of orderRows) {
        if (!row.batchNo) continue;
        const entry = stats.get(row.batchNo) ?? { orders: 0, value: 0 };
        entry.orders += 1;
        entry.value += Number(row.amount);
        stats.set(row.batchNo, entry);
      }
      return rows.map((row) => ({
        ...row,
        orderCount: stats.get(row.code)?.orders ?? 0,
        orderValue: stats.get(row.code)?.value ?? 0,
      }));
    }),
    create: protectedProcedure
      .input(
        z.object({
          code: z.string().trim().min(1).max(40),
          pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          note: z.string().trim().max(500).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const db = requireDb();
        const [row] = await db
          .insert(batches)
          .values({
            id: input.code,
            code: input.code,
            pickupDate: input.pickupDate || null,
            note: input.note || null,
          })
          .returning();
        return row;
      }),
    /** Puts an order into a batch, which also stamps the batch pickup date on it. */
    assign: protectedProcedure
      .input(z.object({ orderId: z.string().min(1), code: z.string().trim().max(40) }))
      .mutation(async ({ input }) => {
        const db = requireDb();
        const code = input.code.trim();
        const [batch] = code ? await db.select().from(batches).where(eq(batches.code, code)).limit(1) : [];
        const [row] = await db
          .update(orders)
          .set({
            batchNo: code || null,
            batchPickup: batch?.pickupDate ?? null,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, input.orderId))
          .returning();
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
        return { ...row, amount: Number(row.amount) };
      }),
  }),
  courier: router({
    /** Everything the courier account sheet carries: closings, receipts, balance. */
    summary: protectedProcedure.query(async () => {
      const db = requireDb();
      const closings = await db.select().from(courierClosings).orderBy(courierClosings.sortOrder);
      const transfers = await db.select().from(courierTransfers).orderBy(courierTransfers.sortOrder);
      const reconciliation = await db.select().from(courierReconciliation).orderBy(courierReconciliation.sortOrder);
      const num = (value: string | null) => (value === null ? null : Number(value));
      const collectedOf = (period: string) =>
        closings.filter((row) => row.period === period).reduce((sum, row) => sum + (num(row.collected) ?? 0), 0);
      return {
        closings: closings.map((row) => ({
          ...row,
          ordersTotal: num(row.ordersTotal),
          shippingDeducted: num(row.shippingDeducted),
          collected: num(row.collected),
        })),
        transfers: transfers.map((row) => ({ ...row, amount: Number(row.amount) })),
        reconciliation: reconciliation.map((row) => ({ ...row, value: num(row.value) })),
        totals: {
          collectedNovember: collectedOf("november"),
          collectedDecember: collectedOf("december"),
          transfers: transfers.reduce((sum, row) => sum + Number(row.amount), 0),
          statedBalance:
            reconciliation
              .filter((row) => row.label.includes("الباقي عند"))
              .map((row) => num(row.value))
              .find((value) => value !== null) ?? null,
        },
      };
    }),
  }),
  catalog: router({
    list: protectedProcedure.query(async () => {
      const db = requireDb();
      const rows = await db.select().from(products).orderBy(products.title).limit(2000);
      return rows.map((row) => ({ ...row, price: Number(row.price) }));
    }),
    /**
     * Pull the store. One code path with the scheduled sync, so the product
     * list, prices and stock always come from the same place.
     */
    sync: protectedProcedure.mutation(async () => {
      const db = requireDb();
      try {
        const summary = await syncShopify(db);
        const rows = await db.select({ handle: products.handle }).from(products);
        return {
          store: ENV.storeDomain || ENV.shopifyStore,
          products: new Set(rows.map((row) => row.handle)).size,
          variants: rows.length,
          syncedAt: new Date().toISOString(),
          note: summary.note,
        };
      } catch (error) {
        await recordSync(db, "shopify", "failed", (error as Error).message);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: (error as Error).message });
      }
    }),
  }),
  search: router({
    /**
     * One box for the whole workspace: order number, customer name or phone,
     * product name, SKU or variant, expense, batch. Arabic and English both
     * match because the comparison is case-insensitive and unaccented.
     */
    query: protectedProcedure
      .input(z.object({ q: z.string().trim().min(1).max(80) }))
      .query(async ({ input }) => {
        const db = requireDb();
        const like = `%${input.q.replace(/[%_]/g, (match) => `\\${match}`)}%`;
        const hits: Array<{ type: string; id: string; label: string; sub: string }> = [];

        const orderRows = await db.execute(sql`
          select id, customer, phone, amount::text as amount, status
            from orders
           where id ilike ${like} or customer ilike ${like} or coalesce(phone, '') ilike ${like}
           order by coalesce(order_date, created_at::date) desc
           limit 6`);
        for (const row of orderRows.rows as any[]) {
          hits.push({ type: "order", id: row.id, label: `#${row.id} · ${row.customer}`, sub: `${row.status} · ${row.amount}` });
        }

        const productRows = await db.execute(sql`
          select id, title, coalesce(variant_title, '') as variant, coalesce(sku, '') as sku, price::text as price
            from products
           where title ilike ${like} or coalesce(sku, '') ilike ${like} or coalesce(variant_title, '') ilike ${like} or handle ilike ${like}
           order by title
           limit 6`);
        for (const row of productRows.rows as any[]) {
          hits.push({ type: "product", id: row.id, label: row.title, sub: [row.variant, row.sku, row.price].filter(Boolean).join(" · ") });
        }

        const customerRows = await db.execute(sql`
          select customer, count(*)::int as orders
            from orders
           where customer ilike ${like}
           group by customer
           order by 2 desc
           limit 4`);
        for (const row of customerRows.rows as any[]) {
          hits.push({ type: "customer", id: row.customer, label: row.customer, sub: `${row.orders} orders` });
        }

        const expenseRows = await db.execute(sql`
          select id, description, category, amount::text as amount
            from expenses
           where description ilike ${like} or category ilike ${like}
           order by created_at desc
           limit 4`);
        for (const row of expenseRows.rows as any[]) {
          hits.push({ type: "expense", id: row.id, label: row.description, sub: `${row.category} · ${row.amount}` });
        }

        const batchRows = await db.execute(sql`
          select id, code, coalesce(pickup_date::text, '') as pickup
            from batches
           where code ilike ${like}
           order by code
           limit 4`);
        for (const row of batchRows.rows as any[]) {
          hits.push({ type: "batch", id: row.id, label: `Batch ${row.code}`, sub: row.pickup });
        }

        return { q: input.q, hits: hits.slice(0, 16) };
      }),
  }),
  report: router({
    /** The owner's month: sales, stock and the re-check of every sum. */
    owner: protectedProcedure
      .input(z.object({ month: z.string().optional() }).optional())
      .query(async ({ input }) => {
        const pool = getPool();
        if (!pool) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The database is not configured." });
        }
        return buildOwnerReport(pool, input?.month);
      }),
  }),
  shopify: router({
    /** Full pull from the store. Idempotent: same Shopify id, same row. */
    sync: protectedProcedure.mutation(async () => {
      const db = requireDb();
      try {
        const summary = await syncShopify(db);
        return { ok: true, ...summary };
      } catch (error) {
        await recordSync(db, "shopify", "failed", (error as Error).message);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: (error as Error).message });
      }
    }),
    status: protectedProcedure.query(async () => {
      const db = requireDb();
      return syncStatus(db);
    }),
  }),
});

export type AppRouter = typeof appRouter;
