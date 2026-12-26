import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261226160500 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "settlement_statement" drop constraint if exists "settlement_statement_statement_key_unique";`);

    // 先以可空列加入 statement_key，兼容已有历史行；回填后再收紧 NOT NULL。
    this.addSql(`alter table if exists "settlement_statement" add column if not exists "statement_key" text null;`);
    this.addSql(`alter table if exists "settlement_statement" add column if not exists "source_split_ids" jsonb null, add column if not exists "line_count" integer not null default 0, add column if not exists "order_count" integer not null default 0, add column if not exists "version" integer not null default 1, add column if not exists "snapshot" jsonb null, add column if not exists "created_by" text null, add column if not exists "confirmed_by" text null, add column if not exists "confirmed_at" timestamptz null;`);

    // 历史行使用主键生成确定性遗留键；id 非空且唯一，因此不会产生重复键。
    this.addSql(`update "settlement_statement" set "statement_key" = 'stl_legacy_' || "id" where "statement_key" is null;`);
    this.addSql(`alter table if exists "settlement_statement" alter column "statement_key" set not null;`);

    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_settlement_statement_statement_key_unique" ON "settlement_statement" ("statement_key") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_settlement_statement_store_code" ON "settlement_statement" ("store_code") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "idx_stl_scope_period" ON "settlement_statement" ("store_code", "currency_code", "status", "period_start", "period_end") WHERE deleted_at IS NULL;`);

    // 数据库层兜底：同店铺、同币种的 confirmed 半开周期不能重叠，防止并发确认绕过应用预检。
    this.addSql(`create extension if not exists btree_gist;`);
    this.addSql(`
      do $$
      begin
        if exists (
          select 1
          from "settlement_statement" a
          join "settlement_statement" b
            on a."store_code" = b."store_code"
           and a."currency_code" = b."currency_code"
           and a."id" < b."id"
           and tstzrange(a."period_start", a."period_end", '[)') && tstzrange(b."period_start", b."period_end", '[)')
          where a."status" = 'confirmed'
            and b."status" = 'confirmed'
            and a."deleted_at" is null
            and b."deleted_at" is null
        ) then
          raise exception 'Cannot create excl_stl_confirmed_period: overlapping confirmed settlement statements exist; reconcile or void duplicates before migration';
        end if;
      end $$;
    `);
    this.addSql(`alter table "settlement_statement" drop constraint if exists "excl_stl_confirmed_period";`);
    this.addSql(`alter table "settlement_statement" add constraint "excl_stl_confirmed_period" exclude using gist ("store_code" with =, "currency_code" with =, tstzrange("period_start", "period_end", '[)') with &&) where ("status" = 'confirmed' and "deleted_at" is null);`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "settlement_statement" drop constraint if exists "excl_stl_confirmed_period";`);
    this.addSql(`drop index if exists "IDX_settlement_statement_statement_key_unique";`);
    this.addSql(`drop index if exists "IDX_settlement_statement_store_code";`);
    this.addSql(`drop index if exists "idx_stl_scope_period";`);
    this.addSql(`alter table if exists "settlement_statement" drop column if exists "statement_key", drop column if exists "source_split_ids", drop column if exists "line_count", drop column if exists "order_count", drop column if exists "version", drop column if exists "snapshot", drop column if exists "created_by", drop column if exists "confirmed_by", drop column if exists "confirmed_at";`);
  }
}
