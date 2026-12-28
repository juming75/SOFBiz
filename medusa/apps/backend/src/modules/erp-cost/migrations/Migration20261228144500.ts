import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261228144500 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "erp_cost_snapshot" (
        "id" text not null,
        "ofbiz_snapshot_id" text null,
        "product_id" text not null,
        "variant_id" text null,
        "ofbiz_product_id" text not null,
        "facility_id" text null,
        "cost_domain" text not null default 'PURCHASE',
        "source_type" text not null default 'OFBIZ_SYNC',
        "source_id" text null,
        "currency_code" text not null default 'CNY',
        "unit_cost" numeric(18, 4) null,
        "weighted_avg_unit_cost" numeric(18, 4) null,
        "landed_cost" numeric(18, 4) null,
        "quantity" numeric(18, 4) null,
        "cumulative_quantity" numeric(18, 4) null,
        "cumulative_cost" numeric(18, 4) null,
        "detail" jsonb null,
        "synced_at" timestamptz not null default now(),
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        constraint "erp_cost_snapshot_pkey" primary key ("id")
      );
    `)
    this.addSql(`create unique index if not exists "IDX_erp_cost_snapshot_ofbiz_id" on "erp_cost_snapshot" ("ofbiz_snapshot_id");`)
    this.addSql(`create index if not exists "IDX_erp_cost_snapshot_product" on "erp_cost_snapshot" ("product_id", "variant_id", "cost_domain");`)
    this.addSql(`create index if not exists "IDX_erp_cost_snapshot_source" on "erp_cost_snapshot" ("source_type", "source_id");`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "erp_cost_snapshot" cascade;`)
  }
}
