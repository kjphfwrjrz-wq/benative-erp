CREATE TABLE "batches" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"pickup_date" date,
	"courier" text DEFAULT 'Faster' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courier_closings" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"period" text DEFAULT 'november' NOT NULL,
	"lines" integer,
	"orders_total" numeric(12, 2),
	"shipping_deducted" numeric(12, 2),
	"collected" numeric(12, 2),
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courier_reconciliation" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"value" numeric(12, 2),
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courier_transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"received_on" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "order_date" date;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "closing_date" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "area" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "batch_no" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "batch_pickup" date;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipping" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "collected" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "returned" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refund_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shopify_diff" numeric(12, 2);--> statement-breakpoint
CREATE INDEX "batches_pickup_idx" ON "batches" USING btree ("pickup_date");