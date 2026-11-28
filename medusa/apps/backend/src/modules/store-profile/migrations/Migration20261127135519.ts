import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261127135519 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "store_profile" drop constraint if exists "store_profile_code_unique";`);
    this.addSql(`create table if not exists "store_profile" ("id" text not null, "code" text not null, "name" text not null, "ofbiz_party_id" text null, "ofbiz_facility_id" text null, "sales_channel_id" text null, "status" text not null default 'active', "metadata" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "store_profile_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_store_profile_code_unique" ON "store_profile" ("code") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_store_profile_deleted_at" ON "store_profile" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "store_profile" cascade;`);
  }

}
