import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * R1 行级 scope 隔离（seller-data Task 10 评审遗留 P1）：
 * 给归因/增长行为表补 scope_id，历史行回填 'default'，并把租户内幂等唯一索引
 * 升级为 (scope_id, natural_key) 复合唯一；查询热路径建 scope 前缀复合索引。
 *
 * 只增列/索引，不删除既有业务数据；growth_metric_threshold 已在 20261227150000
 * 迁移中带 scope_id，不在本迁移范围。
 */
const SCOPED_TABLES = [
  "growth_event",
  "growth_rfq",
  "growth_touch",
  "growth_identity_link",
  "growth_conversion",
  "growth_traffic_observation",
] as const

export class Migration20261228100000 extends Migration {
  override async up(): Promise<void> {
    for (const table of SCOPED_TABLES) {
      this.addSql(
        `alter table if exists "${table}" add column if not exists "scope_id" text not null default 'default';`
      )
    }

    // 租户内幂等：dedupe/idempotency 键的唯一约束从全局升级为 scope 内唯一。
    this.addSql(`drop index if exists "IDX_growth_touch_dedupe_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_growth_touch_dedupe_key_unique"
       ON "growth_touch" ("scope_id", "dedupe_key") WHERE deleted_at IS NULL;`
    )

    this.addSql(`drop index if exists "IDX_growth_identity_link_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_growth_identity_link_key_unique"
       ON "growth_identity_link" ("scope_id", "idempotency_key") WHERE deleted_at IS NULL;`
    )

    this.addSql(`drop index if exists "IDX_growth_traffic_observation_dedupe_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_growth_traffic_observation_dedupe_key_unique"
       ON "growth_traffic_observation" ("scope_id", "dedupe_key") WHERE deleted_at IS NULL;`
    )

    // growth_conversion.order_id 保持全局唯一（Medusa 订单 ID 全局唯一，且订单同步按 order_id 回填）。
    // 热路径：管理端按 scope + 时间窗口读取。
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_event_scope_occurred"
       ON "growth_event" ("scope_id", "occurred_at" DESC) WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_rfq_scope_created"
       ON "growth_rfq" ("scope_id", "created_at" DESC) WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_touch_scope_occurred"
       ON "growth_touch" ("scope_id", "occurred_at" DESC) WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_identity_link_scope_linked"
       ON "growth_identity_link" ("scope_id", "linked_at" DESC) WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_conversion_scope_occurred"
       ON "growth_conversion" ("scope_id", "occurred_at" DESC) WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_growth_traffic_observation_scope_date"
       ON "growth_traffic_observation" ("scope_id", "metric_date" DESC) WHERE deleted_at IS NULL;`
    )
  }

  override async down(): Promise<void> {
    // 先删依赖 scope_id 的复合索引，再恢复旧的单列唯一索引，最后删列。
    this.addSql(`drop index if exists "IDX_growth_traffic_observation_scope_date";`)
    this.addSql(`drop index if exists "IDX_growth_conversion_scope_occurred";`)
    this.addSql(`drop index if exists "IDX_growth_identity_link_scope_linked";`)
    this.addSql(`drop index if exists "IDX_growth_touch_scope_occurred";`)
    this.addSql(`drop index if exists "IDX_growth_rfq_scope_created";`)
    this.addSql(`drop index if exists "IDX_growth_event_scope_occurred";`)

    this.addSql(`drop index if exists "IDX_growth_traffic_observation_dedupe_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_traffic_observation_dedupe_key_unique"
       ON "growth_traffic_observation" ("dedupe_key") WHERE deleted_at IS NULL;`
    )
    this.addSql(`drop index if exists "IDX_growth_identity_link_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_identity_link_key_unique"
       ON "growth_identity_link" ("idempotency_key") WHERE deleted_at IS NULL;`
    )
    this.addSql(`drop index if exists "IDX_growth_touch_dedupe_key_unique";`)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_touch_dedupe_key_unique"
       ON "growth_touch" ("dedupe_key") WHERE deleted_at IS NULL;`
    )

    for (const table of SCOPED_TABLES) {
      this.addSql(`alter table if exists "${table}" drop column if exists "scope_id";`)
    }
  }
}
