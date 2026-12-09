CREATE TABLE "order_items" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"title" text NOT NULL,
	"variant_title" text,
	"sku" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"image_url" text,
	"shopify_line_id" text
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"key" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_status" text,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shopify_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shopify_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "inventory_quantity" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "shopify_product_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "shopify_variant_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id");