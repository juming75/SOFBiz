#!/usr/bin/env node
/**
 * 统一登录 Phase 3 多角色并发与审计容量压测（仅本地/测试环境）。
 *
 * 覆盖：
 *  - 直连 Medusa 库创建临时 auth_identity/provider_identity（FACTORY/MERCHANT/BUYER/缺失角色/非法角色），
 *    用 JWT_SECRET 签发仅测试用 Bearer Token，并发调用真实 /admin/* 接口；
 *  - 校验允许角色 200、拒绝角色 403/40303（含写接口 POST /admin/channels 被守卫拦截且不落库）；
 *  - 校验每次拒绝都写入 erp_admin_audit_log(action=authz.deny)，并发下审计零丢失；
 *  - 并发调用 OFBiz /rest/carpai/auth/unified-login（未知账号失败）校验认证审计容量与 total 增量；
 *  - finally 清理临时 auth_identity/provider_identity，审计日志保留供抽样（合成 actor 前缀 load_user_）。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   MEDUSA_DATABASE_URL / DATABASE_URL
 *   MEDUSA_JWT_SECRET / JWT_SECRET
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ALLOW_WRITES=1
 *   LOAD_TOTAL=240 LOAD_CONCURRENCY=24 LOAD_OFBIZ_AUDIT_TOTAL=60 LOAD_REQUEST_TIMEOUT_MS=20000
 *   LOAD_REPORT_PATH（可选，输出 JSON 报告到临时文件）
 * 非本地数据库必须显式设置 SMOKE_ALLOW_NON_LOCAL=1 才允许写入。
 */
const fs = require("fs")
const { Client } = require("pg")
let jwt = null
try {
  jwt = require("jsonwebtoken")
} catch {
  jwt = null
}

const MEDUSA_BASE = (process.env.MEDUSA_BASE || "http://localhost:9000").replace(/\/+$/, "")
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || "http://127.0.0.1:8089/rest").replace(/\/+$/, "")
const OFBIZ_REST_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_REST_PASSWORD = process.env.OFBIZ_REST_PASSWORD || ""
const MEDUSA_DATABASE_URL = process.env.MEDUSA_DATABASE_URL || process.env.DATABASE_URL || ""
const JWT_SECRET = process.env.MEDUSA_JWT_SECRET || process.env.JWT_SECRET || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const ALLOW_NON_LOCAL = process.env.SMOKE_ALLOW_NON_LOCAL === "1"
const LOAD_TOTAL = positiveInt(process.env.LOAD_TOTAL, 240)
const LOAD_CONCURRENCY = positiveInt(process.env.LOAD_CONCURRENCY, 24)
const LOAD_OFBIZ_AUDIT_TOTAL = positiveInt(process.env.LOAD_OFBIZ_AUDIT_TOTAL, 60)
const REQUEST_TIMEOUT_MS = positiveInt(process.env.LOAD_REQUEST_TIMEOUT_MS, 20000)
const REPORT_PATH = process.env.LOAD_REPORT_PATH || ""

let passed = 0
let failed = 0
const failures = []

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`PASS ${name}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 1500)}` : ""}`)
  }
}

function isLocalConnection(connectionString) {
  try {
    const parsed = new URL(connectionString)
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname)
  } catch {
    return false
  }
}

function requireEnv() {
  const missing = []
  if (!MEDUSA_DATABASE_URL) missing.push("MEDUSA_DATABASE_URL/DATABASE_URL")
  if (!JWT_SECRET) missing.push("MEDUSA_JWT_SECRET/JWT_SECRET")
  if (!OFBIZ_REST_USER) missing.push("OFBIZ_REST_USER")
  if (!OFBIZ_REST_PASSWORD) missing.push("OFBIZ_REST_PASSWORD")
  if (missing.length) {
    console.error(`缺少环境变量: ${missing.join(", ")}`)
    process.exit(2)
  }
  if (!jwt) {
    console.error("找不到 jsonwebtoken，请设置 NODE_PATH 指向 medusa/node_modules")
    process.exit(2)
  }
  if (!ALLOW_WRITES) {
    console.error("拒绝执行压测：请显式设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }
  if (!isLocalConnection(MEDUSA_DATABASE_URL) && !ALLOW_NON_LOCAL) {
    console.error("拒绝在非本地数据库执行压测：如确需执行请显式设置 SMOKE_ALLOW_NON_LOCAL=1")
    process.exit(2)
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[index].toFixed(2))
}

function summarizeLatencies(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const total = values.reduce((sum, v) => sum + v, 0)
  return {
    count: values.length,
    avgMs: values.length ? Number((total / values.length).toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: values.length ? Number(Math.max(...values).toFixed(2)) : 0,
  }
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let cursor = 0
  async function runner() {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => runner())
  await Promise.all(workers)
  return results
}

async function jsonFetch(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const started = performance.now()
  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    const text = await response.text()
    let payload = null
    try {
      payload = text ? JSON.parse(text) : null
    } catch {
      payload = null
    }
    return {
      status: response.status,
      payload,
      latencyMs: performance.now() - started,
    }
  } catch (error) {
    return {
      status: 0,
      payload: { error: error instanceof Error ? error.message : String(error) },
      latencyMs: performance.now() - started,
    }
  } finally {
    clearTimeout(timer)
  }
}

function signSyntheticToken(account) {
  return jwt.sign(
    {
      actor_id: account.actorId,
      actor_type: "user",
      auth_identity_id: account.authIdentityId,
      app_metadata: { user_id: account.actorId },
      user_metadata: account.metadata,
      mfa_enabled: false,
    },
    JWT_SECRET,
    { expiresIn: "15m" }
  )
}

async function ofbizServiceToken() {
  const basic = `Basic ${Buffer.from(`${OFBIZ_REST_USER}:${OFBIZ_REST_PASSWORD}`).toString("base64")}`
  const res = await jsonFetch(`${OFBIZ_REST_URL}/auth/carpai/token`, {
    method: "POST",
    headers: {
      Authorization: basic,
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "zh-CN",
    },
    body: "{}",
  })
  const token = res.payload?.data?.access_token ?? res.payload?.access_token ?? res.payload?.token ?? null
  if (!token) throw new Error(`OFBiz 服务 JWT 签发失败（status=${res.status}）`)
  return token
}

async function getLoginFailedTotal(serviceToken) {
  const res = await jsonFetch(
    `${OFBIZ_REST_URL}/carpai/auth/audit-logs?eventType=LOGIN_FAILED&limit=1`,
    {
      headers: {
        Authorization: `Bearer ${serviceToken}`,
        Accept: "application/json",
        "Accept-Language": "zh-CN",
      },
    }
  )
  if (res.status !== 200 || res.payload?.code !== 0) {
    throw new Error(`OFBiz audit-logs 查询失败（status=${res.status}）`)
  }
  return Number(res.payload?.data?.total ?? 0)
}

async function main() {
  requireEnv()
  const db = new Client({ connectionString: MEDUSA_DATABASE_URL })
  await db.connect()
  const suffix = Date.now().toString(36).slice(-7)
  const createdProviderIds = []
  const createdAuthIdentityIds = []
  let report = null

  try {
    const accounts = [
      { key: "factory", roleTypeId: "FACTORY", partyId: null, allowed: true },
      { key: "merchant_a", roleTypeId: "MERCHANT", partyId: "LoadPartyA", allowed: true },
      { key: "merchant_b", roleTypeId: "MERCHANT", partyId: "LoadPartyB", allowed: true },
      { key: "buyer", roleTypeId: "BUYER", partyId: "LoadBuyerParty", allowed: false },
      { key: "no_role", roleTypeId: null, partyId: null, allowed: false },
      { key: "invalid_role", roleTypeId: "SUPER", partyId: null, allowed: false },
    ].map((account) => {
      const actorId = `load_user_${suffix}_${account.key}`
      const authIdentityId = `authid_load_${suffix}_${account.key}`
      const providerIdentityId = `piload_${suffix}_${account.key}`
      const metadata =
        account.roleTypeId === null
          ? { userLoginId: `load_${suffix}_${account.key}`, loadTest: true }
          : {
              userLoginId: `load_${suffix}_${account.key}`,
              roleTypeId: account.roleTypeId,
              partyId: account.partyId,
              boundAt: new Date().toISOString(),
              loadTest: true,
            }
      return {
        ...account,
        actorId,
        authIdentityId,
        providerIdentityId,
        entityId: `load_${suffix}_${account.key}`,
        metadata,
      }
    })

    // 预置临时身份
    for (const account of accounts) {
      await db.query(
        "INSERT INTO auth_identity (id, app_metadata, created_at, updated_at) VALUES ($1, $2::jsonb, now(), now())",
        [account.authIdentityId, JSON.stringify({ user_id: account.actorId })]
      )
      createdAuthIdentityIds.push(account.authIdentityId)
      await db.query(
        `INSERT INTO provider_identity
           (id, entity_id, provider, auth_identity_id, user_metadata, created_at, updated_at)
         VALUES ($1, $2, 'sofbiz', $3, $4::jsonb, now(), now())`,
        [
          account.providerIdentityId,
          account.entityId,
          account.authIdentityId,
          JSON.stringify(account.metadata),
        ]
      )
      createdProviderIds.push(account.providerIdentityId)
      account.token = signSyntheticToken(account)
    }

    const headersFor = (account) => ({
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${account.token}`,
    })
    const requestForAccount = (account, endpoint, index) => {
      if (endpoint === "erp_me") {
        return jsonFetch(`${MEDUSA_BASE}/admin/erp/authz/me`, {
          method: "GET",
          headers: headersFor(account),
        })
      }
      if (endpoint === "channels") {
        return jsonFetch(`${MEDUSA_BASE}/admin/channels?limit=1`, {
          method: "GET",
          headers: headersFor(account),
        })
      }
      return jsonFetch(`${MEDUSA_BASE}/admin/channels`, {
        method: "POST",
        headers: headersFor(account),
        body: JSON.stringify({
          code: `LOADDENY${suffix}${index}`.slice(0, 32),
          name: `load-deny-${suffix}-${index}`,
          platformType: "PARK_PLATFORM",
          adapterKey: "mock",
          inventoryMode: "DEDICATED",
          ofbizChannelCode: null,
          config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: "success" },
        }),
      })
    }

    // 1) 逐角色 sanity（超时外仅一次，验证 token 与角色解析可用）
    const sanityRows = []
    for (const account of accounts) {
      const me = await requestForAccount(account, "erp_me", 0)
      const channels = await requestForAccount(account, "channels", 0)
      const meOk = account.allowed
        ? me.status === 200 && me.payload?.roleTypeId === account.roleTypeId
        : me.status === 403 && me.payload?.code === 40303
      const channelsOk = account.allowed
        ? channels.status === 200
        : channels.status === 403 && channels.payload?.code === 40303
      sanityRows.push({
        role: account.roleTypeId ?? "(missing)",
        allowed: account.allowed,
        meStatus: me.status,
        meCode: me.payload?.code ?? null,
        channelsStatus: channels.status,
        channelsCode: channels.payload?.code ?? null,
        ok: meOk && channelsOk,
      })
    }
    check(
      "load.sanity.roles",
      sanityRows.every((row) => row.ok),
      sanityRows
    )

    // 2) 记录 sanity 后的拒绝审计基线
    const deniedActors = accounts.filter((a) => !a.allowed).map((a) => a.actorId)
    const allowedActors = accounts.filter((a) => a.allowed).map((a) => a.actorId)
    const baselineRes = await db.query(
      `SELECT actor_id, count(*)::int AS total
         FROM erp_admin_audit_log
        WHERE action = 'authz.deny' AND actor_id = ANY($1::text[])
        GROUP BY actor_id`,
      [deniedActors]
    )
    const baselineByActor = new Map(baselineRes.rows.map((r) => [r.actor_id, Number(r.total)]))

    // 3) 构造混合并发任务：允许角色只读，拒绝角色覆盖读/写
    const tasks = []
    const perAccountEndpoints = (account) =>
      account.allowed ? ["erp_me", "channels"] : ["erp_me", "channels", "create_channel"]
    let round = 0
    while (tasks.length < LOAD_TOTAL) {
      for (const account of accounts) {
        if (tasks.length >= LOAD_TOTAL) break
        const endpoints = perAccountEndpoints(account)
        tasks.push({
          account,
          endpoint: endpoints[round % endpoints.length],
          expectedStatus: account.allowed ? 200 : 403,
          expectedCode: account.allowed ? null : 40303,
        })
      }
      round += 1
    }
    const loadStarted = performance.now()
    const results = await runPool(tasks, LOAD_CONCURRENCY, async (task, index) => {
      const res = await requestForAccount(task.account, task.endpoint, index)
      const ok = task.account.allowed
        ? res.status === task.expectedStatus &&
          (task.endpoint !== "erp_me" || res.payload?.roleTypeId === task.account.roleTypeId)
        : res.status === task.expectedStatus && res.payload?.code === task.expectedCode
      return { task, res, ok }
    })
    const loadDurationMs = performance.now() - loadStarted
    const failedLoad = results.filter((r) => !r.ok)
    const latencies = results.map((r) => r.res.latencyMs)
    const latencyStats = summarizeLatencies(latencies)
    const loadSummary = {
      total: tasks.length,
      concurrency: LOAD_CONCURRENCY,
      passed: results.length - failedLoad.length,
      failed: failedLoad.length,
      durationMs: Number(loadDurationMs.toFixed(2)),
      rps: Number((tasks.length / (loadDurationMs / 1000)).toFixed(2)),
      latency: latencyStats,
    }
    check(
      "load.medusa.mixedRoles.allExpectedStatus",
      failedLoad.length === 0,
      {
        failed: failedLoad.length,
        sample: failedLoad.slice(0, 3).map((r) => ({
          role: r.task.account.roleTypeId ?? "(missing)",
          endpoint: r.task.endpoint,
          status: r.res.status,
          code: r.res.payload?.code ?? r.res.payload?.error ?? null,
        })),
      }
    )

    // 4) 拒绝审计容量：按 actor 统计精确增量（允许角色不得产生 authz.deny）
    const expectedDenyByActor = new Map()
    for (const task of tasks) {
      if (!task.account.allowed) {
        expectedDenyByActor.set(
          task.account.actorId,
          (expectedDenyByActor.get(task.account.actorId) ?? 0) + 1
        )
      }
    }
    // 与基线同口径查询全量行再相减，避免把 sanity 基线重复扣减或漏算。
    const afterRes = await db.query(
      `SELECT actor_id, count(*)::int AS total
         FROM erp_admin_audit_log
        WHERE action = 'authz.deny' AND actor_id = ANY($1::text[])
        GROUP BY actor_id`,
      [[...deniedActors, ...allowedActors]]
    )
    const afterByActor = new Map(afterRes.rows.map((r) => [r.actor_id, Number(r.total)]))
    const auditDeltas = []
    for (const actorId of deniedActors) {
      const expected = expectedDenyByActor.get(actorId) ?? 0
      const delta = (afterByActor.get(actorId) ?? 0) - (baselineByActor.get(actorId) ?? 0)
      auditDeltas.push({ actorId, expected, delta, ok: delta === expected && expected > 0 })
    }
    for (const actorId of allowedActors) {
      const delta = afterByActor.get(actorId) ?? 0
      auditDeltas.push({ actorId, expected: 0, delta, ok: delta === 0 })
    }
    const totalExpectedDeny = [...expectedDenyByActor.values()].reduce((a, b) => a + b, 0)
    const totalActualDeny = auditDeltas
      .filter((row) => deniedActors.includes(row.actorId))
      .reduce((sum, row) => sum + row.delta, 0)
    check(
      "audit.medusa.denyRows.exactUnderConcurrency",
      auditDeltas.every((row) => row.ok),
      { expectedTotal: totalExpectedDeny, actualTotal: totalActualDeny, rows: auditDeltas }
    )
    const deniedWriteTasks = tasks.filter(
      (t) => !t.account.allowed && t.endpoint === "create_channel"
    ).length
    check(
      "load.deniedWrites.noChannelPersisted",
      deniedWriteTasks > 0 &&
        (
          await db.query(
            "SELECT count(*)::int AS c FROM channel_account WHERE code LIKE $1",
            [`LOADDENY${suffix}%`]
          )
        ).rows[0].c === 0,
      { deniedWriteTasks }
    )

    // 5) OFBiz 认证审计容量：并发失败登录，校验 LOGIN_FAILED total 增量
    const ofbizAudit = {
      requested: LOAD_OFBIZ_AUDIT_TOTAL,
      passed: 0,
      failed: 0,
      deltaTotal: 0,
      latency: summarizeLatencies([]),
    }
    if (LOAD_OFBIZ_AUDIT_TOTAL > 0) {
      const serviceToken = await ofbizServiceToken()
      const beforeTotal = await getLoginFailedTotal(serviceToken)
      const ofbizTasks = Array.from({ length: LOAD_OFBIZ_AUDIT_TOTAL }, (_, index) => index)
      const ofbizStarted = performance.now()
      const ofbizResults = await runPool(
        ofbizTasks,
        Math.min(12, LOAD_CONCURRENCY),
        async (index) => {
          const res = await jsonFetch(`${OFBIZ_REST_URL}/carpai/auth/unified-login`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "Accept-Language": "zh-CN",
            },
            body: JSON.stringify({
              identifier: `loadbad_${suffix}_${index}`,
              password: "invalid-load-password",
            }),
          })
          return { res, ok: res.status === 401 && res.payload?.code === 40105 }
        }
      )
      const afterTotal = await getLoginFailedTotal(serviceToken)
      ofbizAudit.passed = ofbizResults.filter((r) => r.ok).length
      ofbizAudit.failed = ofbizResults.length - ofbizAudit.passed
      ofbizAudit.deltaTotal = afterTotal - beforeTotal
      ofbizAudit.latency = summarizeLatencies(ofbizResults.map((r) => r.res.latencyMs))
      ofbizAudit.rps = Number(
        (
          ofbizResults.length /
          Math.max(0.001, (performance.now() - ofbizStarted) / 1000)
        ).toFixed(2)
      )
      check(
        "load.ofbiz.failedLogins.allExpected401",
        ofbizAudit.failed === 0,
        ofbizResults
          .filter((r) => !r.ok)
          .slice(0, 3)
          .map((r) => ({ status: r.res.status, code: r.res.payload?.code ?? null }))
      )
      check(
        "audit.ofbiz.loginFailedRows.deltaNotLessThanRequests",
        ofbizAudit.deltaTotal >= LOAD_OFBIZ_AUDIT_TOTAL,
        { beforeTotal, afterTotal, delta: ofbizAudit.deltaTotal, requested: LOAD_OFBIZ_AUDIT_TOTAL }
      )
    }

    report = {
      generatedAt: new Date().toISOString(),
      environment: {
        medusaBase: MEDUSA_BASE,
        ofbizRestUrl: OFBIZ_REST_URL,
        medusaDatabaseHost: new URL(MEDUSA_DATABASE_URL).hostname,
      },
      syntheticRoles: accounts.map((a) => ({
        key: a.key,
        roleTypeId: a.roleTypeId,
        allowed: a.allowed,
      })),
      sanity: sanityRows,
      medusaLoad: loadSummary,
      medusaAudit: {
        expectedDenyRows: totalExpectedDeny,
        actualDenyRows: totalActualDeny,
        perActor: auditDeltas.map((row) => ({
          roleOrActor: row.actorId,
          expected: row.expected,
          delta: row.delta,
          ok: row.ok,
        })),
      },
      ofbizAudit,
      checks: { passed, failed, failures },
    }
    if (REPORT_PATH) {
      fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8")
    }
  } finally {
    try {
      if (createdProviderIds.length) {
        await db.query("DELETE FROM provider_identity WHERE id = ANY($1::text[])", [
          createdProviderIds,
        ])
      }
      if (createdAuthIdentityIds.length) {
        await db.query("DELETE FROM auth_identity WHERE id = ANY($1::text[])", [
          createdAuthIdentityIds,
        ])
      }
    } catch (error) {
      console.error("清理压测临时身份失败:", error.message)
    }
    await db.end()
  }

  console.log(
    `LOAD_SUMMARY ${JSON.stringify({
      medusa: report?.medusaLoad,
      medusaAudit: report?.medusaAudit
        ? {
            expectedDenyRows: report.medusaAudit.expectedDenyRows,
            actualDenyRows: report.medusaAudit.actualDenyRows,
          }
        : null,
      ofbizAudit: report?.ofbizAudit,
    })}`
  )
  console.log(`\n结果: ${passed} passed, ${failed} failed`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(", ")}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
