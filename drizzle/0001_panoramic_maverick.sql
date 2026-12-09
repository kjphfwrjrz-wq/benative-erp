CREATE TABLE "products" (
	"id" text PRIMARY KEY NOT NULL,
	"store_domain" text NOT NULL,
	"handle" text NOT NULL,
	"title" text NOT NULL,
	"variant_title" text,
	"sku" text,
	"price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"product_type" text,
	"image_url" text,
	"available" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "products_handle_idx" ON "products" USING btree ("handle");--> statement-breakpoint
CREATE INDEX "products_store_idx" ON "products" USING btree ("store_domain");