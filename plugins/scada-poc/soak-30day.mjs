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

const args = parseArgs(process.argv.slice(2))
const config = JSON.parse(fs.readFileSync("plugins/scada-poc/config/points.json", "utf8"))
const days = Number(args.days ?? 30)
const intervalMs = Number(args["interval-ms"] ?? config.pollIntervalMs)
const fullRounds = Math.floor((days * 86400 * 1000) / intervalMs)
const maxRounds = Number(args["max-rounds"] ?? 0)
const rounds = maxRounds > 0 ? Math.min(fullRounds, maxRounds) : fullRounds
const outDir = args["out-dir"] ?? "runtime/output/scada-poc"
const port = Number(args.port ?? (config.port ?? 11502) + 10)
const host = config.host ?? "127.0.0.1"
const sinkPath = args.sink === "true" ? `${outDir}/soak-30day-samples.ndjson` : null

fs.mkdirSync(outDir, { recursive: true })

const sim = await startSimulator({ host, port, points: config.points })
const collector = new ModbusCollector({
  host,
  port,
  points: config.points,
  pollIntervalMs: 0,
  responseTimeoutMs: config.responseTimeoutMs ?? 300,
  connectTimeoutMs: config.connectTimeoutMs ?? 1500,
  sinkPath,
})
const metrics = await collector.run(rounds)
const simStats = sim.snapshot()
await collector.close()
await sim.stop()

const expectedSamples = rounds * config.points.length
const storedSamples = metrics.samplesGood
const bytesPerSample = storedSamples > 0 ? metrics.sinkBytes / storedSamples : 0
const projectedBytes = expectedSamples * bytesPerSample
const report = {
  mode: "accelerated-30day-soak",
  generatedAt: new Date().toISOString(),
  days,
  intervalMs,
  fullRounds,
  roundsExecuted: rounds,
  compressed: rounds < fullRounds,
  points: config.points.length,
  expectedSamples,
  metrics,
  simulator: simStats,
  storage: {
    sinkBytes: metrics.sinkBytes,
    bytesPerSample: round3(bytesPerSample),
    projectedBytes: Math.round(projectedBytes),
  },
}

fs.writeFileSync(`${outDir}/soak-30day.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify({
  mode: report.mode,
  days,
  intervalMs,
  fullRounds,
  roundsExecuted: rounds,
  compressed: report.compressed,
  points: report.points,
  expectedSamples,
  completeness: metrics.completeness,
  requestSuccessRate: metrics.requestSuccessRate,
  timeouts: metrics.timeouts,
  disconnects: metrics.disconnects,
  reconnectCount: metrics.reconnectCount,
  latencyAvgMs: metrics.latencyAvgMs,
  latencyP95Ms: metrics.latencyP95Ms,
  storage: report.storage,
}, null, 2))

const issues = []
if (metrics.completeness !== 1) issues.push(`完整率 ${metrics.completeness}`)
if (metrics.requestSuccessRate !== 1) issues.push(`请求成功率 ${metrics.requestSuccessRate}`)
if (metrics.samplesGood !== expectedSamples) issues.push(`样本数 ${metrics.samplesGood}/${expectedSamples}`)
if (issues.length > 0) {
  console.error(`30 天压缩回放验收失败: ${issues.join(", ")}`)
  process.exitCode = 1
} else {
  console.log("30 天压缩回放验收通过")
}
