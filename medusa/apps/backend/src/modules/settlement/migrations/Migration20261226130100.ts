import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261226130100 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "order_store_split" add column if not exists "split_key" text null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "item_ids" jsonb null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "items_amount" numeric null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "raw_items_amount" jsonb null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "shipping_amount" numeric null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "raw_shipping_amount" jsonb null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "tax_amount" numeric null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "raw_tax_amount" jsonb null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "discount_amount" numeric null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "raw_discount_amount" jsonb null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "sync_status" text not null default 'pending';`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "channel_order_id" text null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "ofbiz_order_id" text null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "sync_error" text null;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "attempts" integer not null default 0;`);
    this.addSql(`alter table if exists "order_store_split" add column if not exists "synced_at" timestamptz null;`);

    // 历史行用 order_id/store_code 回填确定性 split_key；同一键的重复历史行保留非规范后缀，避免建唯一索引时失败且不删除数据。
    this.addSql(`
      with duplicate_rows as (
        select "id", row_number() over (partition by "order_id", "store_code" order by "created_at", "id") as "rn"
        from "order_store_split"
        where "split_key" is null
      )
      update "order_store_split" as split
      set "split_key" = case
        when duplicate_rows."rn" = 1 then split."order_id" || ':' || split."store_code"
        else split."order_id" || ':' || split."store_code" || ':dup:' || duplicate_rows."rn"
      end
      from duplicate_rows
      where split."id" = duplicate_rows."id";
    `);
    this.addSql(`alter table if exists "order_store_split" alter column "split_key" set not null;`);
    this.addSql(`create unique index if not exists "IDX_order_store_split_split_key_unique" on "order_store_split" ("split_key") where deleted_at is null;`);
    this.addSql(`create index if not exists "IDX_order_store_split_order_id" on "order_store_split" ("order_id");`);
    this.addSql(`create index if not exists "IDX_order_store_split_store_code" on "order_store_split" ("store_code");`);
    this.addSql(`create index if not exists "IDX_order_store_split_channel_order_id" on "order_store_split" ("channel_order_id");`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_order_store_split_channel_order_id";`);
    this.addSql(`drop index if exists "IDX_order_store_split_store_code";`);
    this.addSql(`drop index if exists "IDX_order_store_split_order_id";`);
    this.addSql(`drop index if exists "IDX_order_store_split_split_key_unique";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "synced_at";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "attempts";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "sync_error";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "ofbiz_order_id";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "channel_order_id";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "sync_status";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "raw_discount_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "discount_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "raw_tax_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "tax_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "raw_shipping_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "shipping_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "raw_items_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "items_amount";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "item_ids";`);
    this.addSql(`alter table if exists "order_store_split" drop column if exists "split_key";`);
  }
}
