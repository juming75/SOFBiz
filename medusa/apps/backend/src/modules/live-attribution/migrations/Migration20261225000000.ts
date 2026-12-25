import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261225000000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "live_order_attribution" ("id" text not null, "order_id" text not null, "cart_id" text null, "live_session_id" text not null, "live_room_id" text null, "anchor_type" text not null default 'ROBOT', "status" text check ("status" in ('pending', 'synced', 'failed')) not null default 'pending', "ofbiz_order_id" text null, "ofbiz_synced_at" timestamptz null, "last_error" text null, "payload" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "live_order_attribution_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_live_order_attribution_order_id_unique" ON "live_order_attribution" ("order_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_live_order_attribution_live_session_id" ON "live_order_attribution" ("live_session_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_live_order_attribution_deleted_at" ON "live_order_attribution" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "live_order_attribution" cascade;`);
  }

}
