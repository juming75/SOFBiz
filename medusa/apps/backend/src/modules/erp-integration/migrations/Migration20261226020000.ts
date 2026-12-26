import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261226020000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "erp_admin_audit_log" (
        "id" text not null,
        "actor_id" text not null,
        "actor_email" text null,
        "action" text not null,
        "target_type" text not null,
        "target_id" text null,
        "request_id" text null,
        "result" text not null default 'success',
        "status_code" integer not null default 200,
        "detail" jsonb null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "erp_admin_audit_log_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_admin_audit_log_actor_id" ON "erp_admin_audit_log" ("actor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_admin_audit_log_action" ON "erp_admin_audit_log" ("action") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_erp_admin_audit_log_target" ON "erp_admin_audit_log" ("target_type", "target_id") WHERE deleted_at IS NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "erp_admin_audit_log" cascade;`)
  }
}
