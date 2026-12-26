/**
 * ofbiz-contract-check 检查器自身的契约与负向夹具测试。
 * 运行：node --test scripts/tests/contract-checker.test.mjs
 *
 * 这些测试只在系统 TEMP 构造最小仓库夹具，不向仓库写入任何运行产物。
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const CHECKER = ".trae/skills/ofbiz-contract-check/scripts/check_consistency.py"

function runChecker(args = [], options = {}) {
  const candidates = [process.env.PYTHON, "python3", "python", "py"].filter(Boolean)
  let run = null
  for (const bin of candidates) {
    run = spawnSync(bin, [CHECKER, ...args], {
      cwd: options.cwd ?? ROOT,
      encoding: "utf8",
      ...options,
    })
    if (run.error?.code === "ENOENT" || run.status === 9009) continue
    break
  }
  assert.ok(run, "未找到 Python 解释器")
  return run
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "occ-checker-test-"))
  const bridge = path.join(dir, "plugins/carpai-erp-bridge")
  for (const rel of [
    "api",
    "servicedef",
    "src/main/groovy",
  ]) {
    fs.mkdirSync(path.join(bridge, rel), { recursive: true })
  }
  for (const rel of [
    "contracts/openapi",
    "contracts/errors",
    "medusa/apps/backend/src/api",
  ]) {
    fs.mkdirSync(path.join(dir, rel), { recursive: true })
  }

  fs.writeFileSync(path.join(bridge, "api/carpai.rest.xml"), "<rest/>\n", "utf8")
  fs.writeFileSync(path.join(bridge, "servicedef/empty.xml"), "<services/>\n", "utf8")
  fs.writeFileSync(path.join(dir, "contracts/openapi/live-commerce.yaml"), "paths: {}\n", "utf8")
  fs.writeFileSync(
    path.join(dir, "contracts/openapi/sof-erp-commerce.yaml"),
    [
      "paths:",
      "  /erp/products:",
      "    get:",
      "      operationId: getErpProduct",
      "  /erp/inventory:",
      "    get:",
      "      operationId: getErpInventory",
      "  /erp/price:",
      "    get:",
      "      operationId: getErpPrice",
      "  /erp/orders:",
      "    post:",
      "      operationId: createErpOrder",
      "  /erp/webhooks/order-status:",
      "    post:",
      "      operationId: onErpOrderStatusChanged",
      "",
    ].join("\n"),
    "utf8",
  )
  fs.writeFileSync(
    path.join(dir, "contracts/errors/error-codes.md"),
    [
      "# Error Codes",
      "",
      "## 2. 注册表",
      "",
      "| HTTP | code | 场景 | 触发端 | 客户端处理 |",
      "|---|---|---|---|---|",
      "| 200 | `0` | 成功 | 双方 | 读取 data |",
      "| 400 | `40001` | 通用参数错误 | 双方 | 修正请求 |",
      "| 400 | `40099` | 夹具保留码 | 双方 | 修正请求 |",
      "| 502 | `50202` | Medusa 回写失败 | Medusa | 可重试 |",
      "",
      "| 旧临时码 | 新注册码 | 含义 |",
      "|---|---|---|",
      "| `99998` | `40001` | 映射表第二列不应被当作注册表的唯一来源 |",
      "",
      "## 3. 其他数字表",
      "",
      "| 序号 | 编号 | 说明 |",
      "|---|---|---|",
      "| 1 | `99999` | 非错误码注册表，禁止被采集为 registered code |",
      "",
    ].join("\n"),
    "utf8",
  )
  return dir
}

test("真实仓库：--json 成功路径 stdout 是单个可解析 JSON 对象", () => {
  const run = runChecker(["--json"])
  assert.equal(run.status, 0, `stderr:\n${run.stderr}\nstdout:\n${run.stdout}`)
  assert.equal(run.stderr, "")
  const report = JSON.parse(run.stdout)
  assert.equal(report.ok, true)
  assert.equal(report.problems.length, 0)
  assert.ok(Array.isArray(report.checks.medusa_codes.http_alignment_unverified))
  assert.ok(report.checks.error_codes.registered.includes(40104))
  assert.ok(report.checks.error_codes.registered.includes(40301))
})

test("夹具：未知错误码在 --json 下 exit 1 且 stdout 仍为纯 JSON", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(dir, "plugins/carpai-erp-bridge/src/main/groovy/UnknownCode.groovy"),
    "def demo() { return fail(400, 40088, 'not registered') }\n",
    "utf8",
  )

  const run = runChecker(["--root", dir, "--json"])
  assert.equal(run.status, 1)
  const report = JSON.parse(run.stdout)
  assert.equal(report.ok, false)
  const check = report.problems.find((p) => p.check === "error-code-registered")
  assert.ok(check, `应报告未注册 Groovy 错误码: ${JSON.stringify(report.problems)}`)
  assert.ok(check.sites.some((s) => s.code === 40088))
})

test("夹具：Markdown 其他表格第二列数字不会被误采集为注册码", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const run = runChecker(["--root", dir, "--json"])
  assert.equal(run.status, 0, `99999 来自非注册表，不应放行 Groovy；stdout=${run.stdout}\nstderr=${run.stderr}`)
  const report = JSON.parse(run.stdout)
  assert.equal(report.checks.error_codes.registered.includes(99999), false)
  assert.equal(report.checks.error_codes.registered.includes(40001), true)
})

test("夹具：坏 XML 人类模式 exit 2、输出干净 FATAL 且无 traceback", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(dir, "plugins/carpai-erp-bridge/servicedef/bad.xml"),
    "<services><service name='broken'></services>",
    "utf8",
  )

  const run = runChecker(["--root", dir])
  assert.equal(run.status, 2)
  assert.match(run.stderr, /\[FATAL\].*XML 读取\/解析失败/)
  assert.doesNotMatch(run.stderr, /Traceback/)
  assert.equal(run.stdout, "")
})

test("夹具：坏 XML 在 --json 模式输出 fatal JSON 并 exit 2", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(dir, "plugins/carpai-erp-bridge/api/carpai.rest.xml"),
    "<rest><resource path='/x'></rest>",
    "utf8",
  )

  const run = runChecker(["--root", dir, "--json"])
  assert.equal(run.status, 2)
  const report = JSON.parse(run.stdout)
  assert.equal(report.ok, false)
  assert.match(report.fatal, /XML 读取\/解析失败/)
  assert.equal(run.stderr, "")
})

test("夹具：缺失必要路径在 --json 模式返回 exit 2 与 missing_paths", () => {
  const missingRoot = path.join(os.tmpdir(), `occ-missing-${Date.now()}-${Math.random()}`)
  const run = runChecker(["--root", missingRoot, "--json"])
  assert.equal(run.status, 2)
  const report = JSON.parse(run.stdout)
  assert.equal(report.ok, false)
  assert.equal(report.fatal, "missing required paths")
  assert.ok(report.missing_paths.length >= 7)
})

test("夹具：Medusa 跨行 status/code 可关联，一致时通过", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(dir, "medusa/apps/backend/src/api/cross-line.ts"),
    [
      "export const retry = async (req, res) => {",
      "  res.status(502).json({",
      "    code: 50202,",
      "    message: 'upstream failed',",
      "  })",
      "}",
      "",
    ].join("\n"),
    "utf8",
  )

  const run = runChecker(["--root", dir, "--json"])
  assert.equal(run.status, 0, run.stdout + run.stderr)
  const report = JSON.parse(run.stdout)
  assert.equal(report.checks.medusa_codes.numeric_sites, 1)
  assert.equal(report.checks.medusa_codes.http_aligned_sites, 1)
  assert.deepEqual(report.checks.medusa_codes.http_alignment_unverified, [])
})

test("夹具：Medusa 跨行状态码与 code 前缀不一致时失败并记录 preceding_line", (t) => {
  const dir = makeFixture()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(dir, "medusa/apps/backend/src/api/cross-line-bad.ts"),
    [
      "export const retry = async (req, res) => {",
      "  res.status(500).json({",
      "    code: 50202,",
      "    message: 'wrong status',",
      "  })",
      "}",
      "",
    ].join("\n"),
    "utf8",
  )

  const run = runChecker(["--root", dir, "--json"])
  assert.equal(run.status, 1)
  const report = JSON.parse(run.stdout)
  const check = report.problems.find((p) => p.check === "medusa-error-code-rule")
  assert.ok(check, `应报告 Medusa HTTP/code 规则失败: ${JSON.stringify(report.problems)}`)
  const site = check.sites.find((s) => s.code === 50202)
  assert.ok(site)
  assert.equal(site.http, 500)
  assert.equal(site.http_source, "preceding_line")
})
