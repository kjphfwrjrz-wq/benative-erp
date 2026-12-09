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

const ORDER_FIELDS = `
  id name createdAt updatedAt cancelledAt
  displayFinancialStatus displayFulfillmentStatus
  currentTotalPriceSet { shopMoney { amount currencyCode } }
  totalShippingPriceSet { shopMoney { amount currencyCode } }
  customer { displayName phone }
  shippingAddress { city province }
  refunds { id createdAt }
  lineItems(first: 50) {
    nodes { id title variantTitle sku quantity originalUnitPriceSet { shopMoney { amount } } image { url } }
  }`;

const PRODUCT_FIELDS = `
  id title handle productType
  featuredImage { url }
  variants(first: 100) {
    nodes { id title sku price inventoryQuantity image { url } }
  }`;

const ORDERS_QUERY = `query Orders($cursor: String) {
  orders(first: 50, after: $cursor, sortKey: UPDATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes { ${ORDER_FIELDS} }
  }
}`;

const ORDER_BY_ID_QUERY = `query Order($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`;

const PRODUCTS_QUERY = `query Products($cursor: String) {
  products(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes { ${PRODUCT_FIELDS} }
  }
}`;

const PRODUCT_BY_ID_QUERY = `query Product($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`;

const INVENTORY_ITEM_QUERY = `query InventoryItem($id: ID!) {
  inventoryItem(id: $id) {
    id
    variant { id product { id } }
    inventoryLevels(first: 20) { nodes { quantities(names: ["available"]) { quantity } } }
  }
}`;

let cachedToken: { token: string; expiresAt: number; scopes: string } | null = null;

export function shopifyConfigured(): boolean {
  return Boolean((ENV.shopifyClientId && ENV.shopifyClientSecret) || ENV.shopifyToken);
}

/**
 * The Dev Dashboard app issues no permanent token: it trades its client id and
 * secret for one that lives 24 hours. Mint on demand, keep it in memory, and
 * refresh it a few minutes before it dies. The secret stays in the environment.
 */
async function accessToken(): Promise<string> {
  if (ENV.shopifyClientId && ENV.shopifyClientSecret) {
    if (cachedToken && cachedToken.expiresAt - Date.now() > 5 * 60_000) return cachedToken.token;
    const response = await fetch(`https://${ENV.shopifyStore}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: ENV.shopifyClientId,
        client_secret: ENV.shopifyClientSecret,
      }).toString(),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!response.ok || !payload.access_token) {
      throw new Error(
        payload.error_description ?? payload.error ?? `Shopify refused the token exchange (${response.status})`,
      );
    }
    cachedToken = {
      token: payload.access_token,
      expiresAt: Date.now() + (payload.expires_in ?? 86_399) * 1000,
      scopes: payload.scope ?? "",
    };
    console.log(
      `[shopify] minted a token good for ${Math.round((payload.expires_in ?? 86_399) / 3600)}h; granted scopes: ${payload.scope ?? "none reported"}`,
    );
    return cachedToken.token;
  }
  if (ENV.shopifyToken) return ENV.shopifyToken;
  throw new Error("Shopify is not configured: set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET on the server");
}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const token = await accessToken();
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

/** Write one order and its lines. App-owned columns are never in the set list. */
async function applyOrder(db: NodePgDatabase, order: ShopifyOrder): Promise<number> {
  const code = orderCode(order.name);
  if (!code) return 0;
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

  let lines = 0;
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
    lines += 1;
  }
  return lines;
}

/** Write one product's variants, prices and stock. */
async function applyProduct(db: NodePgDatabase, product: ShopifyProduct): Promise<number> {
  let count = 0;
  for (const variant of product.variants?.nodes ?? []) {
    const variantId = variant.id.split("/").pop() ?? variant.id;
    const id = `${product.handle}:${variantId}`;
    const values = {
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
    };
    await db
      .insert(products)
      .values({ id, storeDomain: ENV.shopifyStore, handle: product.handle, ...values, updatedAt: new Date() })
      .onConflictDoUpdate({ target: products.id, set: { ...values, updatedAt: new Date() } });
    count += 1;
  }
  return count;
}

export async function syncShopify(db: NodePgDatabase): Promise<SyncSummary> {
  if (!shopifyConfigured()) throw new Error("Shopify is not configured on the server");

  let orderCount = 0;
  let itemCount = 0;
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyOrder[] };
    } = await graphql(ORDERS_QUERY, { cursor });
    for (const order of data.orders.nodes) {
      const lines = await applyOrder(db, order);
      if (lines || orderCode(order.name)) orderCount += 1;
      itemCount += lines;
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
      productCount += 1;
      variantCount += await applyProduct(db, product);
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

/** Refetch a single order from Shopify. Used by the webhook path. */
export async function syncOrderById(db: NodePgDatabase, shopifyOrderId: string): Promise<string | null> {
  const id = shopifyOrderId.startsWith("gid://") ? shopifyOrderId : `gid://shopify/Order/${shopifyOrderId}`;
  const data = await graphql<{ order: ShopifyOrder | null }>(ORDER_BY_ID_QUERY, { id });
  if (!data.order) return null;
  await applyOrder(db, data.order);
  return orderCode(data.order.name);
}

/** Refetch a single product (all its variants) from Shopify. */
export async function syncProductById(db: NodePgDatabase, shopifyProductId: string): Promise<number> {
  const id = shopifyProductId.startsWith("gid://") ? shopifyProductId : `gid://shopify/Product/${shopifyProductId}`;
  const data = await graphql<{ product: ShopifyProduct | null }>(PRODUCT_BY_ID_QUERY, { id });
  if (!data.product) return 0;
  return applyProduct(db, data.product);
}

/**
 * A stock change. Shopify only says which inventory item moved, so we read that
 * item's variant and its available count, then update the matching variant row.
 * If the variant is not in our table yet, the whole product is pulled instead.
 */
export async function syncInventoryItemById(db: NodePgDatabase, inventoryItemId: string): Promise<number> {
  const id = inventoryItemId.startsWith("gid://") ? inventoryItemId : `gid://shopify/InventoryItem/${inventoryItemId}`;
  const data = await graphql<{
    inventoryItem: {
      id: string;
      variant: { id: string; product: { id: string } | null } | null;
      inventoryLevels?: { nodes: Array<{ quantities: Array<{ quantity: number }> }> };
    } | null;
  }>(INVENTORY_ITEM_QUERY, { id });
  const item = data.inventoryItem;
  if (!item?.variant) return 0;
  const available = (item.inventoryLevels?.nodes ?? []).reduce(
    (sum, level) => sum + (level.quantities?.[0]?.quantity ?? 0),
    0,
  );
  const updated = await db
    .update(products)
    .set({ inventoryQuantity: available, available: available > 0, lastSyncedAt: new Date(), updatedAt: new Date() })
    .where(eq(products.shopifyVariantId, item.variant.id))
    .returning({ id: products.id });
  if (updated.length) return updated.length;
  if (item.variant.product?.id) return syncProductById(db, item.variant.product.id);
  return 0;
}

/** Topics the app listens to. Orders and stock are the ones that move money. */
export const WEBHOOK_TOPICS = [
  // Orders and money.
  "ORDERS_CREATE",
  "ORDERS_UPDATED",
  "ORDERS_EDITED",
  "ORDERS_CANCELLED",
  "ORDERS_PAID",
  "ORDERS_FULFILLED",
  "ORDERS_PARTIALLY_FULFILLED",
  "REFUNDS_CREATE",
  // Catalog and stock.
  "PRODUCTS_CREATE",
  "PRODUCTS_UPDATE",
  "PRODUCTS_DELETE",
  "INVENTORY_LEVELS_UPDATE",
  // Customers and returns, so the mirror does not drift when the store edits
  // something that never touches an order again.
  "CUSTOMERS_CREATE",
  "CUSTOMERS_UPDATE",
  "CUSTOMERS_DELETE",
  // Only the return topics Shopify actually accepts here. RETURNS_REQUEST,
  // RETURNS_APPROVE, RETURNS_DECLINE, RETURNS_PROCESS and RETURNS_UPDATE are
  // refused for this app ("You cannot create a webhook subscription with the
  // specified topic"), so the return state is picked up by refetching the order
  // on REFUNDS_CREATE and by the 30-minute catch-up instead of pretending a
  // subscription exists.
  "RETURNS_CANCEL",
  "RETURNS_CLOSE",
  "RETURNS_REOPEN",
] as const;

const LIST_WEBHOOKS_QUERY = `query {
  webhookSubscriptions(first: 50) {
    nodes { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } }
  }
}`;

const CREATE_WEBHOOK_MUTATION = `mutation Create($topic: WebhookSubscriptionTopic!, $url: URL!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
    webhookSubscription { id topic }
    userErrors { field message }
  }
}`;

/**
 * Make sure Shopify pushes to us. Safe to run on every boot: an existing
 * subscription for the same topic and URL is left alone.
 */
export async function ensureWebhookSubscriptions(
  db: NodePgDatabase,
  baseUrl: string,
): Promise<{ created: string[]; existing: number; errors: string[] }> {
  const callbackUrl = `${baseUrl.replace(/\/$/, "")}/api/shopify/webhook`;
  const created: string[] = [];
  const errors: string[] = [];
  const list = await graphql<{
    webhookSubscriptions: { nodes: Array<{ id: string; topic: string; endpoint: { callbackUrl?: string } | null }> };
  }>(LIST_WEBHOOKS_QUERY, {});
  const live = new Set(
    list.webhookSubscriptions.nodes
      .filter((node) => node.endpoint?.callbackUrl === callbackUrl)
      .map((node) => node.topic),
  );
  for (const topic of WEBHOOK_TOPICS) {
    if (live.has(topic)) continue;
    const result = await graphql<{
      webhookSubscriptionCreate: { webhookSubscription: { id: string } | null; userErrors: Array<{ message: string }> };
    }>(CREATE_WEBHOOK_MUTATION, { topic, url: callbackUrl }).catch((error: Error) => {
      errors.push(`${topic}: ${error.message}`);
      return null;
    });
    const problems = result?.webhookSubscriptionCreate.userErrors ?? [];
    if (problems.length) errors.push(`${topic}: ${problems.map((p) => p.message).join("; ")}`);
    else if (result?.webhookSubscriptionCreate.webhookSubscription) created.push(topic);
  }
  const note = `${created.length} added, ${live.size} already live${errors.length ? `, ${errors.length} refused` : ""}`;
  await recordSync(db, "shopify.webhooks", errors.length ? "partial" : "ok", errors.length ? `${note}: ${errors.join(" | ")}` : note);
  return { created, existing: live.size, errors };
}

const IDENTITY_QUERY = `query {
  shop { name myshopifyDomain currencyCode }
  currentAppInstallation { accessScopes { handle } }
}`;

/**
 * One real call that proves the token works and says which permissions Shopify
 * actually granted (a token can be missing scopes the app asked for).
 */
export async function shopifyIdentity(db: NodePgDatabase): Promise<{ shop: string; name: string; currency: string; scopes: string[] }> {
  const data = await graphql<{
    shop: { name: string; myshopifyDomain: string; currencyCode: string };
    currentAppInstallation: { accessScopes: Array<{ handle: string }> } | null;
  }>(IDENTITY_QUERY, {});
  const scopes = (data.currentAppInstallation?.accessScopes ?? []).map((scope) => scope.handle).sort();
  const identity = { shop: data.shop.myshopifyDomain, name: data.shop.name, currency: data.shop.currencyCode, scopes };
  await recordSync(db, "shopify.identity", "ok", `${identity.shop} · ${scopes.join(", ") || "no scopes reported"}`);
  return identity;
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
