import { boolean, date, index, integer, numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The Postgres schema for the Be Native workspace.
 *
 * The recovered Manus project only carried its own `users` table (Manus OAuth
 * accounts). This deployment has no per-person accounts, so that table is gone.
 * What the app actually stores is orders and expenses; both used to live in the
 * browser's localStorage and now live here.
 */

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    customer: text("customer").notNull(),
    product: text("product"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    status: text("status").notNull().default("Confirmed"),
    payment: text("payment").notNull().default("COD"),
    /** Display date exactly as the app shows it, e.g. "09 Dec 2026". */
    created: text("created"),
    /** manual | shopify | whatsapp */
    source: text("source").notNull().default("manual"),
    phone: text("phone"),
    notes: text("notes"),
    /** The order date as the store recorded it, not the closing date. */
    orderDate: date("order_date"),
    /** Closing date from the courier statement; a sheet cell can hold two. */
    closingDate: text("closing_date"),
    area: text("area"),
    /** Batch code, written by the team in the app: the sheets never carried one. */
    batchNo: text("batch_no"),
    batchPickup: date("batch_pickup"),
    shipping: numeric("shipping", { precision: 12, scale: 2 }),
    /** Cash the courier collected for this order; empty until its closing lands. */
    collected: numeric("collected", { precision: 12, scale: 2 }),
    /** The sheet's own wording for a return, kept verbatim. */
    returned: text("returned"),
    refundAmount: numeric("refund_amount", { precision: 12, scale: 2 }),
    /** Sheet total minus the store total for the same order, as the sheet states it. */
    shopifyDiff: numeric("shopify_diff", { precision: 12, scale: 2 }),
    /** Shopify's own view of the order, refreshed on every sync. */
    shopifyId: text("shopify_id"),
    shopifyUpdatedAt: timestamp("shopify_updated_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    imageUrl: text("image_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("orders_created_at_idx").on(table.createdAt), index("orders_status_idx").on(table.status)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    category: text("category").notNull().default("Operating"),
    description: text("description").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    status: text("status").notNull().default("Manual entry"),
    spentOn: date("spent_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("expenses_spent_on_idx").on(table.spentOn)],
);

/**
 * Product catalog pulled from the store's public product feed. One row per
 * variant so sizes and colors stay separate, as the store lists them.
 */
export const products = pgTable(
  "products",
  {
    /** `${handle}:${variantId}` */
    id: text("id").primaryKey(),
    storeDomain: text("store_domain").notNull(),
    handle: text("handle").notNull(),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    sku: text("sku"),
    price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
    productType: text("product_type"),
    imageUrl: text("image_url"),
    available: boolean("available").notNull().default(true),
    /** Stock on hand, straight from the store; the report prints this number. */
    inventoryQuantity: integer("inventory_quantity"),
    shopifyProductId: text("shopify_product_id"),
    shopifyVariantId: text("shopify_variant_id"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("products_handle_idx").on(table.handle), index("products_store_idx").on(table.storeDomain)],
);

/**
 * One pickup from the courier. The closing workbook had no batch numbers at
 * all, so this table starts empty and the team fills it in the app.
 */
export const batches = pgTable(
  "batches",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    pickupDate: date("pickup_date"),
    courier: text("courier").notNull().default("Faster"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("batches_pickup_idx").on(table.pickupDate)],
);

/** One courier closing block: what was collected and what shipping it ate. */
export const courierClosings = pgTable("courier_closings", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  period: text("period").notNull().default("november"),
  lines: integer("lines"),
  ordersTotal: numeric("orders_total", { precision: 12, scale: 2 }),
  shippingDeducted: numeric("shipping_deducted", { precision: 12, scale: 2 }),
  collected: numeric("collected", { precision: 12, scale: 2 }),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** InstaPay receipts from the courier, matched by date and amount. */
export const courierTransfers = pgTable("courier_transfers", {
  id: text("id").primaryKey(),
  receivedOn: date("received_on").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** The workbook's reconciliation lines, including the balance the courier states. */
export const courierReconciliation = pgTable("courier_reconciliation", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  value: numeric("value", { precision: 12, scale: 2 }),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** One line on a store order, with the image the team asked to see. */
export const orderItems = pgTable(
  "order_items",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    sku: text("sku"),
    quantity: integer("quantity").notNull().default(1),
    price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
    imageUrl: text("image_url"),
    shopifyLineId: text("shopify_line_id"),
  },
  (table) => [index("order_items_order_idx").on(table.orderId)],
);

/** When each Shopify sync last ran and how it went, shown in the app. */
export const syncState = pgTable("sync_state", {
  key: text("key").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastStatus: text("last_status"),
  note: text("note"),
});

export type OrderItemRow = typeof orderItems.$inferSelect;
export type SyncStateRow = typeof syncState.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;
export type OrderRow = typeof orders.$inferSelect;
export type InsertOrder = typeof orders.$inferInsert;
export type ExpenseRow = typeof expenses.$inferSelect;
export type InsertExpense = typeof expenses.$inferInsert;

export type BatchRow = typeof batches.$inferSelect;
export type CourierClosingRow = typeof courierClosings.$inferSelect;
export type CourierTransferRow = typeof courierTransfers.$inferSelect;
export type CourierReconciliationRow = typeof courierReconciliation.$inferSelect;
