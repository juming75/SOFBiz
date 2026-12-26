#!/usr/bin/env node
/**
 * M3-S1 店铺周期结算单冒烟。
 *
 * 安全边界：
 * - 不读取 .env、不内置管理员凭据；
 * - SMOKE_ALLOW_WRITES != 1 时只输出 dry-run，不发任何写请求；
 * - 完整写模式必须提供 MEDUSA_DATABASE_URL，脚本使用明确 smoke ID 创建/清理合成 CNY 拆单，
 *   不修改既有 M3-A EUR 数据；未提供时以退出码 2 中止，避免产生不可重复的数据依赖；
 * - 本脚本只验证 Medusa 结算单闭环，不声称创建 OFBiz AP Invoice/Payment。
 */
"use strict"

const path = require("path")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const MEDUSA_BASE = trimSlash(process.env.MEDUSA_BASE_URL || process.env.SMOKE_MEDUSA_BASE || "http://127.0.0.1:9001")
const ADMIN_EMAIL = process.env.MEDUSA_ADMIN_EMAIL || ""
const ADMIN_PASSWORD = process.env.MEDUSA_ADMIN_PASSWORD || ""
const DATABASE_URL = process.env.MEDUSA_DATABASE_URL || process.env.DATABASE_URL || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const CLEANUP = process.env.SMOKE_CLEANUP === "1"

const POS_SPLIT_ID = "stl_smoke_ci_pos_split"
const NEG_SPLIT_ID = "stl_smoke_ci_neg_split"
const POS_REFUND_ID = "stl_smoke_ci_pos_refund"
const checks = []

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "")
}

function record(name, state, detail = "") {
  const normalizedState = state === true ? "PASS" : state === false ? "FAIL" : state
  checks.push({ name, state: normalizedState, detail })
  console.log(`${normalizedState} | ${name} | ${detail}`)
}
const pass = (name, detail) => record(name, "PASS", detail)
const fail = (name, detail) => record(name, "FAIL", detail)
const skip = (name, detail) => record(name, "SKIPPED", detail)

function clip(value, max = 360) {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  const redacted = String(text || "")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED_JWT]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replace(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi, "postgres://[REDACTED]@")
  return redacted.length > max ? `${redacted.slice(0, max)}...` : redacted
}

async function jfetch(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 30000)
  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    const text = await response.text()
    let body
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

function summary(extra = {}) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0 }
  for (const item of checks) counts[item.state] = (counts[item.state] || 0) + 1
  return { suite: "platform-m3-settlement-smoke", mode: ALLOW_WRITES ? "write" : "dry-run", counts, ...extra }
}

function finish(extra, code) {
  console.log(`M3_SETTLEMENT_SMOKE_SUMMARY ${JSON.stringify(summary(extra))}`)
  process.exit(code)
}

function minuteWindow(isoString) {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) throw new Error(`invalid order timestamp: ${isoString}`)
  const start = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    0,
    0
  )
  return {
    period_start: new Date(start).toISOString(),
    period_end: new Date(start + 60_000).toISOString(),
  }
}

async function openDatabase() {
  if (!DATABASE_URL) return null
  const pgPath = path.join(REPO_ROOT, "medusa", "node_modules", "pg")
  const { Client } = require(pgPath)
  const client = new Client({ connectionString: DATABASE_URL })
  await client.connect()
  return client
}

async function cleanupSmokeData(db) {
  await db.query(`
    delete from settlement_statement
    where source_split_ids::text like '%stl\\_smoke\\_%'
  `)
  await db.query(`
    delete from order_store_split
    where id like 'stl\\_smoke\\_%'
  `)
  await db.query(`
    delete from erp_after_sales_case
    where id like 'stl\\_smoke\\_%' or idempotency_key like 'stl\\_smoke\\_%'
  `)
}

async function setupFixtures(db) {
  if (!db) return null

  await cleanupSmokeData(db)

  const orders = await db.query(`
    select newer.id as new_order_id, newer.created_at as new_order_created_at,
           older.id as old_order_id, older.created_at as old_order_created_at
    from (
      select id, created_at
      from "order"
      where deleted_at is null
      order by created_at desc
      limit 1
    ) newer
    cross join lateral (
      select id, created_at
      from "order"
      where deleted_at is null
        and created_at <= newer.created_at - interval '60 seconds'
      order by created_at desc
      limit 1
    ) older
  `)
  const pair = orders.rows[0]
  if (!pair?.new_order_id || !pair?.old_order_id) {
    throw new Error("need at least two orders separated by 60 seconds for deterministic smoke windows")
  }

  await db.query(`
    delete from settlement_statement
    where source_split_ids ? $1 or source_split_ids ? $2
  `, [POS_SPLIT_ID, NEG_SPLIT_ID])

  const windows = {
    positive: minuteWindow(pair.old_order_created_at),
    negative: minuteWindow(pair.new_order_created_at),
  }

  async function upsertSplit({ id, orderId, createdAt, gross, payable, channelOrderId, ofbizOrderId, splitKey, negative }) {
    const raw = (value) => JSON.stringify({ value, precision: 20 })
    await db.query(`
      insert into order_store_split (
        id, order_id, store_code, currency_code,
        gross_amount, commission_amount, platform_funded_discount, supplier_funded_discount, refund_amount, payable_amount,
        status, metadata,
        raw_gross_amount, raw_commission_amount, raw_platform_funded_discount, raw_supplier_funded_discount,
        raw_refund_amount, raw_payable_amount,
        created_at, updated_at, split_key, item_ids,
        sync_status, channel_order_id, ofbiz_order_id, attempts, synced_at
      ) values (
        $1, $2, 'default', 'CNY',
        $3::numeric, 0, 0, 0, 0, $4::numeric,
        'pending', $5::jsonb,
        $6::jsonb, $7::jsonb, $7::jsonb, $7::jsonb, $7::jsonb, $8::jsonb,
        $9::timestamptz, $9::timestamptz, $10, '[]'::jsonb,
        'synced', $11, $12, 1, $9::timestamptz
      )
      on conflict (id) do update set
        order_id = excluded.order_id,
        currency_code = 'CNY',
        gross_amount = excluded.gross_amount,
        payable_amount = excluded.payable_amount,
        sync_status = 'synced',
        channel_order_id = excluded.channel_order_id,
        ofbiz_order_id = excluded.ofbiz_order_id,
        deleted_at = null,
        updated_at = now()
    `, [
      id,
      orderId,
      gross,
      payable,
      JSON.stringify({ smoke: "platform-m3-settlement", negative: Boolean(negative) }),
      raw(gross),
      raw("0"),
      raw(payable),
      createdAt,
      splitKey,
      channelOrderId,
      ofbizOrderId,
    ])
  }

  await upsertSplit({
    id: POS_SPLIT_ID,
    orderId: pair.old_order_id,
    createdAt: pair.old_order_created_at,
    gross: "100.00",
    payable: "100.00",
    channelOrderId: "STL-SMOKE-CI-POS-CH",
    ofbizOrderId: "STL-SMOKE-CI-POS-ERP",
    splitKey: "stl-smoke-ci-pos:default",
    negative: false,
  })
  await upsertSplit({
    id: NEG_SPLIT_ID,
    orderId: pair.new_order_id,
    createdAt: pair.new_order_created_at,
    gross: "88.00",
    payable: "-1.23",
    channelOrderId: "STL-SMOKE-CI-NEG-CH",
    ofbizOrderId: "STL-SMOKE-CI-NEG-ERP",
    splitKey: "stl-smoke-ci-neg:default",
    negative: true,
  })

  await db.query(`
    insert into erp_after_sales_case (
      id, order_id, channel_order_id, type, status,
      requested_amount, currency_code, idempotency_key, sync_status,
      created_at, updated_at
    ) values (
      $1, $2, $3, 'refund', 'refunded',
      '5.00', 'CNY', $4, 'synced',
      $5::timestamptz, $5::timestamptz
    )
    on conflict (id) do update set
      order_id = excluded.order_id,
      status = 'refunded',
      requested_amount = excluded.requested_amount,
      currency_code = 'CNY',
      idempotency_key = excluded.idempotency_key,
      sync_status = 'synced',
      deleted_at = null,
      updated_at = now()
  `, [
    POS_REFUND_ID,
    pair.old_order_id,
    "STL-SMOKE-CI-POS-REFUND-CH",
    POS_REFUND_ID,
    pair.old_order_created_at,
  ])

  return { ...pair, windows }
}

async function cleanupFixtures(db) {
  if (!db || !CLEANUP) return
  await cleanupSmokeData(db)
}

async function main() {
  console.log(`M3-S1 settlement smoke base=${MEDUSA_BASE} writes=${ALLOW_WRITES ? 1 : 0} database=${DATABASE_URL ? "provided" : "absent"}`)

  if (!ALLOW_WRITES) {
    for (const name of [
      "Admin 鉴权与列表",
      "非法期间/未知店铺/404",
      "生成与幂等",
      "草稿重算与乐观锁",
      "确认与重复确认幂等",
      "重叠 confirmed 期间 40905",
      "负应付显式确认 42216",
      "审计留痕",
    ]) {
      skip(name, "SMOKE_ALLOW_WRITES != 1")
    }
    finish({ dryRun: true }, 0)
    return
  }

  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error("缺少 MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD；脚本不内置凭据。")
    finish({ aborted: "missing-credentials" }, 2)
    return
  }

  if (!DATABASE_URL) {
    console.error("完整写型冒烟需要 MEDUSA_DATABASE_URL，用于隔离创建和清理 stl_smoke_ 合成夹具。")
    finish({ aborted: "missing-database-url" }, 2)
    return
  }

  let db = null
  let fixture = null
  let token = null
  const createdIds = []

  try {
    const health = await jfetch(`${MEDUSA_BASE}/health`)
    record("Medusa /health", health.status === 200, `HTTP ${health.status}`)

    for (const [method, path, body] of [
      ["GET", "/admin/erp/settlements?limit=1", undefined],
      ["POST", "/admin/erp/settlements/generate", { store_code: "default", period_start: "2026-01-01T00:00:00Z", period_end: "2026-01-02T00:00:00Z" }],
    ]) {
      const unauth = await jfetch(`${MEDUSA_BASE}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      record(`未认证 ${method} ${path.split("?")[0]}`, [401, 403].includes(unauth.status), `HTTP ${unauth.status}`)
    }

    const login = await jfetch(`${MEDUSA_BASE}/auth/user/emailpass`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    })
    token = login.body?.token || null
    record("Admin 登录", Boolean(token), `HTTP ${login.status}`)
    if (!token) finish({ aborted: "admin-login" }, 1)
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" }

    const list = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements?limit=10`, { headers: auth })
    record("结算单列表", list.status === 200 && Array.isArray(list.body?.items), `HTTP ${list.status} count=${list.body?.count}`)

    const invalidPeriod = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "default", period_start: "2026-02-02T00:00:00Z", period_end: "2026-02-01T00:00:00Z" }),
    })
    record("非法期间返回 42216", invalidPeriod.status === 422 && invalidPeriod.body?.code === 42216, `HTTP ${invalidPeriod.status} code=${invalidPeriod.body?.code}`)

    const unknownStore = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "not-a-store", period_start: "2026-02-01T00:00:00Z", period_end: "2026-02-02T00:00:00Z" }),
    })
    record("未知店铺返回 42216", unknownStore.status === 422 && unknownStore.body?.code === 42216, `HTTP ${unknownStore.status} code=${unknownStore.body?.code}`)

    const missing = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/40410-smoke-missing`, { headers: auth })
    record("未知结算单返回 40410", missing.status === 404 && missing.body?.code === 40410, `HTTP ${missing.status} code=${missing.body?.code}`)

    try {
      db = await openDatabase()
      fixture = await setupFixtures(db)
      pass("数据库合成 CNY 拆单与退款准备", `positive=${POS_SPLIT_ID} negative=${NEG_SPLIT_ID} refund=${POS_REFUND_ID}`)
    } catch (error) {
      record("数据库合成 CNY 拆单准备", "FAIL", clip(error?.message || error))
      finish({ aborted: "fixture-setup", databaseRequiredForFullSmoke: true }, 1)
      return
    }

    const posWindow = fixture.windows.positive
    const first = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "default", currency_code: "CNY", ...posWindow }),
    })
    const posId = first.body?.statement?.id
    if (posId) createdIds.push(posId)
    const posSnapshot = first.body?.statement?.snapshot
    record(
      "正向草稿生成并包含合成拆单",
      first.status === 201 && first.body?.created === true && first.body?.statement?.version === 1 &&
        posSnapshot?.counts?.included_split_count >= 1 &&
        posSnapshot?.included_splits?.some((item) => item.split_id === POS_SPLIT_ID) &&
        posSnapshot?.included_refunds?.some((item) => item.after_sales_id === POS_REFUND_ID) &&
        posSnapshot?.totals?.refund_minor === "500" &&
        posSnapshot?.totals?.payable_minor === "9500" &&
        posSnapshot?.totals?.currency_code === "CNY",
      `HTTP ${first.status} id=${posId} included=${posSnapshot?.counts?.included_split_count} refunds=${posSnapshot?.counts?.included_refund_count} payable=${posSnapshot?.totals?.payable_minor}`
    )

    const idempotent = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "default", currency_code: "CNY", ...posWindow }),
    })
    record("同账期生成幂等", idempotent.status === 200 && idempotent.body?.reused === true && idempotent.body?.statement?.id === posId, `HTTP ${idempotent.status}`)

    const regenerated = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "default", currency_code: "CNY", ...posWindow, regenerate: true }),
    })
    record("草稿重算保持 ID 且版本递增", regenerated.status === 200 && regenerated.body?.regenerated === true && regenerated.body?.statement?.id === posId && regenerated.body?.statement?.version === 2, `version=${regenerated.body?.statement?.version}`)

    const detail = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${posId}`, { headers: auth })
    record("结算详情包含 m3-s1-v1 快照", detail.status === 200 && detail.body?.settlement?.snapshot?.schema_version === "m3-s1-v1", `HTTP ${detail.status}`)

    const malformedVersion = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${posId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ expected_version: "not-an-integer" }),
    })
    record("非法 expected_version 返回 42216", malformedVersion.status === 422 && malformedVersion.body?.code === 42216, `HTTP ${malformedVersion.status}`)

    const wrongVersion = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${posId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ expected_version: 999 }),
    })
    record("错误乐观锁版本返回 40904", wrongVersion.status === 409 && wrongVersion.body?.code === 40904, `HTTP ${wrongVersion.status} reason=${wrongVersion.body?.details?.reason}`)

    const confirmed = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${posId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ expected_version: 2 }),
    })
    record("正向结算确认成功", confirmed.status === 200 && confirmed.body?.confirmed === true && confirmed.body?.statement?.status === "confirmed" && confirmed.body?.statement?.version === 3, `HTTP ${confirmed.status} version=${confirmed.body?.statement?.version}`)

    const repeated = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${posId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    record("重复确认幂等", repeated.status === 200 && repeated.body?.reused === true && repeated.body?.statement?.id === posId, `HTTP ${repeated.status}`)

    const overlap = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        store_code: "default",
        currency_code: "CNY",
        period_start: posWindow.period_start,
        period_end: new Date(new Date(posWindow.period_end).getTime() + 60_000).toISOString(),
      }),
    })
    const overlapId = overlap.body?.statement?.id
    if (overlapId) createdIds.push(overlapId)
    const overlapConfirm = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${overlapId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    record("重叠 confirmed 期间返回 40905", overlapConfirm.status === 409 && overlapConfirm.body?.code === 40905, `HTTP ${overlapConfirm.status} id=${overlapId}`)

    const negWindow = fixture.windows.negative
    const negative = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/generate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ store_code: "default", currency_code: "CNY", ...negWindow }),
    })
    const negId = negative.body?.statement?.id
    if (negId) createdIds.push(negId)
    const negSnapshot = negative.body?.statement?.snapshot
    record(
      "负应付草稿生成并带警告",
      negative.status === 201 && negative.body?.statement?.status === "draft" &&
        negSnapshot?.included_splits?.some((item) => item.split_id === NEG_SPLIT_ID) &&
        negSnapshot?.totals?.payable_minor === "-123" &&
        (negSnapshot?.warnings || []).some((item) => item.reason_code === "negative_payable"),
      `HTTP ${negative.status} id=${negId} payable=${negSnapshot?.totals?.payable_minor}`
    )

    const negNoAck = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${negId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    record("负应付未显式确认返回 42216", negNoAck.status === 422 && negNoAck.body?.code === 42216, `HTTP ${negNoAck.status}`)

    const negConfirmed = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements/${negId}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ expected_version: 1, acknowledge_negative: true }),
    })
    record("负应付显式确认后成功", negConfirmed.status === 200 && negConfirmed.body?.statement?.status === "confirmed" && negConfirmed.body?.statement?.version === 2, `HTTP ${negConfirmed.status}`)

    for (const [action, targetId] of [
      ["settlement.generate", posId],
      ["settlement.regenerate", posId],
      ["settlement.confirm", posId],
      ["settlement.confirm", negId],
    ]) {
      const audit = await jfetch(`${MEDUSA_BASE}/admin/erp/audit-logs?action=${encodeURIComponent(action)}&target_id=${encodeURIComponent(targetId)}&limit=20`, { headers: auth })
      const items = Array.isArray(audit.body?.items) ? audit.body.items : []
      record(`审计 ${action} target=${targetId}`, audit.status === 200 && items.some((item) => item.action === action && item.target_id === targetId), `HTTP ${audit.status} rows=${items.length}`)
    }

    const filtered = await jfetch(`${MEDUSA_BASE}/admin/erp/settlements?store_code=default&status=confirmed&currency_code=CNY&limit=100`, { headers: auth })
    record("已确认列表筛选", filtered.status === 200 && filtered.body?.items?.some((item) => item.id === posId) && filtered.body?.items?.some((item) => item.id === negId), `count=${filtered.body?.count}`)

    await cleanupFixtures(db)
    const failed = checks.filter((item) => item.state === "FAIL").length
    finish({ createdIds, cleaned: CLEANUP, database: Boolean(db) }, failed ? 1 : 0)
  } catch (error) {
    console.error("SMOKE_FATAL", clip(error?.stack || error))
    try { await cleanupFixtures(db) } catch {}
    finish({ aborted: "exception", createdIds }, 1)
  } finally {
    if (db) await db.end().catch(() => {})
  }
}

main()
