#!/usr/bin/env node
/**
 * 统一登录 Phase 3 迁移 apply 演练（仅本地/测试环境，生产副本请使用同一脚本在隔离副本执行）。
 *
 * 目的：在缺少真实生产副本访问权限时，使用“合成账号”对 migrate-unified-identities.ts 的
 * 真实 apply 路径做端到端演练，验证：
 *  1) dry-run 生成报告并给出 MIGRATE（无冲突时 conflicts=0）；
 *  2) MIGRATE_UNIFIED_APPLY=1 真实写入 OFBiz CarpaiIdentityMap + Medusa provider_identity(provider=sofbiz)；
 *  3) 再次 dry-run 幂等返回 ALREADY_BOUND；
 *  4) finally 清理合成用户/身份/映射/审计行，不污染现有库。
 * 生产上线仍需先在生产副本 dry-run 冲突清零并备份后再执行 apply（见 docs/deployment/production-env-checklist.md）。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_DATABASE_URL / DATABASE_URL
 *   OFBIZ_DATABASE_URL
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ALLOW_WRITES=1
 *   REHEARSAL_REPORT_PATH（可选，输出 JSON 证据到临时文件）
 * 非本地数据库必须显式设置 REHEARSAL_ALLOW_NON_LOCAL=1。
 */
const fs = require("fs")
const os = require("os")
const path = require("path")
const { execFileSync } = require("child_process")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..")
const BACKEND_DIR = path.join(REPO_ROOT, "medusa", "apps", "backend")
const MEDUSA_CLI = path.join(REPO_ROOT, "medusa", "node_modules", "@medusajs", "cli", "cli.js")
const MIGRATION_SCRIPT = "./src/scripts/migrate-unified-identities.ts"

const MEDUSA_DATABASE_URL = process.env.MEDUSA_DATABASE_URL || process.env.DATABASE_URL || ""
const OFBIZ_DATABASE_URL = process.env.OFBIZ_DATABASE_URL || ""
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || "http://127.0.0.1:8089/rest").replace(/\/+$/, "")
const OFBIZ_REST_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_REST_PASSWORD = process.env.OFBIZ_REST_PASSWORD || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const ALLOW_NON_LOCAL = process.env.REHEARSAL_ALLOW_NON_LOCAL === "1"
const REPORT_PATH = process.env.REHEARSAL_REPORT_PATH || ""

let passed = 0
let failed = 0
const failures = []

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
  if (!OFBIZ_DATABASE_URL) missing.push("OFBIZ_DATABASE_URL")
  if (!OFBIZ_REST_USER) missing.push("OFBIZ_REST_USER")
  if (!OFBIZ_REST_PASSWORD) missing.push("OFBIZ_REST_PASSWORD")
  if (missing.length) {
    console.error(`缺少环境变量: ${missing.join(", ")}`)
    process.exit(2)
  }
  if (!ALLOW_WRITES) {
    console.error("拒绝执行迁移演练：请显式设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }
  if (
    (!isLocalConnection(MEDUSA_DATABASE_URL) || !isLocalConnection(OFBIZ_DATABASE_URL)) &&
    !ALLOW_NON_LOCAL
  ) {
    console.error("拒绝在非本地数据库执行迁移演练：如确需执行请显式设置 REHEARSAL_ALLOW_NON_LOCAL=1")
    process.exit(2)
  }
}

function runMigration(apply, reportPath) {
  const env = {
    ...process.env,
    DATABASE_URL: MEDUSA_DATABASE_URL,
    MEDUSA_DATABASE_URL,
    OFBIZ_REST_URL,
    OFBIZ_REST_USER,
    OFBIZ_REST_PASSWORD,
    MIGRATE_REPORT_PATH: reportPath,
  }
  delete env.MIGRATE_UNIFIED_APPLY
  if (apply) env.MIGRATE_UNIFIED_APPLY = "1"
  const stdout = execFileSync(process.execPath, [MEDUSA_CLI, "exec", MIGRATION_SCRIPT], {
    cwd: BACKEND_DIR,
    env,
    encoding: "utf8",
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  })
  return {
    stdoutTail: stdout.split(/\r?\n/).slice(-8).join("\n"),
    report: JSON.parse(fs.readFileSync(reportPath, "utf8")),
  }
}

async function main() {
  requireEnv()
  const medusaDb = new Client({ connectionString: MEDUSA_DATABASE_URL })
  const ofbizDb = new Client({ connectionString: OFBIZ_DATABASE_URL })
  await medusaDb.connect()
  await ofbizDb.connect()

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`.slice(-10)
  const email = `load-mig-${suffix}@sofbiz.local`
  const medusaUserId = `user_loadmig_${suffix}`
  const authIdentityId = `authid_loadmig_${suffix}`
  const tempFiles = []
  let report = null

  try {
    // 1) 合成 Medusa 管理员 + 唯一 auth_identity（不创建 provider_identity，模拟历史账号）
    await medusaDb.query(
      `INSERT INTO "user" (id, first_name, last_name, email, metadata, created_at, updated_at)
       VALUES ($1, 'Load', 'Migration', $2, NULL, now(), now())`,
      [medusaUserId, email]
    )
    await medusaDb.query(
      `INSERT INTO auth_identity (id, app_metadata, created_at, updated_at)
       VALUES ($1, $2::jsonb, now(), now())`,
      [authIdentityId, JSON.stringify({ user_id: medusaUserId })]
    )

    // 2) 合成 OFBiz 历史账号：userLoginId 使用邮箱（无 PartyContactMech 时回退 userLoginId 中的邮箱）
    //    CARPAI_MERCHANT 业务组使其进入统一账号清单与迁移计划。
    await ofbizDb.query(
      `INSERT INTO user_login
         (user_login_id, user_full_name, current_password, is_system, enabled, has_logged_out,
          require_password_change, successive_failed_logins, last_updated_stamp, last_updated_tx_stamp,
          created_stamp, created_tx_stamp)
       VALUES ($1, $2, '{SHA}0000000000000000000000000000000000000000', 'N', 'Y', 'N', 'N', 0,
               now(), now(), now(), now())`,
      [email, `Load Migration ${suffix}`]
    )
    await ofbizDb.query(
      `INSERT INTO user_login_security_group (user_login_id, group_id, from_date, thru_date)
       VALUES ($1, 'CARPAI_MERCHANT', now(), NULL)`,
      [email]
    )

    // 3) dry-run：应出现 MIGRATE 且无冲突
    const dryReportPath = path.join(os.tmpdir(), `unified-auth-rehearsal-dry-${suffix}.json`)
    tempFiles.push(dryReportPath)
    const dryRun = runMigration(false, dryReportPath)
    const dryItem = dryRun.report.items.find((item) => item.userLoginId === email)
    check(
      "rehearsal.dryRun.reportGeneratedAndMarksMigrate",
      dryRun.report.dryRun === true &&
        dryRun.report.summary.conflicts === 0 &&
        dryItem?.action === "MIGRATE" &&
        dryItem?.medusaUserId === medusaUserId &&
        dryItem?.authIdentityId === authIdentityId &&
        dryItem?.roleTypeId === "MERCHANT" &&
        dryItem?.partyId == null,
      { dryItem, summary: dryRun.report.summary }
    )
    const preApplyProvider = await medusaDb.query(
      "SELECT id FROM provider_identity WHERE provider = 'sofbiz' AND entity_id = $1",
      [email]
    )
    const preApplyMap = await ofbizDb.query(
      "SELECT identity_id FROM carpai_identity_map WHERE user_login_id = $1",
      [email]
    )
    check(
      "rehearsal.dryRun.noSideEffects",
      preApplyProvider.rowCount === 0 && preApplyMap.rowCount === 0,
      { providerRows: preApplyProvider.rowCount, identityMapRows: preApplyMap.rowCount }
    )

    // 4) 真实 apply：写 OFBiz CarpaiIdentityMap + Medusa provider_identity
    const applyReportPath = path.join(os.tmpdir(), `unified-auth-rehearsal-apply-${suffix}.json`)
    tempFiles.push(applyReportPath)
    const applyRun = runMigration(true, applyReportPath)
    const applyItem = applyRun.report.items.find((item) => item.userLoginId === email)
    check(
      "rehearsal.apply.reportShowsApplied",
      applyRun.report.dryRun === false &&
        applyRun.report.summary.conflicts === 0 &&
        applyItem?.action === "MIGRATE" &&
        applyItem?.applied === true,
      { applyItem, summary: applyRun.report.summary }
    )

    const providerRes = await medusaDb.query(
      `SELECT id, entity_id, provider, auth_identity_id, user_metadata
         FROM provider_identity
        WHERE provider = 'sofbiz' AND entity_id = $1`,
      [email]
    )
    const providerRow = providerRes.rows[0] || null
    const providerMetadata =
      providerRow && typeof providerRow.user_metadata === "string"
        ? JSON.parse(providerRow.user_metadata)
        : providerRow?.user_metadata || {}
    check(
      "rehearsal.apply.medusaProviderIdentityWritten",
      providerRes.rowCount === 1 &&
        providerRow.auth_identity_id === authIdentityId &&
        providerMetadata.userLoginId === email &&
        providerMetadata.roleTypeId === "MERCHANT" &&
        providerMetadata.boundByMedusaUserId === "migration-script",
      { providerRow }
    )

    const mapRes = await ofbizDb.query(
      `SELECT identity_id, user_login_id, party_id, role_type_id, medusa_user_id, status_id
         FROM carpai_identity_map
        WHERE user_login_id = $1`,
      [email]
    )
    const mapRow = mapRes.rows[0] || null
    check(
      "rehearsal.apply.ofbizIdentityMapWritten",
      mapRes.rowCount === 1 &&
        mapRow.medusa_user_id === medusaUserId &&
        mapRow.role_type_id === "MERCHANT" &&
        mapRow.status_id === "ACTIVE",
      { mapRow }
    )

    const auditRes = await ofbizDb.query(
      `SELECT event_type, role_type_id, result
         FROM carpai_auth_audit
        WHERE user_login_id = $1
        ORDER BY created_date DESC LIMIT 5`,
      [email]
    )
    check(
      "rehearsal.apply.ofbizAuditTrail",
      auditRes.rows.some(
        (row) => row.event_type === "IDENTITY_BOUND" && row.role_type_id === "MERCHANT" && row.result === "success"
      ),
      auditRes.rows
    )

    // 5) 幂等复跑 dry-run：应识别 ALREADY_BOUND 且 conflicts=0
    const idempotentReportPath = path.join(os.tmpdir(), `unified-auth-rehearsal-idem-${suffix}.json`)
    tempFiles.push(idempotentReportPath)
    const idempotentRun = runMigration(false, idempotentReportPath)
    const idempotentItem = idempotentRun.report.items.find((item) => item.userLoginId === email)
    check(
      "rehearsal.idempotentDryRun.alreadyBound",
      idempotentRun.report.dryRun === true &&
        idempotentRun.report.summary.conflicts === 0 &&
        idempotentItem?.action === "ALREADY_BOUND" &&
        idempotentItem?.medusaUserId === medusaUserId,
      { idempotentItem, summary: idempotentRun.report.summary }
    )

    report = {
      generatedAt: new Date().toISOString(),
      environment: {
        medusaDatabaseHost: new URL(MEDUSA_DATABASE_URL).hostname,
        ofbizDatabaseHost: new URL(OFBIZ_DATABASE_URL).hostname,
        ofbizRestUrl: OFBIZ_REST_URL,
        note: "本地/测试副本演练（合成账号），不代表真实生产账号 apply；生产需先在生产副本 dry-run 冲突清零",
      },
      syntheticAccount: {
        userLoginId: email,
        medusaUserId,
        authIdentityId,
        roleTypeId: "MERCHANT",
      },
      dryRun: {
        summary: dryRun.report.summary,
        item: dryItem,
      },
      apply: {
        summary: applyRun.report.summary,
        item: applyItem,
        providerIdentityId: providerRow?.id ?? null,
        identityMapId: mapRow?.identity_id ?? null,
      },
      idempotentDryRun: {
        summary: idempotentRun.report.summary,
        item: idempotentItem,
      },
      checks: { passed, failed, failures },
    }
    if (REPORT_PATH) {
      fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8")
    }
  } finally {
    try {
      await medusaDb.query(
        "DELETE FROM provider_identity WHERE provider = 'sofbiz' AND entity_id = $1",
        [email]
      )
      await medusaDb.query("DELETE FROM auth_identity WHERE id = $1", [authIdentityId])
      await medusaDb.query('DELETE FROM "user" WHERE id = $1', [medusaUserId])
    } catch (error) {
      console.error("清理 Medusa 演练数据失败:", error.message)
    }
    try {
      await ofbizDb.query("DELETE FROM carpai_identity_map WHERE user_login_id = $1", [email])
      await ofbizDb.query("DELETE FROM carpai_auth_audit WHERE user_login_id = $1", [email])
      await ofbizDb.query("DELETE FROM user_login_security_group WHERE user_login_id = $1", [email])
      await ofbizDb.query("DELETE FROM user_login WHERE user_login_id = $1", [email])
    } catch (error) {
      console.error("清理 OFBiz 演练数据失败:", error.message)
    }
    for (const file of tempFiles) {
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file)
      } catch {
        // 临时报告清理失败不影响结论
      }
    }
    await medusaDb.end()
    await ofbizDb.end()
  }

  console.log(
    `MIGRATION_REHEARSAL_SUMMARY ${JSON.stringify({
      syntheticAccount: report?.syntheticAccount,
      dryRun: report?.dryRun?.summary,
      apply: report?.apply?.summary,
      idempotentDryRun: report?.idempotentDryRun?.summary,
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
