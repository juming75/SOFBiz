/**
 * P1c 合规知识库与门禁冒烟脚本（seller-data-decisions Task 7/8 / TR-7.1–7.3、TR-8.1）
 *
 * 覆盖：候选规则录入/校验/幂等/冲突 → 提交复核 → 清单查询（未复核仅参考成本、不视为通过）
 * → 门禁 WARN（未复核）→ 商家财务 VERIFY（来源追溯/复核人/时间）→ 门禁 BLOCK（必需证据缺失）
 * → 证据登记/幂等/冲突 → 清单 COMPLIANT 与成本承诺 → 门禁 PASS/幂等 → 审计留痕
 * → 规则过期后门禁降级 WARN → 种子规则全部未复核（不伪造 VERIFIED）
 * → carpai_ro 只读视图可查、public 基表拒绝访问。
 *
 * 运行（Node 20+，需能解析 pg，可设置 NODE_PATH=medusa/node_modules）：
 *   OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=*** \
 *   OFBIZ_DATABASE_URL=postgres://user:pass@host:5432/ofbiz \
 *   SMOKE_ALLOW_WRITES=1 \
 *   node plugins/carpai-erp-bridge/smoke/compliance-smoke.cjs
 *
 * 可选环境变量：SMOKE_OFBIZ_BASE（默认 http://127.0.0.1:8089）
 * 注意：脚本写入带唯一 runId 的隔离测试数据并在结束时清理；未设置 SMOKE_ALLOW_WRITES=1 拒绝执行。
 */
const fs = require("fs")
const path = require("path")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const OFBIZ_BASE = process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
const OFBIZ_REST = `${OFBIZ_BASE}/rest`
const AS_OF = "2026-12-27 12:00:00"
const CATEGORY = "DRONE"
const MARKET = "JP"

function readEnv(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=")
    if (idx > 0 && !line.trim().startsWith("#")) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}

const backendEnv = readEnv(path.join(REPO_ROOT, "medusa/apps/backend/.env"))
const env = { ...backendEnv, ...process.env }
const OFBIZ_USER = env.OFBIZ_REST_USER || env.OFBIZ_USER || ""
const OFBIZ_PASS = env.OFBIZ_REST_PASSWORD || ""
const OFBIZ_DB_URL = env.OFBIZ_DATABASE_URL || ""

const results = []
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${detail}`)
}

async function jfetch(url, opts) {
  const res = await fetch(url, opts)
  const text = await res.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: res.status, body }
}

function dec(value) {
  if (value === null || value === undefined) return null
  return Number(value)
}

async function main() {
  if (!OFBIZ_USER || !OFBIZ_PASS) {
    console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
    process.exit(2)
  }
  if (!OFBIZ_DB_URL) {
    console.error("缺少 OFBIZ_DATABASE_URL（脚本不提供内置数据库凭据）")
    process.exit(2)
  }
  if (env.SMOKE_ALLOW_WRITES !== "1") {
    console.error("拒绝执行：脚本会写入隔离测试数据，请确认目标为一次性本地/CI 环境后设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }

  const runId = Date.now().toString(36).toUpperCase().slice(-8)
  const ruleCode = `SMK-DRONE-JP-${runId}`
  const version = `2026.12.27-${runId}`.slice(0, 20)
  const evidenceType = `SMKDECL${runId}`
  const channelId = `SMCH-${runId}`
  const listingId = `SMLS-${runId}`
  const cleanupRuleIds = []
  const cleanupEvidenceIds = []
  const cleanupCheckIds = []
  const cleanupAuditIds = []

  const basic = "Basic " + Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASS}`).toString("base64")
  const tokenRes = await jfetch(`${OFBIZ_REST}/auth/carpai/token`, {
    method: "POST",
    headers: { Authorization: basic, "Content-Type": "application/json", "Accept-Language": "zh-CN" },
  })
  const token = tokenRes.body?.access_token ?? tokenRes.body?.data?.access_token ?? tokenRes.body?.token ?? null
  check("OFBiz JWT 签发", Boolean(token), `HTTP ${tokenRes.status}`)
  const auth = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
    "Accept-Language": "zh-CN",
  }

  const db = new Client({ connectionString: OFBIZ_DB_URL })
  await db.connect()

  try {
    // 1. 候选规则录入（DRAFT）、校验与幂等
    const rulePayload = {
      ruleCode,
      version,
      categoryCode: CATEGORY,
      marketCode: MARKET,
      ruleTypeId: "CERTIFICATION",
      title: `Smoke ${ruleCode} 认证要求`,
      requirement: "公开资料整理的候选要求，需商家财务复核后方可作为合规结论。",
      requiredEvidence: JSON.stringify([{ code: evidenceType, name: "认证声明", mandatory: true }]),
      mandatoryFlag: "Y",
      estimatedCost: 12.5,
      costCurrencyUomId: "CNY",
      costNote: "单件估算，待商家财务确认",
      effectiveFrom: "2026-01-01 00:00:00",
      sourceUrl: "https://example.gov/smoke-rule",
      sourceExcerpt: "公开资料摘录（smoke fixture），仅用于验证来源可追溯，不构成官方结论。",
      sourceRetrievedDate: "2026-12-27 00:00:00",
      note: `smoke ${runId}`,
    }
    const createRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(rulePayload),
    })
    const createdRule = createRes.body?.data?.rule
    if (createdRule?.ruleId) {
      cleanupRuleIds.push(createdRule.ruleId)
      cleanupAuditIds.push(createdRule.ruleId)
    }
    check(
      "录入候选规则为 DRAFT 且保留来源追溯",
      createRes.status === 201 && createRes.body?.code === 0 && createdRule?.statusId === "DRAFT" &&
        createdRule?.reviewedBy == null && Boolean(createdRule?.sourceUrl) && Boolean(createdRule?.sourceRetrievedDate),
      `HTTP ${createRes.status} id=${createdRule?.ruleId}`
    )
    const ruleId = createdRule?.ruleId

    const replayRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(rulePayload),
    })
    check(
      "规则录入幂等重放",
      replayRes.status === 200 && replayRes.body?.code === 0 && replayRes.body?.data?.replayed === true &&
        replayRes.body?.data?.rule?.ruleId === ruleId,
      `HTTP ${replayRes.status}`
    )
    const conflictRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ ...rulePayload, title: "不同标题" }),
    })
    check(
      "同幂等键不同内容返回 409/40910",
      conflictRes.status === 409 && conflictRes.body?.code === 40910,
      `HTTP ${conflictRes.status} code=${conflictRes.body?.code}`
    )
    const invalidRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ ...rulePayload, version: `${version}x`.slice(0, 20), sourceUrl: "ftp://example.gov/x" }),
    })
    check(
      "非法来源链接拒绝录入 422/42253",
      invalidRes.status === 422 && invalidRes.body?.code === 42253,
      `HTTP ${invalidRes.status} code=${invalidRes.body?.code}`
    )

    // 2. 未复核规则：清单仅参考成本、不视为通过；门禁 WARN 不阻断
    const pendingLookup = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/lookup?categoryCode=${CATEGORY}&marketCode=${MARKET}&asOf=${encodeURIComponent(AS_OF)}`,
      { headers: auth }
    )
    const pendingData = pendingLookup.body?.data
    check(
      "未复核清单输出 PENDING_REVIEW/NOT_VERIFIED 且无已复核成本承诺",
      pendingLookup.status === 200 && pendingLookup.body?.code === 0 && pendingData?.status === "PENDING_REVIEW" &&
        pendingData?.costSummary?.verified?.length === 0 &&
        pendingData?.costSummary?.reference?.some((item) => dec(item.amount) === 12.5) &&
        pendingData?.warnings?.some((item) => item.code === "PENDING_REVIEW") &&
        pendingData?.warnings?.some((item) => item.code === "NOT_VERIFIED") &&
        pendingData?.gaps?.length === 0,
      `status=${pendingData?.status} warnings=${(pendingData?.warnings ?? []).map((w) => w.code).join(",")}`
    )
    const pendingGate = await jfetch(`${OFBIZ_REST}/carpai/compliance/gate/check`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        channelId,
        listingId,
        categoryCode: CATEGORY,
        marketCode: MARKET,
        channelCode: "PARK",
        requestId: `smoke-${runId}-pending`,
      }),
    })
    const pendingCheck = pendingGate.body?.data?.gateCheck
    if (pendingCheck?.checkId) {
      cleanupCheckIds.push(pendingCheck.checkId)
      cleanupAuditIds.push(pendingCheck.checkId)
    }
    check(
      "未复核门禁输出 WARN（提示性，不阻断）",
      pendingGate.status === 201 && pendingGate.body?.code === 0 && pendingCheck?.result === "WARN" &&
        pendingGate.body?.data?.lookup?.status === "PENDING_REVIEW",
      `HTTP ${pendingGate.status} result=${pendingCheck?.result}`
    )

    // 3. 复核治理：未提交不得 VERIFY；提交后由商家财务 VERIFY 并保留复核人/时间/来源
    const verifyEarly = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/review`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "VERIFY", reviewer: "admin", note: "smoke" }),
    })
    check(
      "DRAFT 未提交复核不得直接 VERIFIED（409/40912）",
      verifyEarly.status === 409 && verifyEarly.body?.code === 40912,
      `HTTP ${verifyEarly.status} code=${verifyEarly.body?.code}`
    )
    const submitRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/submit-review`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    check(
      "提交商家财务复核",
      submitRes.status === 200 && submitRes.body?.data?.rule?.statusId === "PENDING_REVIEW",
      `HTTP ${submitRes.status}`
    )
    const verifyRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/review`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "VERIFY", reviewer: "admin", note: "来源已核对（smoke）" }),
    })
    const verifiedRule = verifyRes.body?.data?.rule
    check(
      "商家财务复核 VERIFIED 并记录复核人/时间/来源",
      verifyRes.status === 200 && verifyRes.body?.code === 0 && verifiedRule?.statusId === "VERIFIED" &&
        verifiedRule?.reviewedBy === "admin" && Boolean(verifiedRule?.reviewedAt) &&
        Boolean(verifiedRule?.sourceUrl) && Boolean(verifiedRule?.sourceExcerpt) &&
        Boolean(verifiedRule?.sourceRetrievedDate),
      `reviewedBy=${verifiedRule?.reviewedBy} reviewedAt=${verifiedRule?.reviewedAt}`
    )
    const verifyReplay = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/review`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "VERIFY", reviewer: "admin", note: "来源已核对（smoke）" }),
    })
    check(
      "同复核人同意见幂等重放",
      verifyReplay.status === 200 && verifyReplay.body?.data?.replayed === true,
      `HTTP ${verifyReplay.status}`
    )
    const verifyConflict = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/review`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "REJECT", reviewer: "admin", note: "反悔" }),
    })
    check(
      "已复核后禁止变更结论（409/40912）",
      verifyConflict.status === 409 && verifyConflict.body?.code === 40912,
      `HTTP ${verifyConflict.status} code=${verifyConflict.body?.code}`
    )

    // 4. 已复核但必需证据缺失 → 清单 GAPS、成本进入可承诺汇总、门禁 BLOCK
    const gapLookup = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/lookup?categoryCode=${CATEGORY}&marketCode=${MARKET}&asOf=${encodeURIComponent(AS_OF)}`,
      { headers: auth }
    )
    const gapData = gapLookup.body?.data
    check(
      "已复核缺证据清单输出 GAPS 与 verified 成本汇总",
      gapLookup.status === 200 && gapData?.status === "GAPS" && gapData?.gaps?.length === 1 &&
        gapData?.gaps?.[0]?.ruleCode === ruleCode &&
        gapData?.gaps?.[0]?.missingEvidence?.includes(evidenceType) &&
        gapData?.costSummary?.verified?.some((item) => dec(item.amount) === 12.5) &&
        gapData?.costSummary?.reference?.length === 0,
      `status=${gapData?.status} gaps=${gapData?.gaps?.length} verified=${JSON.stringify(gapData?.costSummary?.verified)}`
    )
    const blockGate = await jfetch(`${OFBIZ_REST}/carpai/compliance/gate/check`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        channelId,
        listingId,
        categoryCode: CATEGORY,
        marketCode: MARKET,
        channelCode: "PARK",
        requestId: `smoke-${runId}-block`,
      }),
    })
    const blockCheck = blockGate.body?.data?.gateCheck
    if (blockCheck?.checkId) {
      cleanupCheckIds.push(blockCheck.checkId)
      cleanupAuditIds.push(blockCheck.checkId)
    }
    check(
      "已复核必需证据缺失门禁 BLOCK",
      blockGate.status === 201 && blockGate.body?.code === 0 && blockCheck?.result === "BLOCK" &&
        blockCheck?.summary?.includes("阻断") && (blockGate.body?.data?.lookup?.gaps ?? []).length === 1,
      `HTTP ${blockGate.status} result=${blockCheck?.result}`
    )

    // 5. 证据登记（幂等/冲突/非法类型）→ 清单 COMPLIANT → 门禁 PASS/幂等
    const evidencePayload = {
      ruleId,
      evidenceType,
      evidenceRef: `smoke://evidence/${runId}`,
      statusId: "PROVIDED",
      note: `smoke ${runId}`,
    }
    const evidenceRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/evidence`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(evidencePayload),
    })
    const evidence = evidenceRes.body?.data?.evidence
    if (evidence?.evidenceId) {
      cleanupEvidenceIds.push(evidence.evidenceId)
      cleanupAuditIds.push(evidence.evidenceId)
    }
    check(
      "登记品类共享合规证据",
      evidenceRes.status === 201 && evidenceRes.body?.code === 0 && evidence?.statusId === "PROVIDED" &&
        evidence?.categoryCode === CATEGORY && evidence?.marketCode === MARKET && evidence?.productId == null,
      `HTTP ${evidenceRes.status} id=${evidence?.evidenceId}`
    )
    const evidenceReplay = await jfetch(`${OFBIZ_REST}/carpai/compliance/evidence`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(evidencePayload),
    })
    check(
      "证据登记幂等重放",
      evidenceReplay.status === 200 && evidenceReplay.body?.data?.replayed === true &&
        evidenceReplay.body?.data?.evidence?.evidenceId === evidence?.evidenceId,
      `HTTP ${evidenceReplay.status}`
    )
    const evidenceConflict = await jfetch(`${OFBIZ_REST}/carpai/compliance/evidence`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ ...evidencePayload, evidenceRef: `smoke://evidence/other-${runId}` }),
    })
    check(
      "证据同键不同引用返回 409/40910",
      evidenceConflict.status === 409 && evidenceConflict.body?.code === 40910,
      `HTTP ${evidenceConflict.status} code=${evidenceConflict.body?.code}`
    )
    const evidenceInvalid = await jfetch(`${OFBIZ_REST}/carpai/compliance/evidence`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ ...evidencePayload, evidenceType: "NOT_IN_RULE" }),
    })
    check(
      "证据类型不在规则清单中拒绝 422/42253",
      evidenceInvalid.status === 422 && evidenceInvalid.body?.code === 42253,
      `HTTP ${evidenceInvalid.status} code=${evidenceInvalid.body?.code}`
    )

    const compliantLookup = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/lookup?categoryCode=${CATEGORY}&marketCode=${MARKET}&asOf=${encodeURIComponent(AS_OF)}`,
      { headers: auth }
    )
    const compliantData = compliantLookup.body?.data
    check(
      "证据齐全后清单 COMPLIANT 且成本承诺 12.50 CNY",
      compliantLookup.status === 200 && compliantData?.status === "COMPLIANT" && compliantData?.gaps?.length === 0 &&
        compliantData?.costSummary?.verified?.length === 1 &&
        dec(compliantData?.costSummary?.verified?.[0]?.amount) === 12.5 &&
        compliantData?.costSummary?.verified?.[0]?.currencyUomId === "CNY",
      `status=${compliantData?.status} verified=${JSON.stringify(compliantData?.costSummary?.verified)}`
    )
    const passGateBody = {
      channelId,
      listingId,
      categoryCode: CATEGORY,
      marketCode: MARKET,
      channelCode: "PARK",
      requestId: `smoke-${runId}-pass`,
    }
    const passGate = await jfetch(`${OFBIZ_REST}/carpai/compliance/gate/check`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(passGateBody),
    })
    const passCheck = passGate.body?.data?.gateCheck
    if (passCheck?.checkId) {
      cleanupCheckIds.push(passCheck.checkId)
      cleanupAuditIds.push(passCheck.checkId)
    }
    check(
      "证据齐全门禁 PASS",
      passGate.status === 201 && passGate.body?.code === 0 && passCheck?.result === "PASS" &&
        passGate.body?.data?.lookup?.status === "COMPLIANT",
      `HTTP ${passGate.status} result=${passCheck?.result}`
    )
    const passReplay = await jfetch(`${OFBIZ_REST}/carpai/compliance/gate/check`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(passGateBody),
    })
    check(
      "门禁检查同 requestId 幂等重放",
      passReplay.status === 200 && passReplay.body?.data?.replayed === true &&
        passReplay.body?.data?.gateCheck?.checkId === passCheck?.checkId,
      `HTTP ${passReplay.status}`
    )
    const checksList = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/gate/checks?channelId=${encodeURIComponent(channelId)}&listingId=${encodeURIComponent(listingId)}`,
      { headers: auth }
    )
    const resultsSeen = (checksList.body?.data?.checks ?? []).map((item) => item.result).sort()
    check(
      "门禁检查记录可查（WARN/BLOCK/PASS）",
      checksList.status === 200 && checksList.body?.code === 0 && checksList.body?.data?.count === 3 &&
        resultsSeen.join(",") === "BLOCK,PASS,WARN",
      `count=${checksList.body?.data?.count} results=${resultsSeen.join(",")}`
    )

    // 6. 审计留痕
    const auditRows = await db.query(
      `SELECT event_type, count(*)::int AS n FROM carpai_seller_data_audit
        WHERE domain = 'COMPLIANCE' AND target_id = ANY($1::varchar[])
        GROUP BY event_type`,
      [[ruleId, evidence?.evidenceId, ...cleanupCheckIds].filter(Boolean)]
    )
    const auditCounts = Object.fromEntries(auditRows.rows.map((row) => [row.event_type, Number(row.n)]))
    check(
      "规则/证据/门禁审计留痕齐全",
      (auditCounts.RULE_CREATED ?? 0) >= 1 && (auditCounts.RULE_SUBMITTED ?? 0) >= 1 &&
        (auditCounts.RULE_VERIFIED ?? 0) >= 1 && (auditCounts.EVIDENCE_REGISTERED ?? 0) >= 1 &&
        (auditCounts.GATE_CHECKED ?? 0) >= 3,
      JSON.stringify(auditCounts)
    )

    // 7. 过期规则：门禁降级 WARN（不视为通过、不直接阻断）
    const expireRes = await jfetch(`${OFBIZ_REST}/carpai/compliance/rules/${encodeURIComponent(ruleId)}/expire`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ reason: "来源更新（smoke）" }),
    })
    check(
      "规则标记 EXPIRED",
      expireRes.status === 200 && expireRes.body?.data?.rule?.statusId === "EXPIRED",
      `HTTP ${expireRes.status}`
    )
    const expiredLookup = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/lookup?categoryCode=${CATEGORY}&marketCode=${MARKET}&asOf=${encodeURIComponent(AS_OF)}`,
      { headers: auth }
    )
    const expiredData = expiredLookup.body?.data
    check(
      "过期规则清单 EXPIRED 且无已复核成本承诺",
      expiredLookup.status === 200 && expiredData?.status === "EXPIRED" &&
        expiredData?.warnings?.some((item) => item.code === "EXPIRED") &&
        expiredData?.costSummary?.verified?.length === 0,
      `status=${expiredData?.status}`
    )
    const expiredGate = await jfetch(`${OFBIZ_REST}/carpai/compliance/gate/check`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        channelId,
        listingId,
        categoryCode: CATEGORY,
        marketCode: MARKET,
        requestId: `smoke-${runId}-expired`,
      }),
    })
    const expiredCheck = expiredGate.body?.data?.gateCheck
    if (expiredCheck?.checkId) {
      cleanupCheckIds.push(expiredCheck.checkId)
      cleanupAuditIds.push(expiredCheck.checkId)
    }
    check(
      "过期规则门禁降级 WARN（不阻断）",
      expiredGate.status === 201 && expiredGate.body?.code === 0 && expiredCheck?.result === "WARN" &&
        expiredGate.body?.data?.lookup?.status === "EXPIRED",
      `result=${expiredCheck?.result} status=${expiredGate.body?.data?.lookup?.status}`
    )

    // 8. 种子规则核对：全部 DRAFT/PENDING_REVIEW，无伪造 VERIFIED
    const seedLookup = await jfetch(
      `${OFBIZ_REST}/carpai/compliance/lookup?categoryCode=CONNECTED_VEHICLE&marketCode=US&asOf=${encodeURIComponent(AS_OF)}`,
      { headers: auth }
    )
    const seedData = seedLookup.body?.data
    check(
      "种子候选规则未伪造 VERIFIED（CONNECTED_VEHICLE×US 为 PENDING_REVIEW）",
      seedLookup.status === 200 && seedData?.status === "PENDING_REVIEW" &&
        (seedData?.rules ?? []).length >= 1 &&
        (seedData?.rules ?? []).every((rule) => ["DRAFT", "PENDING_REVIEW"].includes(rule.statusId)) &&
        (seedData?.costSummary?.verified ?? []).length === 0 &&
        (seedData?.rules ?? []).every((rule) => Boolean(rule.sourceUrl) && Boolean(rule.sourceExcerpt) && Boolean(rule.sourceRetrievedDate)),
      `status=${seedData?.status} rules=${(seedData?.rules ?? []).length}`
    )

    // 9. carpai_ro 只读视图与基表拒绝访问
    await db.query("BEGIN")
    await db.query("SET LOCAL ROLE carpai_ro")
    const ruleView = await db.query("SELECT rule_id, status_id, rule_code FROM analytics.v_seller_compliance_rule WHERE rule_id = $1", [ruleId])
    const evidenceView = await db.query("SELECT evidence_id, evidence_type, status_id FROM analytics.v_seller_compliance_evidence WHERE evidence_id = $1", [evidence?.evidenceId])
    const gateView = await db.query("SELECT check_id, result FROM analytics.v_seller_compliance_gate_check WHERE check_id = $1", [passCheck?.checkId])
    await db.query("ROLLBACK")
    check(
      "carpai_ro 只读视图 v_seller_compliance_rule/evidence/gate_check 可查",
      ruleView.rows.length === 1 && ruleView.rows[0].status_id === "EXPIRED" &&
        evidenceView.rows.length === 1 && evidenceView.rows[0].status_id === "PROVIDED" &&
        gateView.rows.length === 1 && gateView.rows[0].result === "PASS",
      `rule=${ruleView.rows.length} evidence=${evidenceView.rows.length} gate=${gateView.rows.length}`
    )
    for (const table of ["carpai_compliance_rule", "carpai_compliance_evidence", "carpai_compliance_gate_check"]) {
      let deniedCode = null
      try {
        await db.query("BEGIN")
        await db.query("SET LOCAL ROLE carpai_ro")
        await db.query(`SELECT 1 FROM public.${table} LIMIT 1`)
        await db.query("ROLLBACK")
      } catch (error) {
        deniedCode = error.code || "ERROR"
        await db.query("ROLLBACK")
      }
      check(`carpai_ro 拒绝访问基表 ${table}`, deniedCode === "42501", `code=${deniedCode}`)
    }
  } catch (error) {
    check("合规冒烟执行未抛异常", false, error instanceof Error ? error.message : String(error))
  } finally {
    try {
      if (cleanupCheckIds.length > 0) {
        await db.query("DELETE FROM carpai_compliance_gate_check WHERE check_id = ANY($1::varchar[])", [cleanupCheckIds])
      }
      if (cleanupEvidenceIds.length > 0) {
        await db.query("DELETE FROM carpai_compliance_evidence WHERE evidence_id = ANY($1::varchar[])", [cleanupEvidenceIds])
      }
      if (cleanupRuleIds.length > 0) {
        await db.query("DELETE FROM carpai_compliance_rule WHERE rule_id = ANY($1::varchar[])", [cleanupRuleIds])
      }
      const auditIds = [...new Set([...cleanupAuditIds, ...cleanupCheckIds, ...cleanupEvidenceIds])].filter(Boolean)
      if (auditIds.length > 0) {
        await db.query("DELETE FROM carpai_seller_data_audit WHERE domain = 'COMPLIANCE' AND target_id = ANY($1::varchar[])", [auditIds])
      }
      console.log("cleanup: 隔离合规测试数据已清理")
    } catch (cleanupError) {
      console.error("cleanup failed:", cleanupError instanceof Error ? cleanupError.message : String(cleanupError))
    }
    await db.end()
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
