// Shopify is the source of truth for orders, products and stock. This module
// pulls that state into Postgres and never writes back.
//
// Two rules keep it honest:
// 1. Idempotent by Shopify id: an order keeps the same row across syncs, and a
//    store order number matches the closing workbook's order code ("#2757" and
//    "2757" are the same order), so the November and December rows imported from
//    the workbook are updated rather than duplicated.
// 2. Only Shopify-owned columns are written. Batch number, pickup date, the
//    manual refund amount, the courier's collected figure and every courier
//    table are app-owned, so a sync can never wipe what the team typed.
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { orderItems, orders, products, syncState } from "../../drizzle/schema";
import { ENV } from "./env";

const API_VERSION = "2026-10";

export type SyncSummary = {
  orders: number;
  items: number;
  products: number;
  variants: number;
  note: string;
};

type Money = { shopMoney?: { amount?: string; currencyCode?: string } };

type ShopifyOrder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  currentTotalPriceSet?: Money;
  totalShippingPriceSet?: Money;
  customer?: { displayName?: string | null; phone?: string | null } | null;
  shippingAddress?: { city?: string | null; province?: string | null } | null;
  lineItems?: {
    nodes: Array<{
      id: string;
      title: string;
      variantTitle?: string | null;
      sku?: string | null;
      quantity: number;
      originalUnitPriceSet?: Money;
      image?: { url?: string | null } | null;
    }>;
  };
  refunds?: Array<{ id: string; createdAt: string }>;
};

type ShopifyProduct = {
  id: string;
  title: string;
  handle: string;
  productType?: string | null;
  featuredImage?: { url?: string | null } | null;
  variants?: {
    nodes: Array<{
      id: string;
      title: string;
      sku?: string | null;
      price: string;
      inventoryQuantity?: number | null;
      image?: { url?: string | null } | null;
    }>;
  };
};

const ORDERS_QUERY = `query Orders($cursor: String) {
  orders(first: 50, after: $cursor, sortKey: UPDATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt updatedAt cancelledAt
      displayFinancialStatus displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      totalShippingPriceSet { shopMoney { amount currencyCode } }
      customer { displayName phone }
      shippingAddress { city province }
      refunds { id createdAt }
      lineItems(first: 50) {
        nodes { id title variantTitle sku quantity originalUnitPriceSet { shopMoney { amount } } image { url } }
      }
    }
  }
}`;

const PRODUCTS_QUERY = `query Products($cursor: String) {
  products(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle productType
      featuredImage { url }
      variants(first: 100) {
        nodes { id title sku price inventoryQuantity image { url } }
      }
    }
  }
}`;

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const token = ENV.shopifyToken;
  if (!token) throw new Error("SHOPIFY_ADMIN_API_TOKEN is not configured on the server");
  const response = await fetch(`https://${ENV.shopifyStore}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": token },
    body: JSON.stringify({ query, variables }),
  });
  const payload = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!response.ok || payload.errors?.length) {
    throw new Error(payload.errors?.map((error) => error.message).join("; ") || `Shopify returned ${response.status}`);
  }
  if (!payload.data) throw new Error("Shopify returned no data");
  return payload.data;
}

/** The store's order number without the "#", which is the code the team uses. */
function orderCode(name: string): string {
  return name.replace(/^#/, "").trim();
}

function statusOf(order: ShopifyOrder): string {
  if (order.cancelledAt) return "ملغي";
  if ((order.refunds?.length ?? 0) > 0) return "مرتجع";
  if (order.displayFulfillmentStatus === "FULFILLED") return "اتشحن (fulfilled)";
  if (order.displayFulfillmentStatus === "PARTIALLY_FULFILLED") return "اتشحن جزئي";
  if (order.displayFulfillmentStatus === "UNFULFILLED") return "ما اتشحنش (unfulfilled)";
  if (order.displayFinancialStatus === "REFUNDED") return "مرتجع";
  return order.displayFulfillmentStatus ?? order.displayFinancialStatus ?? "Confirmed";
}

function displayDate(iso: string): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Cairo" }).format(date);
}

export async function syncShopify(db: NodePgDatabase): Promise<SyncSummary> {
  if (!ENV.shopifyToken) throw new Error("SHOPIFY_ADMIN_API_TOKEN is not configured on the server");

  let orderCount = 0;
  let itemCount = 0;
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyOrder[] };
    } = await graphql(ORDERS_QUERY, { cursor });
    for (const order of data.orders.nodes) {
      const code = orderCode(order.name);
      if (!code) continue;
      const total = Number(order.currentTotalPriceSet?.shopMoney?.amount ?? 0);
      const shipping = Number(order.totalShippingPriceSet?.shopMoney?.amount ?? 0);
      const image = order.lineItems?.nodes.find((line) => line.image?.url)?.image?.url ?? null;
      const firstItem = order.lineItems?.nodes[0];
      const values = {
        customer: order.customer?.displayName?.trim() || "Shopify customer",
        product: firstItem?.title ?? null,
        amount: total.toFixed(2),
        status: statusOf(order),
        payment: order.displayFinancialStatus === "PAID" ? "PREPAID" : "COD",
        created: displayDate(order.createdAt),
        source: "shopify",
        phone: order.customer?.phone ?? null,
        orderDate: order.createdAt.slice(0, 10),
        area: order.shippingAddress?.city ?? null,
        shipping: shipping.toFixed(2),
        imageUrl: image,
        shopifyId: order.id,
        shopifyUpdatedAt: new Date(order.updatedAt),
        lastSyncedAt: new Date(),
      };
      await db
        .insert(orders)
        .values({ id: code, ...values })
        .onConflictDoUpdate({
          target: orders.id,
          // App-owned columns (batch, refund, collected, closing date) are absent
          // on purpose: the sync must never overwrite what the team typed.
          set: {
            customer: values.customer,
            product: values.product,
            amount: values.amount,
            status: values.status,
            payment: values.payment,
            created: values.created,
            phone: values.phone,
            orderDate: values.orderDate,
            area: values.area,
            shipping: values.shipping,
            imageUrl: values.imageUrl,
            shopifyId: values.shopifyId,
            shopifyUpdatedAt: values.shopifyUpdatedAt,
            lastSyncedAt: values.lastSyncedAt,
            updatedAt: new Date(),
          },
        });
      orderCount += 1;

      for (const line of order.lineItems?.nodes ?? []) {
        const lineId = line.id.split("/").pop() ?? line.id;
        await db
          .insert(orderItems)
          .values({
            id: `${code}:${lineId}`,
            orderId: code,
            title: line.title,
            variantTitle: line.variantTitle ?? null,
            sku: line.sku ?? null,
            quantity: line.quantity ?? 1,
            price: Number(line.originalUnitPriceSet?.shopMoney?.amount ?? 0).toFixed(2),
            imageUrl: line.image?.url ?? null,
            shopifyLineId: line.id,
          })
          .onConflictDoUpdate({
            target: orderItems.id,
            set: {
              title: line.title,
              variantTitle: line.variantTitle ?? null,
              sku: line.sku ?? null,
              quantity: line.quantity ?? 1,
              price: Number(line.originalUnitPriceSet?.shopMoney?.amount ?? 0).toFixed(2),
              imageUrl: line.image?.url ?? null,
            },
          });
        itemCount += 1;
      }
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    cursor = data.orders.pageInfo.endCursor;
  }

  let productCount = 0;
  let variantCount = 0;
  cursor = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyProduct[] };
    } = await graphql(PRODUCTS_QUERY, { cursor });
    for (const product of data.products.nodes) {
      for (const variant of product.variants?.nodes ?? []) {
        const variantId = variant.id.split("/").pop() ?? variant.id;
        const id = `${product.handle}:${variantId}`;
        await db
          .insert(products)
          .values({
            id,
            storeDomain: ENV.shopifyStore,
            handle: product.handle,
            title: product.title,
            variantTitle: variant.title === "Default Title" ? null : variant.title,
            sku: variant.sku ?? null,
            price: Number(variant.price ?? 0).toFixed(2),
            productType: product.productType ?? null,
            imageUrl: variant.image?.url ?? product.featuredImage?.url ?? null,
            available: (variant.inventoryQuantity ?? 0) > 0,
            inventoryQuantity: variant.inventoryQuantity ?? null,
            shopifyProductId: product.id,
            shopifyVariantId: variant.id,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: products.id,
            set: {
              title: product.title,
              variantTitle: variant.title === "Default Title" ? null : variant.title,
              sku: variant.sku ?? null,
              price: Number(variant.price ?? 0).toFixed(2),
              productType: product.productType ?? null,
              imageUrl: variant.image?.url ?? product.featuredImage?.url ?? null,
              available: (variant.inventoryQuantity ?? 0) > 0,
              inventoryQuantity: variant.inventoryQuantity ?? null,
              shopifyProductId: product.id,
              shopifyVariantId: variant.id,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          });
        variantCount += 1;
      }
      productCount += 1;
    }
    if (!data.products.pageInfo.hasNextPage) break;
    cursor = data.products.pageInfo.endCursor;
  }

  const summary: SyncSummary = {
    orders: orderCount,
    items: itemCount,
    products: productCount,
    variants: variantCount,
    note: `${orderCount} orders, ${itemCount} lines, ${productCount} products, ${variantCount} variants`,
  };
  await recordSync(db, "shopify", "ok", summary.note);
  return summary;
}

export async function recordSync(db: NodePgDatabase, key: string, status: string, note: string): Promise<void> {
  await db
    .insert(syncState)
    .values({ key, lastRunAt: new Date(), lastStatus: status, note })
    .onConflictDoUpdate({ target: syncState.key, set: { lastRunAt: new Date(), lastStatus: status, note } });
}

export async function syncStatus(db: NodePgDatabase) {
  const rows = await db.select().from(syncState);
  const [{ count: orderCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(orders).where(eq(orders.source, "shopify"));
  const [{ count: productCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(products);
  const [{ count: stocked }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(products)
    .where(and(isNotNull(products.inventoryQuantity)));
  return { rows, orderCount, productCount, stocked };
}

/** Items for a set of orders, keyed by order id, for the list screen. */
export async function itemsForOrders(db: NodePgDatabase, orderIds: string[]) {
  if (!orderIds.length) return new Map<string, Array<typeof orderItems.$inferSelect>>();
  const rows = await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds));
  const grouped = new Map<string, Array<typeof orderItems.$inferSelect>>();
  for (const row of rows) {
    const list = grouped.get(row.orderId) ?? [];
    list.push(row);
    grouped.set(row.orderId, list);
  }
  return grouped;
}
