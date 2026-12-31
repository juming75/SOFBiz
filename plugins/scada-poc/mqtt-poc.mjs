import fs from "node:fs"
import { MqttClient } from "./src/mqtt.mjs"
import { startMqttBroker } from "./src/mqtt-broker.mjs"

const config = JSON.parse(fs.readFileSync("plugins/scada-poc/config/points.json", "utf8"))
const outDir = "runtime/output/scada-poc"
fs.mkdirSync(outDir, { recursive: true })

const assertions = []
function check(name, condition, detail = null) {
  assertions.push({ name, passed: Boolean(condition), detail })
  if (!condition) {
    console.error(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 300)}` : ""}`)
  } else {
    console.log(`PASS ${name}`)
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function telemetryPayload(round) {
  return JSON.stringify({
    round,
    ts: 1700000000000 + round * 5000,
    points: config.points.map((point, index) => ({
      code: point.code,
      value: Math.round((20 + index * 0.5 + round * 0.1) * 1000) / 1000,
      unit: point.unit,
    })),
  })
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms)),
  ])
}

// 场景 1：50 点位遥测批次，QoS0 + QoS1 正常链路
async function runBasicScenario() {
  const port = 11620
  const broker = await startMqttBroker({ port })
  const client = new MqttClient({ port, clientId: "scada-poc-basic", keepAliveSec: 30 })
  await client.connect()
  const qos1Promises = []
  const rounds = 20
  for (let round = 0; round < rounds; round += 1) {
    qos1Promises.push(client.publish("scada/points/batch", telemetryPayload(round), { qos: 1 }))
  }
  const qos0Promises = []
  for (let round = 0; round < 5; round += 1) {
    qos0Promises.push(client.publish("scada/points/heartbeat", JSON.stringify({ seq: round }), { qos: 0 }))
  }
  await withTimeout(Promise.all([...qos1Promises, ...qos0Promises]), 4000, "basic publish")
  const idle = await client.waitForIdle(2000)
  const clientSnapshot = client.snapshot()
  const brokerSnapshot = broker.snapshot()
  const messages = broker.getMessages()
  const batchMessages = messages.filter((message) => message.topic === "scada/points/batch")
  const batchOk = batchMessages.every((message) => {
    try {
      return JSON.parse(message.payload).points.length === 50
    } catch {
      return false
    }
  })
  await client.close()
  await broker.stop()
  check("basic.connected", clientSnapshot.connects === 1)
  check("basic.idle", idle === true)
  check("basic.qos1.20.batches", brokerSnapshot.qos1Received === 20, brokerSnapshot)
  check("basic.qos0.5.heartbeat", brokerSnapshot.qos0Received === 5, brokerSnapshot)
  check("basic.payload.50.points", batchOk)
  check("basic.no.disconnect", clientSnapshot.disconnects === 0)
  return { client: clientSnapshot, broker: brokerSnapshot, batchPayloadOk: batchOk, rounds }
}

// 场景 2：弱网 - 首次连接拒绝 + 首次 PUBACK 丢失 + 收满 6 条后强制断线
async function runWeakNetworkScenario() {
  const port = 11621
  const broker = await startMqttBroker({
    port,
    refuseConnections: 2,
    dropFirstPuback: true,
    disconnectAfterPublishes: 6,
  })
  const client = new MqttClient({
    port,
    clientId: "scada-poc-weak",
    reconnectBaseMs: 40,
    reconnectMaxMs: 500,
    pubackTimeoutMs: 120,
    offlineBufferSize: 100,
  })
  client.start()
  const connected = await client.waitForConnected(5000)
  const publishPromises = []
  const errors = []
  // 第一条 QoS1 等待 PUBACK 超时重发，验证 DUP 重传
  publishPromises.push(
    client.publish("scada/weak/batch", JSON.stringify({ seq: 0 }), { qos: 1 }).catch((error) => errors.push(error.message))
  )
  await sleep(260)
  for (let seq = 1; seq < 12; seq += 1) {
    publishPromises.push(
      client.publish("scada/weak/batch", JSON.stringify({ seq }), { qos: 1 }).catch((error) => errors.push(error.message))
    )
  }
  const idle = await client.waitForIdle(8000)
  await withTimeout(Promise.allSettled(publishPromises), 8000, "weak publish")
  await sleep(100)
  const clientSnapshot = client.snapshot()
  const brokerSnapshot = broker.snapshot()
  const messages = broker.getMessages()
  const seqSet = new Set()
  for (const message of messages) {
    if (message.topic !== "scada/weak/batch") continue
    try {
      seqSet.add(JSON.parse(message.payload).seq)
    } catch {
      // ignore malformed
    }
  }
  await client.close()
  await broker.stop()
  check("weak.connected.after.refusals", connected === true)
  check("weak.refusedConnections.2", brokerSnapshot.refusedConnections === 2, brokerSnapshot)
  check("weak.backoff.exponential", clientSnapshot.backoffDelays.length >= 2 && clientSnapshot.backoffDelays[1] > clientSnapshot.backoffDelays[0], clientSnapshot.backoffDelays)
  check("weak.qos1.retransmit.observed", clientSnapshot.qos1Retransmits >= 1 && brokerSnapshot.duplicatePublishes >= 1)
  check("weak.disconnect.observed", clientSnapshot.disconnects >= 1 && brokerSnapshot.forcedDisconnects === 1)
  check("weak.reconnect.observed", clientSnapshot.connects >= 2)
  check("weak.all.12.unique.messages", seqSet.size === 12, [...seqSet].sort((a, b) => a - b))
  check("weak.publish.no.errors", errors.length === 0, errors)
  check("weak.idle", idle === true)
  return {
    client: clientSnapshot,
    broker: brokerSnapshot,
    uniqueMessages: seqSet.size,
    errors,
  }
}

// 场景 3：离线环形缓冲（容量 4），补传 + 溢出丢弃最旧
async function runOfflineRingScenario() {
  const port = 11622
  const client = new MqttClient({
    port,
    clientId: "scada-poc-offline",
    reconnectBaseMs: 40,
    reconnectMaxMs: 200,
    offlineBufferSize: 4,
  })
  client.start()
  const publishPromises = []
  for (let seq = 0; seq < 6; seq += 1) {
    publishPromises.push(
      client.publish("scada/offline/batch", JSON.stringify({ seq }), { qos: 1 }).catch(() => null)
    )
  }
  await sleep(80)
  const broker = await startMqttBroker({ port })
  const connected = await client.waitForConnected(4000)
  const idle = await client.waitForIdle(4000)
  await sleep(100)
  const clientSnapshot = client.snapshot()
  const brokerSnapshot = broker.snapshot()
  const messages = broker.getMessages().filter((message) => message.topic === "scada/offline/batch")
  const receivedSeqs = messages.map((message) => JSON.parse(message.payload).seq)
  await client.close()
  await broker.stop()
  check("offline.connected.after.broker.start", connected === true)
  check("offline.ring.capacity.drop.2", clientSnapshot.droppedOffline === 2, clientSnapshot)
  check("offline.ring.peak.4", clientSnapshot.offlineQueuePeak === 4, clientSnapshot)
  check("offline.replayed.4", clientSnapshot.replayedOffline === 4, clientSnapshot)
  check("offline.broker.received.last.4", JSON.stringify(receivedSeqs) === JSON.stringify([2, 3, 4, 5]), receivedSeqs)
  check("offline.idle", idle === true)
  return {
    client: clientSnapshot,
    broker: brokerSnapshot,
    receivedSeqs,
    droppedOffline: clientSnapshot.droppedOffline,
  }
}

const basic = await runBasicScenario()
const weakNetwork = await runWeakNetworkScenario()
const offlineRing = await runOfflineRingScenario()

const failed = assertions.filter((item) => !item.passed)
const report = {
  generatedAt: new Date().toISOString(),
  protocol: "MQTT 3.1.1 (self-developed client, no third-party dependency)",
  features: [
    "CONNECT/CONNACK",
    "PUBLISH QoS0/QoS1",
    "PUBACK",
    "PINGREQ/PINGRESP",
    "DISCONNECT",
    "exponential backoff reconnect",
    "offline ring buffer replay",
    "QoS1 retransmit with DUP",
  ],
  scenarios: { basic, weakNetwork, offlineRing },
  assertions: { total: assertions.length, passed: assertions.length - failed.length, failed: failed.length, details: assertions },
}

fs.writeFileSync(`${outDir}/mqtt-poc-report.json`, JSON.stringify(report, null, 2))

const lines = [
  "# SCADA 自研 MQTT 客户端 PoC 报告",
  "",
  `- 协议: MQTT 3.1.1（自研客户端，无第三方依赖）`,
  `- 生成时间: ${report.generatedAt}`,
  `- 断言结果: ${report.assertions.passed}/${report.assertions.total} PASS`,
  "",
  "## 场景 1：50 点位遥测批次（QoS0 + QoS1）",
  "",
  `- 连接次数: ${basic.client.connects}`,
  `- QoS1 批次: ${basic.broker.qos1Received}，QoS0 心跳: ${basic.broker.qos0Received}`,
  `- 每批 payload 含 50 点位: ${basic.batchPayloadOk}`,
  `- 断线次数: ${basic.client.disconnects}`,
  "",
  "## 场景 2：弱网（拒连 2 次 + 首次 PUBACK 丢失 + 第 6 条强制断线）",
  "",
  `- 拒绝连接: ${weakNetwork.broker.refusedConnections}`,
  `- 指数退避: ${weakNetwork.client.backoffDelays.join(", ")} ms`,
  `- QoS1 重发: ${weakNetwork.client.qos1Retransmits}，重复 PUBLISH: ${weakNetwork.broker.duplicatePublishes}`,
  `- 断线: ${weakNetwork.client.disconnects}，强制断线: ${weakNetwork.broker.forcedDisconnects}，重连成功次数: ${weakNetwork.client.connects}`,
  `- 最终唯一消息数: ${weakNetwork.uniqueMessages}/12`,
  "",
  "## 场景 3：离线环形缓冲（容量 4）",
  "",
  `- 离线入队: ${offlineRing.client.queuedOffline}，溢出丢弃: ${offlineRing.droppedOffline}`,
  `- 队列峰值: ${offlineRing.client.offlineQueuePeak}，补传: ${offlineRing.client.replayedOffline}`,
  `- broker 收到序号: [${offlineRing.receivedSeqs.join(", ")}]`,
  "",
  "## 断言明细",
  "",
  ...assertions.map((item) => `- ${item.passed ? "PASS" : "FAIL"} ${item.name}`),
  "",
]
fs.writeFileSync(`${outDir}/mqtt-poc-report.md`, lines.join("\n"))
console.log(`\nMQTT PoC: ${report.assertions.passed}/${report.assertions.total} PASS`)
console.log(`报告: ${outDir}/mqtt-poc-report.md`)
if (failed.length > 0) {
  process.exitCode = 1
}
