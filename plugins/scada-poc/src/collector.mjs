import net from "node:net"
import fs from "node:fs"
import {
  QUALITY,
  buildReadRequest,
  decodeMbusTcp,
  decodedValue,
  registerCountOf,
} from "./modbus.mjs"

export class ModbusCollector {
  constructor({
    host = "127.0.0.1",
    port = 11502,
    points,
    pollIntervalMs = 5000,
    responseTimeoutMs = 500,
    connectTimeoutMs = 1500,
    reconnectDelayMs = 200,
    sinkPath = null,
  } = {}) {
    this.host = host
    this.port = port
    this.points = points.map((point, index) => ({
      ...point,
      index,
      registerCount: registerCountOf(point),
    }))
    this.pollIntervalMs = pollIntervalMs
    this.responseTimeoutMs = responseTimeoutMs
    this.connectTimeoutMs = connectTimeoutMs
    this.reconnectDelayMs = reconnectDelayMs
    this.sinkPath = sinkPath
    this.socket = null
    this.buffer = Buffer.alloc(0)
    this.pending = new Map()
    this.txnId = 0
    this.stopping = false
    this.groups = this.buildGroups()
    this.metrics = {
      rounds: 0,
      requests: 0,
      responses: 0,
      timeouts: 0,
      failures: 0,
      exceptions: 0,
      disconnects: 0,
      connectErrors: 0,
      connectionCount: 0,
      reconnectCount: 0,
      bytesSent: 0,
      bytesRecived: 0,
      samplesTotal: 0,
      samplesGood: 0,
      samplesBad: 0,
      expectedSamples: 0,
      sinkBytes: 0,
      latencies: [],
      startedAt: Date.now(),
      endedAt: null,
    }
    if (this.sinkPath) {
      fs.mkdirSync(this.sinkPath.replace(/[\\/][^\\/]+$/, ""), { recursive: true })
      fs.writeFileSync(this.sinkPath, "")
    }
  }

  buildGroups() {
    const sorted = [...this.points].sort((a, b) => {
      if ((a.unitId ?? 1) !== (b.unitId ?? 1)) return (a.unitId ?? 1) - (b.unitId ?? 1)
      if (a.functionCode !== b.functionCode) return a.functionCode - b.functionCode
      return a.address - b.address
    })
    const groups = []
    for (const point of sorted) {
      const last = groups[groups.length - 1]
      const unitId = point.unitId ?? 1
      const quantity = point.registerCount
      const canJoin =
        last &&
        last.unitId === unitId &&
        last.functionCode === point.functionCode &&
        point.address === last.address + last.quantity &&
        last.quantity + quantity <= 120
      if (canJoin) {
        last.quantity += quantity
        last.points.push(point)
      } else {
        groups.push({
          unitId,
          functionCode: point.functionCode,
          address: point.address,
          quantity,
          points: [point],
        })
      }
    }
    return groups
  }

  async ensureConnected() {
    if (this.socket && !this.socket.destroyed) return this.socket
    this.socket = await new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.port })
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        socket.destroy()
        const error = new Error(`connect timeout ${this.host}:${this.port}`)
        error.code = "CONNECT_TIMEOUT"
        reject(error)
      }, this.connectTimeoutMs)

      socket.on("connect", () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.socket = socket
        this.buffer = Buffer.alloc(0)
        this.pending = new Map()
        this.metrics.connectionCount += 1
        if (this.metrics.connectionCount > 1) {
          this.metrics.reconnectCount += 1
        }
        this.attachSocket(socket)
        resolve(socket)
      })
      socket.on("error", (error) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          this.metrics.connectErrors += 1
          reject(error)
        }
      })
    })
    return this.socket
  }

  attachSocket(socket) {
    socket.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.drainFrames()
    })
    socket.on("close", () => {
      if (this.socket === socket) {
        this.socket = null
      }
      if (this.pending.size > 0) {
        if (!this.stopping) {
          this.metrics.disconnects += 1
        }
        for (const [txId, pending] of this.pending) {
          clearTimeout(pending.timer)
          if (!this.stopping) {
            this.metrics.failures += 1
          }
          const error = new Error(`disconnect before response tx=${txId}`)
          error.code = QUALITY.BAD_DISCONNECT
          pending.reject(error)
        }
        this.pending.clear()
      }
    })
  }

  drainFrames() {
    while (this.buffer.length >= 6) {
      const length = this.buffer.readUInt16BE(4)
      const total = 6 + length
      if (total < 8) {
        this.buffer = this.buffer.subarray(1)
        continue
      }
      if (this.buffer.length < total) break
      const fram = this.buffer.subarray(0, total)
      this.buffer = this.buffer.subarray(total)
      const decoded = decodeMbusTcp(fram)
      if (!decoded) continue
      const pending = this.pending.get(decoded.transactionId)
      if (!pending) continue
      this.pending.delete(decoded.transactionId)
      clearTimeout(pending.timer)
      this.metrics.bytesRecived += fram.length
      this.metrics.latencies.push(Date.now() - pending.sentAt)
      if (decoded.codeCode !== 0) {
        this.metrics.exceptions += 1
        this.metrics.failures += 1
        const error = new Error(`modbus exeption code=${decoded.codeCode}`)
        error.code = QUALITY.BAD_EXEPTION
        pending.reject(error)
      } else {
        this.metrics.responses += 1
        pending.resolve(decoded)
      }
    }
  }

  readGroup(group) {
    return new Promise((resolve, reject) => {
      const txId = (this.txnId += 1) & 0xffff
      const request = buildReadRequest({
        unitId: group.unitId,
        functionCode: group.functionCode,
        address: group.address,
        quantity: group.quantity,
        transactionId: txId,
      })
      const timer = setTimeout(() => {
        this.pending.delete(txId)
        this.metrics.timeouts += 1
        this.metrics.failures += 1
        const error = new Error(`response timeout tx=${txId}`)
        error.code = QUALITY.BAD_TIMEOUT
        reject(error)
      }, this.responseTimeoutMs)

      this.pending.set(txId, {
        sentAt: Date.now(),
        timer,
        resolve: (decoded) => {
          try {
            if (!decoded.bytes || decoded.bytes.length < group.quantity * 2) {
              throw new Error("short modbus response")
            }
            for (const point of group.points) {
              this.metrics.samplesTotal += 1
              try {
                const registerOffset = (point.address - group.address) * 2
                const decodedPoint = decodedValue(point, decoded.bytes, registerOffset)
                if (!Number.isFinite(decodedPoint.value)) {
                  this.metrics.samplesBad += 1
                  this.persistSample({
                    ts: Date.now(),
                    point: point.code,
                    value: null,
                    qual: QUALITY.BAD_VALUE,
                    unit: point.unit,
                  })
                } else {
                  this.metrics.samplesGood += 1
                  this.persistSample({
                    ts: Date.now(),
                    point: point.code,
                    value: Number(decodedPoint.value).toFixed(4),
                    qual: QUALITY.GOOD,
                    unit: point.unit,
                  })
                }
              } catch (error) {
                this.metrics.samplesBad += 1
                this.persistSample({
                  ts: Date.now(),
                  point: point.code,
                  value: null,
                  qual: QUALITY.BAD_VALUE,
                  unit: point.unit,
                })
              }
            }
            resolve()
          } catch (error) {
            this.metrics.failures += 1
            reject(error)
          }
        },
        reject,
      })
      this.metrics.requests += 1
      this.metrics.bytesSent += request.length
      this.socket.write(request)
    })
  }

  persistSample(sample) {
    if (!this.sinkPath) return
    const line = `${JSON.stringify(sample)}\n`
    fs.appendFileSync(this.sinkPath, line)
    this.metrics.sinkBytes += line.length
  }

  async run(rounds) {
    this.metrics.rounds = rounds
    this.metrics.expectedSamples = rounds * this.points.length
    this.metrics.startedAt = Date.now()
    for (let round = 0; round < rounds; round += 1) {
      for (const group of this.groups) {
        try {
          await this.ensureConnected()
          await this.readGroup(group)
        } catch (error) {
          if (error.code === "CONNECT_TIMEOUT" || error.code === QUALITY.BAD_DISCONNECT) {
            this.socket = null
            await new Promise((done) => setTimeout(done, this.reconnectDelayMs))
          }
        }
      }
      if (this.pollIntervalMs > 0 && round < rounds - 1) {
        await new Promise((done) => setTimeout(done, this.pollIntervalMs))
      }
    }
    this.metrics.endedAt = Date.now()
    return this.snapshot()
  }

  snapshot() {
    const sorted = [...this.metrics.latencies].sort((a, b) => a - b)
    const percentile = (p) => {
      if (sorted.length === 0) return 0
      const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))
      return sorted[index]
    }
    const avg =
      sorted.length === 0 ? 0 : sorted.reduce((sum, value) => sum + value, 0) / sorted.length
    const round3 = (value) => Math.round(value * 1000) / 1000
    const expected = this.metrics.expectedSamples
    return {
      rounds: this.metrics.rounds,
      points: this.points.length,
      groups: this.groups.length,
      requests: this.metrics.requests,
      responses: this.metrics.responses,
      timeouts: this.metrics.timeouts,
      failures: this.metrics.failures,
      exceptions: this.metrics.exceptions,
      disconnects: this.metrics.disconnects,
      connectErrors: this.metrics.connectErrors,
      connectionCount: this.metrics.connectionCount,
      reconnectCount: this.metrics.reconnectCount,
      bytesSent: this.metrics.bytesSent,
      bytesRecived: this.metrics.bytesRecived,
      samplesTotal: this.metrics.samplesTotal,
      samplesGood: this.metrics.samplesGood,
      samplesBad: this.metrics.samplesBad,
      expectedSamples: expected,
      sinkBytes: this.metrics.sinkBytes,
      requestSuccessRate: this.metrics.requests === 0 ? 0 : round3(this.metrics.responses / this.metrics.requests),
      completeness: expected === 0 ? 0 : round3(this.metrics.samplesGood / expected),
      latencyAvgMs: round3(avg),
      latencyP95Ms: round3(percentile(0.95)),
      latencyMaxMs: round3(sorted.length === 0 ? 0 : sorted[sorted.length - 1]),
      elapsedMs: this.metrics.startedAt ? Date.now() - this.metrics.startedAt : 0,
    }
  }

  async close() {
    this.stopping = true
    const socket = this.socket
    this.socket = null
    if (socket && !socket.destroyed) {
      socket.destroy()
    }
  }
}
