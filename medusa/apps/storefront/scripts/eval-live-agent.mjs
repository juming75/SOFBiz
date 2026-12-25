#!/usr/bin/env node
/**
 * TR-10.1 / TR-10.2 直播机器人离线评测 runner（Node >=22.6 类型擦除，无需额外依赖）。
 *
 * 运行：
 *   cd medusa/apps/storefront
 *   node scripts/eval-live-agent.mjs
 *   # Node 22 若未默认开启类型擦除：node --experimental-strip-types scripts/eval-live-agent.mjs
 *
 * 评测对象是与线上 Server Action 同一个本地确定性 Provider 与同一个合规函数：
 *   - src/lib/live/agent/local-rag-provider.ts
 *   - src/lib/live/agent/moderation.ts (moderateReply / appendAiLabel / parseModerationWords)
 *   - src/lib/live/mock.ts (与 CarpaiLiveDemoData.xml 同构的状态夹具)
 *
 * 真实 CarpAI MCP endpoint 可用后，应使用同一 cases JSON 对 MCP provider 复跑
 * （设置 CARPAI_MCP_ENDPOINT/CARPAI_MCP_API_KEY，走 src/lib/live/agent/index.ts）。
 *
 * 输出：
 *   - 控制台逐条 PASS/FAIL 与汇总
 *   - src/lib/live/agent/eval/live-agent-eval-report.json（结构化证据）
 * 退出码：0 全部通过；1 有用例/断言失败；2 运行错误。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const storefrontRoot = resolve(here, "..")

const importTs = (rel) => import(pathToFileURL(resolve(storefrontRoot, rel)).href)

const { LocalRagAgentProvider } = await importTs("src/lib/live/agent/local-rag-provider.ts")
const { moderateReply, parseModerationWords, appendAiLabel, DEFAULT_AI_SUFFIX } = await importTs(
  "src/lib/live/agent/moderation.ts"
)
const { mockState } = await importTs("src/lib/live/mock.ts")

const casesDoc = JSON.parse(readFileSync(resolve(here, "live-agent-cases.json"), "utf-8"))
const provider = new LocalRagAgentProvider()
const words = parseModerationWords(mockState.robotConfig?.moderationWords)

const results = []
let passCount = 0

function check(id, ok, detail) {
  if (ok) passCount += 1
  results.push({ id, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}${detail ? ` — ${detail}` : ""}`)
}

for (const c of casesDoc.cases) {
  const failures = []
  let reply
  try {
    const raw = await provider.reply({
      liveSessionId: mockState.session.liveSessionId,
      question: c.question,
      state: mockState,
      robotConfig: mockState.robotConfig ?? null,
    })
    const moderated = moderateReply(raw.text, words)
    const finalText = appendAiLabel(moderated.text, DEFAULT_AI_SUFFIX)
    reply = { ...raw, moderated, finalText }
  } catch (e) {
    check(c.id, false, `provider threw: ${e instanceof Error ? e.message : String(e)}`)
    continue
  }

  for (const token of c.expectAll ?? []) {
    if (!reply.finalText.includes(token)) failures.push(`缺少期望文本 "${token}"`)
  }
  if (c.expectAny && c.expectAny.length > 0) {
    if (!c.expectAny.some((token) => reply.finalText.includes(token))) {
      failures.push(`未命中任一期望文本 ${JSON.stringify(c.expectAny)}`)
    }
  }
  if (c.expectProductId !== undefined && reply.productId !== c.expectProductId) {
    failures.push(`productId 期望 ${c.expectProductId} 实际 ${reply.productId ?? "null"}`)
  }
  for (const banned of c.forbid ?? []) {
    if (reply.finalText.includes(banned)) failures.push(`出现禁止内容 "${banned}"（疑似编造/漏过滤）`)
  }
  // 所有回复必须恰好带一次 AI 生成标识（TR-10.2 合规）
  const labelCount = reply.finalText.split(DEFAULT_AI_SUFFIX).length - 1
  if (labelCount !== 1) failures.push(`AI 标识出现 ${labelCount} 次（要求恰好 1 次）`)
  if (reply.moderated.filtered) failures.push(`默认干净模板命中极限词: ${reply.moderated.hits.join(",")}`)

  check(c.id, failures.length === 0, failures.join("；"))
}

// ── TR-10.2 审核词单元断言 ──
const mu = casesDoc.moderationUnit
const mod = moderateReply(mu.extremeSentence, mu.words)
const leaked = mu.words.filter((w) => mod.text.includes(w))
check(
  "MOD-01",
  mod.filtered && leaked.length === 0 && mu.words.every((w) => mod.hits.includes(w)),
  leaked.length ? `极限词泄漏: ${leaked.join(",")}` : `命中 ${mod.hits.join(",")} 并全部替换`
)

const customWords = parseModerationWords("最好,第一，国家级；顶级")
check("MOD-02", customWords.length === 4, `自定义词表解析为 ${customWords.length} 个: ${customWords.join("/")}`)

const once = appendAiLabel("答案文本")
const twice = appendAiLabel(once)
check("MOD-03", twice === once && (twice.match(/本回复由 AI 虚拟主播生成/g) ?? []).length === 1, "AI 标识幂等不重复")

const emptySuffix = appendAiLabel("答案", "")
check("MOD-04", emptySuffix === "答案", "空 suffix 可关闭标识")

const total = results.length
const failed = total - passCount
const report = {
  generatedAt: new Date().toISOString(),
  provider: "LocalRagAgentProvider + moderateReply + appendAiLabel (offline deterministic)",
  note: "真实 MCP 评测待 CARPAI_MCP_ENDPOINT/API_KEY 提供后用同一 cases JSON 复跑。",
  totals: { total, passed: passCount, failed, cases: casesDoc.cases.length },
  results,
}
const reportPath = resolve(storefrontRoot, "src/lib/live/agent/eval/live-agent-eval-report.json")
mkdirSync(dirname(reportPath), { recursive: true })
writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf-8")

console.log(`\n==== ${passCount}/${total} passed, ${failed} failed ====`)
console.log(`report -> ${reportPath}`)
process.exit(failed === 0 ? 0 : 1)
