import { boolean, date, index, numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";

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
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("products_handle_idx").on(table.handle), index("products_store_idx").on(table.storeDomain)],
);

export type ProductRow = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;
export type OrderRow = typeof orders.$inferSelect;
export type InsertOrder = typeof orders.$inferInsert;
export type ExpenseRow = typeof expenses.$inferSelect;
export type InsertExpense = typeof expenses.$inferInsert;
