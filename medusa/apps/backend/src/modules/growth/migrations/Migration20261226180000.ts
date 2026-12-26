import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * 增长域（growth）建表迁移：只新增表/索引，不修改既有订单/售后/直播/拆单表。
 * 契约见 contracts/mappings/growth.md。
 */
export class Migration20261226180000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "growth_content" (
        "id" text not null,
        "slug" text not null,
        "type" text check ("type" in ('GUIDE', 'CASE', 'FAQ')) not null default 'GUIDE',
        "title" text not null,
        "excerpt" text null,
        "body" text not null,
        "status" text check ("status" in ('DRAFT', 'PUBLISHED')) not null default 'DRAFT',
        "seo_title" text null,
        "seo_description" text null,
        "keywords" jsonb null,
        "related_product_ids" jsonb null,
        "faq" jsonb null,
        "published_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_content_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_content_slug_unique" ON "growth_content" ("slug") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_content_status" ON "growth_content" ("status") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_content_type" ON "growth_content" ("type") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_content_published_at" ON "growth_content" ("published_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_content_deleted_at" ON "growth_content" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_rfq" (
        "id" text not null,
        "reference" text not null,
        "name" text not null,
        "phone" text null,
        "email" text null,
        "company" text null,
        "message" text not null,
        "items" jsonb null,
        "delivery_date" text null,
        "source" text check ("source" in ('product', 'content', 'clip', 'assistant', 'quote')) not null default 'quote',
        "source_ref" text null,
        "consent" boolean not null default false,
        "utm" jsonb null,
        "visitor_id" text null,
        "status" text check ("status" in ('NEW', 'CONTACTED', 'QUALIFIED', 'CLOSED')) not null default 'NEW',
        "notes" jsonb null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_rfq_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_growth_rfq_reference_unique" ON "growth_rfq" ("reference") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_rfq_status" ON "growth_rfq" ("status") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_rfq_source" ON "growth_rfq" ("source") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_rfq_created_at" ON "growth_rfq" ("created_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_rfq_deleted_at" ON "growth_rfq" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_event" (
        "id" text not null,
        "event_name" text not null,
        "visitor_id" text not null,
        "session_id" text null,
        "path" text not null,
        "referrer" text null,
        "utm_source" text null,
        "utm_medium" text null,
        "utm_campaign" text null,
        "utm_term" text null,
        "utm_content" text null,
        "object_type" text null,
        "object_id" text null,
        "metadata" jsonb null,
        "occurred_at" timestamptz not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_event_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_event_name" ON "growth_event" ("event_name") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_event_visitor_id" ON "growth_event" ("visitor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_event_occurred_at" ON "growth_event" ("occurred_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_event_deleted_at" ON "growth_event" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_clip" (
        "id" text not null,
        "live_session_id" text not null,
        "title" text not null,
        "caption" text null,
        "hashtags" jsonb null,
        "start_sec" integer not null,
        "end_sec" integer not null,
        "recording_url" text not null,
        "cover_url" text null,
        "platforms" jsonb null,
        "product_ids" jsonb null,
        "status" text check ("status" in ('DRAFT', 'PUBLISHED')) not null default 'DRAFT',
        "published_at" timestamptz null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_clip_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_clip_live_session_id" ON "growth_clip" ("live_session_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_clip_status" ON "growth_clip" ("status") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_clip_published_at" ON "growth_clip" ("published_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_clip_deleted_at" ON "growth_clip" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_assistant_conversation" (
        "id" text not null,
        "visitor_id" text not null,
        "context" jsonb null,
        "provider" text not null default 'local',
        "degraded" boolean not null default false,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_assistant_conversation_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_conversation_visitor_id" ON "growth_assistant_conversation" ("visitor_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_conversation_created_at" ON "growth_assistant_conversation" ("created_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_conversation_deleted_at" ON "growth_assistant_conversation" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      create table if not exists "growth_assistant_message" (
        "id" text not null,
        "conversation_id" text not null,
        "role" text check ("role" in ('USER', 'ASSISTANT')) not null,
        "content" text not null,
        "provider" text null,
        "model" text null,
        "latency_ms" integer null,
        "ai_generated" boolean not null default false,
        "ai_label" text null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        "deleted_at" timestamptz null,
        constraint "growth_assistant_message_pkey" primary key ("id")
      );
    `)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_message_conversation_id" ON "growth_assistant_message" ("conversation_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_message_created_at" ON "growth_assistant_message" ("created_at") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_growth_assistant_message_deleted_at" ON "growth_assistant_message" ("deleted_at") WHERE deleted_at IS NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "growth_assistant_message" cascade;`)
    this.addSql(`drop table if exists "growth_assistant_conversation" cascade;`)
    this.addSql(`drop table if exists "growth_clip" cascade;`)
    this.addSql(`drop table if exists "growth_event" cascade;`)
    this.addSql(`drop table if exists "growth_rfq" cascade;`)
    this.addSql(`drop table if exists "growth_content" cascade;`)
  }
}
