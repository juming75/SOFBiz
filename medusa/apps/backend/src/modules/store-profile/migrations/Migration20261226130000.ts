import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261226130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "store_profile" add column if not exists "ofbiz_store_id" text null;`);
    this.addSql(`alter table if exists "store_profile" add column if not exists "currency_code" text null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "store_profile" drop column if exists "currency_code";`);
    this.addSql(`alter table if exists "store_profile" drop column if exists "ofbiz_store_id";`);
  }
}
