import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * 多渠道协同（channel-hub）建表迁移：只新增本模块 7 张表与索引，
 * 不修改任何既有订单/库存/增长/结算/登录表。
 * 契约见 contracts/mappings/multi-channel.md §2。
 *
 * 说明：
 * - 所有表均带 Medusa DML 隐式维护的 created_at/updated_at/deleted_at 列；
 * - channel_stock_sync_state 的两个数量列为 Medusa bigNumber（numeric），
 *   按 Medusa 约定同时创建 raw_* jsonb 伴随列，与模型定义保持一致。
 */
export class Migration20261227120000 extends Migration {
  override async up(): Promise<void> {
    // 2.1 channel_account
    this.addSql(`
      create table if not exists "channel_account" (
        "id" text not null,
        "code" text not null,
        "name" text not null,
        "platform_type" text check ("platform_type" in ('SELF_SITE', 'PARK_PLATFORM', 'DOUYIN', 'TAOBAO', 'JD', 'GOOGLE')) not null,
        "adapter_key" text not null,
        "status" text check ("status" in ('ACTIVE', 'DISABLED')) not null default 'ACTIVE',
        "sales_channel_id" text null,
        "store_profile_id" text null,
        "ofbiz_store_id" text null,
        "ofbiz_channel_code" text null,
        "inventory_mode" text check ("inventory_mode" in ('SHARED', 'DEDICATED')) not null default 'SHARED',
        "config" jsonb null,
        "credentials_ref" text null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_account_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_account_code_unique" ON "channel_account" ("code") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_account_platform_status" ON "channel_account" ("platform_type", "status") WHERE deleted_at IS NULL;`
    )

    // 2.2 channel_listing
    this.addSql(`
      create table if not exists "channel_listing" (
        "id" text not null,
        "channel_account_id" text not null,
        "product_id" text not null,
        "variant_id" text not null,
        "ofbiz_product_id" text null,
        "external_product_id" text null,
        "external_sku" text not null,
        "category_path" text null,
        "title_override" text null,
        "description_override" text null,
        "media_override" jsonb null,
        "attribute_overrides" jsonb null,
        "price_override" jsonb null,
        "status" text check ("status" in ('DRAFT', 'READY', 'SUBMITTING', 'ONLINE', 'REJECTED', 'OFFLINE')) not null default 'DRAFT',
        "listing_version" integer not null default 1,
        "last_published_version" integer null,
        "last_error" text null,
        "external_status" jsonb null,
        "published_at" timestamptz null,
        "last_synced_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_listing_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_listing_account_variant_unique" ON "channel_listing" ("channel_account_id", "variant_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_listing_account_sku_unique" ON "channel_listing" ("channel_account_id", "external_sku") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_listing_status" ON "channel_listing" ("status") WHERE deleted_at IS NULL;`
    )

    // 2.3 channel_publish_job
    this.addSql(`
      create table if not exists "channel_publish_job" (
        "id" text not null,
        "channel_account_id" text null,
        "action" text check ("action" in ('PUBLISH', 'UPDATE', 'UNPUBLISH', 'REPUBLISH')) not null,
        "scope" text check ("scope" in ('PRODUCT', 'VARIANT', 'BATCH')) not null,
        "status" text check ("status" in ('PENDING', 'RUNNING', 'PARTIAL', 'SUCCEEDED', 'FAILED', 'CANCELLED')) not null default 'PENDING',
        "idempotency_key" text not null,
        "total_count" integer not null default 0,
        "succeeded_count" integer not null default 0,
        "failed_count" integer not null default 0,
        "requested_by" text null,
        "error_summary" text null,
        "started_at" timestamptz null,
        "finished_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_publish_job_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_publish_job_idempotency_key_unique" ON "channel_publish_job" ("idempotency_key") WHERE deleted_at IS NULL;`
    )

    // 2.4 channel_publish_task
    this.addSql(`
      create table if not exists "channel_publish_task" (
        "id" text not null,
        "job_id" text not null,
        "listing_id" text not null,
        "channel_account_id" text not null,
        "action" text check ("action" in ('PUBLISH', 'UPDATE', 'UNPUBLISH', 'REPUBLISH')) not null,
        "status" text check ("status" in ('PENDING', 'SUBMITTING', 'SUCCEEDED', 'FAILED', 'REJECTED', 'SKIPPED')) not null default 'PENDING',
        "attempt_count" integer not null default 0,
        "listing_version" integer not null,
        "idempotency_key" text not null,
        "external_task_id" text null,
        "request_payload" jsonb null,
        "response_payload" jsonb null,
        "last_error" text null,
        "next_retry_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_publish_task_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_publish_task_idempotency_key_unique" ON "channel_publish_task" ("idempotency_key") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_publish_task_job_status" ON "channel_publish_task" ("job_id", "status") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_publish_task_listing_status" ON "channel_publish_task" ("listing_id", "status") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_publish_task_status_retry" ON "channel_publish_task" ("status", "next_retry_at") WHERE deleted_at IS NULL;`
    )

    // 2.5 channel_outbox
    this.addSql(`
      create table if not exists "channel_outbox" (
        "id" text not null,
        "aggregate_type" text not null,
        "aggregate_id" text not null,
        "event_type" text not null,
        "payload" jsonb not null,
        "status" text check ("status" in ('PENDING', 'PROCESSING', 'DONE', 'FAILED', 'DEAD')) not null default 'PENDING',
        "attempts" integer not null default 0,
        "idempotency_key" text not null,
        "available_at" timestamptz not null default now(),
        "locked_at" timestamptz null,
        "processed_at" timestamptz null,
        "last_error" text null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_outbox_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_outbox_idempotency_key_unique" ON "channel_outbox" ("idempotency_key") WHERE deleted_at IS NULL;`
    )

    // 2.6 channel_webhook_inbox
    this.addSql(`
      create table if not exists "channel_webhook_inbox" (
        "id" text not null,
        "channel_code" text not null,
        "event_id" text not null,
        "event_type" text not null,
        "payload_hash" text not null,
        "signature_valid" boolean not null default false,
        "status" text check ("status" in ('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED')) not null default 'RECEIVED',
        "attempts" integer not null default 0,
        "error" text null,
        "received_at" timestamptz not null default now(),
        "processed_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_webhook_inbox_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_webhook_inbox_code_event_unique" ON "channel_webhook_inbox" ("channel_code", "event_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_channel_webhook_inbox_status" ON "channel_webhook_inbox" ("status") WHERE deleted_at IS NULL;`
    )

    // 2.7 channel_stock_sync_state
    this.addSql(`
      create table if not exists "channel_stock_sync_state" (
        "id" text not null,
        "channel_account_id" text not null,
        "variant_id" text not null,
        "last_pushed_qty" numeric null,
        "raw_last_pushed_qty" jsonb null,
        "last_pushed_version" integer not null default 0,
        "platform_reported_qty" numeric null,
        "raw_platform_reported_qty" jsonb null,
        "status" text check ("status" in ('PENDING', 'SYNCED', 'FAILED')) not null default 'PENDING',
        "last_error" text null,
        "last_pushed_at" timestamptz null,
        "last_reported_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "channel_stock_sync_state_pkey" primary key ("id")
      );
    `)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_channel_stock_sync_state_account_variant_unique" ON "channel_stock_sync_state" ("channel_account_id", "variant_id") WHERE deleted_at IS NULL;`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "channel_stock_sync_state" cascade;`)
    this.addSql(`drop table if exists "channel_webhook_inbox" cascade;`)
    this.addSql(`drop table if exists "channel_outbox" cascade;`)
    this.addSql(`drop table if exists "channel_publish_task" cascade;`)
    this.addSql(`drop table if exists "channel_publish_job" cascade;`)
    this.addSql(`drop table if exists "channel_listing" cascade;`)
    this.addSql(`drop table if exists "channel_account" cascade;`)
  }
}
