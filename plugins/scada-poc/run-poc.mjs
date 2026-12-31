import fs from "node:fs"
import { ModbusCollector } from "./src/collector.mjs"
import { startSimulator } from "./src/simulator.mjs"

function parseArgs(args) {
  const out = {}
  for (const arg of args) {
    if (!arg.startsWith("--")) continue
    const [key, value] = arg.slice(2).split("=")
    out[key] = value ?? "true"
  }
  return out
}

function round3(value) {
  return Math.round(value * 1000) / 1000
}

function project30Days(config, baseline) {
  const days = 30
  const pointsCount = config.points.length
  const intervalMs = Number(config.pollIntervalMs)
  const totalSeconds = days * 86400
  const rounds30 = Math.floor((totalSeconds * 1000) / intervalMs)
  const expectedSamples = rounds30 * pointsCount
  const samplesPerSec = round3(pointsCount / (intervalMs / 1000))
  const groups = baseline.groups || 1
  const requestLatencyMs = baseline.latencyAvgMs || 0
  const roundLatencyMs = round3(requestLatencyMs * groups)
  const intervalMarginMs = round3(intervalMs - roundLatencyMs)
  const utilization = round3((roundLatencyMs / intervalMs) * 100)
  const bytesPerSample = baseline.samplesGood > 0 ? baseline.sinkBytes / baseline.samplesGood : 0
  const wireBytesPerSample =
    baseline.samplesGood > 0 ? (baseline.bytesRecived + baseline.bytesSent) / baseline.samplesGood : 0
  const storageGiB = expectedSamples * bytesPerSample / 1073741824
  const wireGiB = expectedSamples * wireBytesPerSample / 1073741824
  return {
    days,
    points: pointsCount,
    pollIntervalMs: intervalMs,
    rounds: rounds30,
    expectedSamples,
    samplesPerSec,
    expectedGroupsPerSec: round3((1000 / intervalMs) * groups),
    requestLatencyMs,
    roundLatencyMs,
    intervalMarginMs,
    intervalUtilizationPct: utilization,
    storageBytesPerSample: round3(bytesPerSample),
    wireBytesPerSample: round3(wireBytesPerSample),
    storageEstimateGiB: round3(storageGiB),
    wireTrafficEstimateGiB: round3(wireGiB),
    projectedCompleteness: baseline.completeness,
    projectedSuccessRate: baseline.requestSuccessRate,
    note: "30-day indicators are projected from the measured Modbus TCP PoC baseline; replace simulator with real slave for final acceptance.",
  }
}

function markdownReport(report) {
  const b = report.baseline.metrics
  const f = report.fault.metrics
  const p = report.projection30Days
  return [
    "# SCADA Modbus TCP PoC 指标报告",
    "",
    `- 配置: ${report.meta.configName} / 点位数: ${report.meta.points} / 协议: Modbus TCP`,
    `- 生成时间: ${report.meta.generatedAt}`,
    "",
    "## 1) 50 点位实跑基线",
    "",
    "| 指标 | 数值 |",
    "|---|---|",
    `| 轮次 | ${b.rounds} |`,
    `| 点数 | ${b.points} |`,
    `| 分组/轮 | ${b.groups} |`,
    `| 请求/响应 | ${b.requests} / ${b.responses} |`,
    `| 请求成功率 | ${b.requestSuccessRate} |`,
    `| 样本完整率 | ${b.completeness} |`,
    `| 好样本/坏样本 | ${b.samplesGood} / ${b.samplesBad} |`,
    `| 时延 平均/P95/最大 ms | ${b.latencyAvgMs} / ${b.latencyP95Ms} / ${b.latencyMaxMs} |`,
    `| 发送/接收字节 | ${b.bytesSent} / ${b.bytesRecived} |`,
    `| 落地样本字节 | ${b.sinkBytes} |`,
    "",
    "## 2) 故障注入（drop 10% + disconnect 5%）",
    "",
    "| 指标 | 数值 |",
    "|---|---|",
    `| 请求/响应 | ${f.requests} / ${f.responses} |`,
    `| 超时/断线/重连 | ${f.timeouts} / ${f.disconnects} / ${f.reconnectCount} |`,
    `| 请求成功率 | ${f.requestSuccessRate} |`,
    `| 样本完整率 | ${f.completeness} |`,
    `| 好样本/坏样本 | ${f.samplesGood} / ${f.samplesBad} |`,
    "",
    "## 3) 50 点位 × 30 天指标推算",
    "",
    "| 指标 | 数值 |",
    "|---|---|",
    `| 轮询周期 ms | ${p.pollIntervalMs} |`,
    `| 30 天轮次 | ${p.rounds} |`,
    `| 30 天预期样本 | ${p.expectedSamples} |`,
    `| 采集吞吐 点/秒 | ${p.samplesPerSec} |`,
    `| 单轮请求时延/整轮时延 ms | ${p.requestLatencyMs} / ${p.roundLatencyMs} |`,
    `| 周期裕量 ms | ${p.intervalMarginMs} |`,
    `| 周期占用率 % | ${p.intervalUtilizationPct} |`,
    `| 落地存储估算 GiB | ${p.storageEstimateGiB} |`,
    `| 线路字节估算 GiB | ${p.wireTrafficEstimateGiB} |`,
    "",
    `说明: ${p.note}`,
    "",
  ].join("\n")
}

function validateReport(report) {
  const issues = []
  const baseline = report.baseline.metrics
  const fault = report.fault.metrics
  const projection = report.projection30Days
  if (report.meta.points !== 50) {
    issues.push(`点位数不是 50，实际 ${report.meta.points}`)
  }
  if (baseline.completeness !== 1 || baseline.requestSuccessRate !== 1) {
    issues.push(`基线不完整: success=${baseline.requestSuccessRate} completeness=${baseline.completeness}`)
  }
  if (baseline.samplesGood !== baseline.expectedSamples) {
    issues.push(`基线样本数不匹配: ${baseline.samplesGood}/${baseline.expectedSamples}`)
  }
  if (fault.timeouts < 1) {
    issues.push("故障注入未产生超时")
  }
  if (fault.disconnects < 1) {
    issues.push("故障注入未产生断线")
  }
  if (fault.reconnectCount < 1) {
    issues.push("故障注入未触发重连")
  }
  if (projection.expectedSamples !== 30 * 86400 * 50 * 1000 / projection.pollIntervalMs) {
    issues.push("30 天样本量推算与点位/周期不一致")
  }
  if (projection.storageEstimateGiB <= 0) {
    issues.push("落地存储估算为 0")
  }
  return issues
}

const args = parseArgs(process.argv.slice(2))
const configPath = "plugins/scada-poc/config/points.json"
const config = JSON.parse(fs.readFileSync(configPath, "utf8"))
const rounds = Number(args.rounds ?? 20)
const faultRounds = Number(args["fault-rounds"] ?? 20)
const roundIntervalMs = Number(args["round-interval-ms"] ?? 20)
const faultDropRate = Number(args["drop-rate"] ?? 0.1)
const faultDisconnectRate = Number(args["disconnect-rate"] ?? 0.05)
const outDir = args["out-dir"] ?? "runtime/output/scada-poc"
const host = config.host ?? "127.0.0.1"
const basePort = Number(args.port ?? config.port ?? 11502)

fs.mkdirSync(outDir, { recursive: true })

// 基线：无故障，50 点位实跑 Modbus TCP
const baseSimulator = await startSimulator({
  host,
  port: basePort,
  points: config.points,
})
const baseCollector = new ModbusCollector({
  host,
  port: basePort,
  points: config.points,
  pollIntervalMs: roundIntervalMs,
  responseTimeoutMs: config.responseTimeoutMs ?? 300,
  connectTimeoutMs: config.connectTimeoutMs ?? 1500,
  sinkPath: `${outDir}/baseline-samples.ndjson`,
})
const baselineMetrics = await baseCollector.run(rounds)
const baselineSimStats = baseSimulator.snapshot()
await baseCollector.close()
await baseSimulator.stop()

// 故障注入：超时 + 断线重连
const faultPort = basePort + 1
const faultSimulator = await startSimulator({
  host,
  port: faultPort,
  points: config.points,
  dropRate: faultDropRate,
  disconnectRate: faultDisconnectRate,
})
const faultCollector = new ModbusCollector({
  host,
  port: faultPort,
  points: config.points,
  pollIntervalMs: 0,
  responseTimeoutMs: config.responseTimeoutMs ?? 300,
  connectTimeoutMs: config.connectTimeoutMs ?? 1500,
  reconnectDelayMs: 80,
})
const faultMetrics = await faultCollector.run(faultRounds)
const faultSimStats = faultSimulator.snapshot()
await faultCollector.close()
await faultSimulator.stop()

const report = {
  meta: {
    configName: config.name,
    protocol: "Modbus TCP",
    points: config.points.length,
    generatedAt: new Date().toISOString(),
    baselineRounds: rounds,
    faultRounds,
  },
  baseline: {
    metrics: baselineMetrics,
    sim: baselineSimStats,
  },
  fault: {
    dropRate: faultDropRate,
    disconnectRate: faultDisconnectRate,
    metrics: faultMetrics,
    sim: faultSimStats,
  },
  projection30Days: project30Days(config, baselineMetrics),
}

fs.writeFileSync(`${outDir}/poc-report.json`, JSON.stringify(report, null, 2))
fs.writeFileSync(`${outDir}/poc-report.md`, markdownReport(report))

console.log(markdownReport(report))
console.log(`\n报告: ${outDir}/poc-report.md`)
console.log(`JSON: ${outDir}/poc-report.json`)

const issues = validateReport(report)
if (issues.length > 0) {
  console.error(`PoC 验收失败:\n- ${issues.join("\n- ")}`)
  process.exitCode = 1
} else {
  console.log("PoC 验收通过: 50 点位基线完整、故障注入可观测、30 天指标可推算")
}
