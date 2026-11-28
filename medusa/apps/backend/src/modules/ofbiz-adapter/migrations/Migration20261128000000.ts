import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261128000000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "ofbiz_order_status_event" ("id" text not null, "channel_order_id" text not null, "ofbiz_order_id" text not null, "status" text not null, "occurred_at" timestamptz not null, "payload" jsonb not null, "received_at" timestamptz not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "ofbiz_order_status_event_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ofbiz_order_status_event_deleted_at" ON "ofbiz_order_status_event" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_ofbiz_order_status_event_channel_order_id" ON "ofbiz_order_status_event" ("channel_order_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "ofbiz_order_status_event" cascade;`);
  }

}
