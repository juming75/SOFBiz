import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261127135539 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "order_store_split" ("id" text not null, "order_id" text not null, "store_code" text not null, "currency_code" text not null, "gross_amount" numeric not null, "commission_amount" numeric not null, "platform_funded_discount" numeric not null, "supplier_funded_discount" numeric not null, "refund_amount" numeric not null, "payable_amount" numeric not null, "status" text not null default 'pending', "metadata" jsonb null, "raw_gross_amount" jsonb not null, "raw_commission_amount" jsonb not null, "raw_platform_funded_discount" jsonb not null, "raw_supplier_funded_discount" jsonb not null, "raw_refund_amount" jsonb not null, "raw_payable_amount" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "order_store_split_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_order_store_split_deleted_at" ON "order_store_split" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "settlement_statement" ("id" text not null, "store_code" text not null, "period_start" timestamptz not null, "period_end" timestamptz not null, "currency_code" text not null, "gross_amount" numeric not null, "commission_amount" numeric not null, "refund_amount" numeric not null, "payable_amount" numeric not null, "status" text not null default 'draft', "metadata" jsonb null, "raw_gross_amount" jsonb not null, "raw_commission_amount" jsonb not null, "raw_refund_amount" jsonb not null, "raw_payable_amount" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "settlement_statement_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_settlement_statement_deleted_at" ON "settlement_statement" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "order_store_split" cascade;`);

    this.addSql(`drop table if exists "settlement_statement" cascade;`);
  }

}
