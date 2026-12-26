import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261226000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "erp_order_sync" (
        "id" text not null,
        "order_id" text not null,
        "channel_order_id" text not null,
        "ofbiz_order_id" text null,
        "status" text check ("status" in ('pending', 'synced', 'failed')) not null default 'pending',
        "attempts" integer not null default 0,
        "idempotency_key" text not null,
        "last_error" text null,
        "response" jsonb null,
        "synced_at" timestamptz null,
        "next_retry_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "erp_order_sync_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_erp_order_sync_order_id_unique" ON "erp_order_sync" ("order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_erp_order_sync_idempotency_unique" ON "erp_order_sync" ("idempotency_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_order_sync_channel_order_id" ON "erp_order_sync" ("channel_order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_order_sync_status" ON "erp_order_sync" ("status") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "erp_after_sales_case" (
        "id" text not null,
        "order_id" text not null,
        "channel_order_id" text not null,
        "type" text check ("type" in ('return', 'refund', 'exchange', 'quality_dispute')) not null,
        "status" text check ("status" in ('submitted', 'pushed', 'accepted', 'received', 'refunded', 'rejected', 'cancelled', 'failed')) not null default 'submitted',
        "reason_code" text null,
        "reason" text null,
        "description" text null,
        "items" jsonb not null default '[]'::jsonb,
        "requested_amount" text null,
        "currency_code" text not null default 'CNY',
        "customer_id" text null,
        "customer_email" text null,
        "ofbiz_doc_id" text null,
        "ofbiz_return_id" text null,
        "ofbiz_dispute_id" text null,
        "idempotency_key" text not null,
        "sync_status" text check ("sync_status" in ('pending', 'synced', 'failed')) not null default 'pending',
        "attempts" integer not null default 0,
        "last_error" text null,
        "last_event_id" text null,
        "last_event_at" timestamptz null,
        "payload" jsonb null,
        "synced_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "erp_after_sales_case_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_erp_after_sales_idempotency_unique" ON "erp_after_sales_case" ("idempotency_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_after_sales_order_id" ON "erp_after_sales_case" ("order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_after_sales_channel_order_id" ON "erp_after_sales_case" ("channel_order_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_after_sales_sync_status" ON "erp_after_sales_case" ("sync_status") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "erp_reconciliation_report" (
        "id" text not null,
        "report_key" text not null,
        "report_date" text not null,
        "window_start" timestamptz not null,
        "window_end" timestamptz not null,
        "scope" text not null default 'daily',
        "status" text check ("status" in ('zero_diff', 'has_diff', 'incomplete')) not null default 'incomplete',
        "issue_count" integer not null default 0,
        "totals" jsonb not null default '{}'::jsonb,
        "summary" jsonb not null default '{}'::jsonb,
        "issues" jsonb not null default '[]'::jsonb,
        "generated_at" timestamptz not null default now(),
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "erp_reconciliation_report_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_erp_reconciliation_report_key_unique" ON "erp_reconciliation_report" ("report_key") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_reconciliation_report_date" ON "erp_reconciliation_report" ("report_date") WHERE deleted_at IS NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "erp_reconciliation_report" cascade;`)
    this.addSql(`drop table if exists "erp_after_sales_case" cascade;`)
    this.addSql(`drop table if exists "erp_order_sync" cascade;`)
  }
}
