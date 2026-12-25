/**
 * 契约与安全边界回归测试（Node 内置测试运行器，无需外部服务）。
 * 运行：node --test scripts/tests/*.test.mjs
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")

test("check_consistency.py 通过（REST/servicedef/Groovy/OpenAPI/错误码/Medusa 码）", () => {
  const candidates = [process.env.PYTHON, "python3", "python", "py"].filter(Boolean)
  let run = null
  for (const bin of candidates) {
    run = spawnSync(bin, [".trae/skills/ofbiz-contract-check/scripts/check_consistency.py"], {
      cwd: ROOT,
      encoding: "utf8",
    })
    // Windows 上 python3 可能命中应用商店占位符（exit 9009），继续尝试下一个解释器
    if (run.error?.code === "ENOENT" || run.status === 9009) continue
    break
  }
  assert.ok(run, "未找到 Python 解释器")
  assert.equal(run.status, 0, `check_consistency.py 失败:\n${run.stdout}\n${run.stderr}`)
  assert.match(run.stdout, /CONSISTENCY OK/)
})

test(".gitignore 保护本地密钥与运行期审计产物", () => {
  const ignore = read(".gitignore")
  for (const rule of [
    "/plugins/carpai-erp-bridge/config/carpai-bridge.properties",
    "/runtime/audit/",
    "/runtime/*.ps1",
  ]) {
    assert.ok(ignore.includes(rule), `.gitignore 缺少规则: ${rule}`)
  }
  assert.ok(fs.existsSync(path.join(ROOT, "plugins/carpai-erp-bridge/config/carpai-bridge.properties.template")))
})

test("受跟踪的 framework 安全配置不包含本地真实密钥值", () => {
  const checks = [
    ["framework/security/config/security.properties", ["login.secret_key_string", "security.token.key"]],
    ["framework/start/src/main/resources/org/apache/ofbiz/base/start/start.properties", ["ofbiz.admin.key"]],
  ]
  for (const [rel, keys] of checks) {
    const lines = read(rel).split(/\r?\n/)
    for (const key of keys) {
      const line = lines.find((l) => l.trim().startsWith(`${key}=`))
      assert.ok(line, `${rel} 缺少 ${key}`)
      const value = line.slice(line.indexOf("=") + 1).trim()
      assert.ok(value.length <= 4, `${rel} 的 ${key} 疑似写入本地真实密钥（长度 ${value.length}）`)
    }
  }
})

test("错误码注册表包含 50202 与 Medusa 字符串码，且实现一致", () => {
  const registry = read("contracts/errors/error-codes.md")
  for (const code of [
    "50202",
    "LIVE_CART_ID_REQUIRED",
    "LIVE_SESSION_REQUIRED",
    "LIVE_ITEMS_REQUIRED",
    "CART_NOT_FOUND",
    "LIVE_PRODUCT_NOT_SYNCED",
  ]) {
    assert.ok(registry.includes(code), `错误码注册表缺少 ${code}`)
  }
  const route = read("medusa/apps/backend/src/api/admin/live/attributions/route.ts")
  assert.ok(route.includes("code: 50202"), "归因重试回写失败应返回 50202")
  assert.ok(!route.includes("code: 50201"), "归因重试不得再使用与上游园区拒绝冲突的 50201")
  const handoff = read(".trae/specs/live-commerce-channel/admin-handoff.md")
  assert.ok(handoff.includes("50202"))
})

test("规格不再把一店一间冲突写成 40901", () => {
  const spec = read(".trae/specs/live-commerce-channel/spec.md")
  assert.ok(!spec.includes("409/40901"), "spec.md 仍残留 409/40901")
  assert.ok(!spec.includes("code=40901/http=409"), "spec.md 仍残留 code=40901")
  const tasks = read(".trae/specs/live-commerce-channel/tasks.md")
  assert.ok(!tasks.includes("预查 409/40901"), "tasks.md 仍残留 409/40901 房间冲突")
})

test("storefront 直播 mock 默认关闭（生产不得静默走 mock）", () => {
  const config = read("medusa/apps/storefront/src/lib/live/config.ts")
  assert.ok(!/NEXT_PUBLIC_LIVE_MOCK \?\? "true"/.test(config), "LIVE_MOCK_MODE 默认值不得为 true")
  assert.ok(/NEXT_PUBLIC_LIVE_MOCK \?\? "false"/.test(config), "LIVE_MOCK_MODE 默认值应为 false")
  const template = read("medusa/apps/storefront/.env.template")
  assert.ok(/^OFBIZ_LIVE_MOCK=false$/m.test(template), ".env.template 中 OFBIZ_LIVE_MOCK 应为 false")
  assert.ok(!/no-verify/.test(read("docs/specs/ofbiz-medusa-contract/tasks.md")), "契约任务文档不得要求 --no-verify")
})

test("冒烟脚本无内置凭据且要求显式写入确认", () => {
  const smoke = read("plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs")
  assert.ok(smoke.includes("SMOKE_ALLOW_WRITES"), "缺少 SMOKE_ALLOW_WRITES 写入确认")
  assert.ok(!/ofbiz:ofbiz|postgres:\/\/postgres@/.test(smoke), "冒烟脚本不得内置带口令的数据库连接串默认值")
  assert.ok(!/sofbiz-dev-123|admin@sofbiz\.local/.test(smoke), "冒烟脚本不得内置本地管理员口令")
})
