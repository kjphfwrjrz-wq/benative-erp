CREATE TABLE "expenses" (
	"id" text PRIMARY KEY NOT NULL,
	"category" text DEFAULT 'Operating' NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"status" text DEFAULT 'Manual entry' NOT NULL,
	"spent_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY NOT NULL,
	"customer" text NOT NULL,
	"product" text,
	"amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'Confirmed' NOT NULL,
	"payment" text DEFAULT 'COD' NOT NULL,
	"created" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"phone" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "expenses_spent_on_idx" ON "expenses" USING btree ("spent_on");--> statement-breakpoint
CREATE INDEX "orders_created_at_idx" ON "orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status");