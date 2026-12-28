import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * 卖家数据决策层（P0 归因与指标语义层）建表迁移：只新增表/索引，
 * 不修改既有 growth/订单/售后/直播/拆单表。契约见 contracts/mappings/seller-data.md。
 */
export class Migration20261227150000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "growth_touch" (
        "id" text not null,
        "visitor_id" text not null,
        "session_id" text null,
        "landing_path" text not null,
        "referrer" text null,
        "utm_source" text null,
        "utm_medium" text null,
        "utm_campaign" text null,
        "utm_term" text null,
        "utm_content" text null,
        "click_id_type" text null,
        "click_id_value" text null,
        "consent" boolean not null default true,
        "dedupe_key" text not null,
        "occurred_at" timestamptz not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_touch_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_touch_dedupe_key_unique" ON "growth_touch" ("dedupe_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_touch_visitor_id" ON "growth_touch" ("visitor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_touch_occurred_at" ON "growth_touch" ("occurred_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_touch_deleted_at" ON "growth_touch" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_identity_link" (
        "id" text not null,
        "visitor_id" text null,
        "customer_id" text null,
        "order_id" text null,
        "channel_order_id" text null,
        "ofbiz_order_id" text null,
        "link_type" text check ("link_type" in ('LOGIN', 'ORDER')) not null,
        "source" text null,
        "idempotency_key" text not null,
        "linked_at" timestamptz not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_identity_link_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_identity_link_key_unique" ON "growth_identity_link" ("idempotency_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_visitor_id" ON "growth_identity_link" ("visitor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_customer_id" ON "growth_identity_link" ("customer_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_order_id" ON "growth_identity_link" ("order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_channel_order_id" ON "growth_identity_link" ("channel_order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_ofbiz_order_id" ON "growth_identity_link" ("ofbiz_order_id") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_conversion" (
        "id" text not null,
        "order_id" text not null,
        "visitor_id" text null,
        "customer_id" text null,
        "channel_order_id" text null,
        "ofbiz_order_id" text null,
        "amount" text not null,
        "currency_code" text not null,
        "item_count" integer not null default 0,
        "status" text not null default 'PLACED',
        "refund_amount" text null,
        "attribution_source" text null,
        "first_touch_id" text null,
        "last_touch_id" text null,
        "occurred_at" timestamptz not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_conversion_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_conversion_order_id_unique" ON "growth_conversion" ("order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_visitor_id" ON "growth_conversion" ("visitor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_customer_id" ON "growth_conversion" ("customer_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_channel_order_id" ON "growth_conversion" ("channel_order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_occurred_at" ON "growth_conversion" ("occurred_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_deleted_at" ON "growth_conversion" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_metric_threshold" (
        "id" text not null,
        "scope_type" text not null default 'seller',
        "scope_id" text not null,
        "metric_key" text not null,
        "threshold_value" text not null,
        "target_value" text null,
        "enabled" boolean not null default true,
        "updated_by" text null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_metric_threshold_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_metric_threshold_scope_metric_unique" ON "growth_metric_threshold" ("scope_type", "scope_id", "metric_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_metric_threshold_metric_key" ON "growth_metric_threshold" ("metric_key") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_traffic_observation" (
        "id" text not null,
        "provider" text not null,
        "data_origin" text check ("data_origin" in ('fixture', 'live')) not null,
        "metric_date" timestamptz not null,
        "channel" text null,
        "campaign" text null,
        "sessions" integer null,
        "users" integer null,
        "conversions" integer null,
        "spend_amount" text null,
        "currency_code" text null,
        "impressions" integer null,
        "clicks" integer null,
        "dedupe_key" text not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_traffic_observation_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_traffic_observation_dedupe_key_unique" ON "growth_traffic_observation" ("dedupe_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_traffic_observation_provider" ON "growth_traffic_observation" ("provider") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_traffic_observation_metric_date" ON "growth_traffic_observation" ("metric_date") WHERE deleted_at IS NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "growth_traffic_observation" cascade;`)
    this.addSql(`drop table if exists "growth_metric_threshold" cascade;`)
    this.addSql(`drop table if exists "growth_conversion" cascade;`)
    this.addSql(`drop table if exists "growth_identity_link" cascade;`)
    this.addSql(`drop table if exists "growth_touch" cascade;`)
  }
}
