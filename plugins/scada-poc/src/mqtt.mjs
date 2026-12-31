/**
 * SCADA PoC - 自研 MQTT 3.1.1 客户端（无第三方依赖）。
 * 支持 CONNECT/CONNACK、PUBLISH QoS0/QoS1、PUBACK、PINGREQ/PINGRESP、DISCONNECT，
 * 以及指数退避重连、离线环形缓冲补传、QoS1 超时重发。
 */
import net from "node:net"

export const MQTT_PACKET_TYPE = {
  CONNECT: 1,
  CONNACK: 2,
  PUBLISH: 3,
  PUBACK: 4,
  PINGREQ: 12,
  PINGRESP: 13,
  DISCONNECT: 14,
}

export function encodeRemainingLength(length) {
  const bytes = []
  let value = length
  do {
    let byte = value % 128
    value = Math.floor(value / 128)
    if (value > 0) byte |= 0x80
    bytes.push(byte)
  } while (value > 0)
  return Buffer.from(bytes)
}

export function decodeRemainingLength(buffer, startOffset = 1) {
  let multiplier = 1
  let value = 0
  let index = startOffset
  for (let i = 0; i < 4; i += 1) {
    if (index >= buffer.length) return null
    const byte = buffer[index]
    index += 1
    value += (byte & 0x7f) * multiplier
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: index }
    }
    multiplier *= 128
  }
  return null
}

function encodeUtf8String(value) {
  const payload = Buffer.from(String(value), "utf8")
  const out = Buffer.alloc(2 + payload.length)
  out.writeUInt16BE(payload.length, 0)
  payload.copy(out, 2)
  return out
}

function encodePacket(type, flags, body) {
  const fixed = Buffer.from([((type << 4) | (flags & 0x0f)) & 0xff])
  return Buffer.concat([fixed, encodeRemainingLength(body.length), body])
}

export function encodeConnect({
  clientId,
  keepAliveSec = 30,
  cleanSession = true,
  username = null,
  password = null,
}) {
  const flags =
    (cleanSession ? 0x02 : 0) |
    (username !== null && username !== undefined ? 0x80 : 0) |
    (password !== null && password !== undefined ? 0x40 : 0)
  const parts = [
    encodeUtf8String("MQTT"),
    Buffer.from([4, flags]),
    Buffer.alloc(2),
    encodeUtf8String(clientId),
  ]
  parts[2].writeUInt16BE(keepAliveSec & 0xffff, 0)
  if (username !== null && username !== undefined) parts.push(encodeUtf8String(username))
  if (password !== null && password !== undefined) parts.push(encodeUtf8String(password))
  return encodePacket(MQTT_PACKET_TYPE.CONNECT, 0, Buffer.concat(parts))
}

export function encodePublish({
  topic,
  payload,
  qos = 0,
  retain = false,
  duplicate = false,
  packetId = 0,
}) {
  const flags = (duplicate ? 0x08 : 0) | ((qos & 0x03) << 1) | (retain ? 0x01 : 0)
  const bodyParts = [encodeUtf8String(topic)]
  if (qos > 0) {
    const id = Buffer.alloc(2)
    id.writeUInt16BE(packetId & 0xffff, 0)
    bodyParts.push(id)
  }
  bodyParts.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ""), "utf8"))
  return encodePacket(MQTT_PACKET_TYPE.PUBLISH, flags, Buffer.concat(bodyParts))
}

export function encodePuback(packetId) {
  const body = Buffer.alloc(2)
  body.writeUInt16BE(packetId & 0xffff, 0)
  return encodePacket(MQTT_PACKET_TYPE.PUBACK, 0, body)
}

export function encodeConnack(returnCode = 0, sessionPresent = false) {
  return encodePacket(MQTT_PACKET_TYPE.CONNACK, 0, Buffer.from([sessionPresent ? 1 : 0, returnCode & 0xff]))
}

export const PINGREQ_PACKET = Buffer.from([0xc0, 0x00])
export const PINGRESP_PACKET = Buffer.from([0xd0, 0x00])
export const DISCONNECT_PACKET = Buffer.from([0xe0, 0x00])

export function parsePackets(buffer) {
  const packets = []
  let offset = 0
  while (offset < buffer.length) {
    if (buffer.length - offset < 2) break
    const header = buffer[offset]
    const remaining = decodeRemainingLength(buffer, offset + 1)
    if (!remaining) break
    const totalLength = remaining.nextOffset + remaining.value
    if (buffer.length < totalLength) break
    const body = buffer.subarray(remaining.nextOffset, totalLength)
    const type = header >> 4
    const flags = header & 0x0f
    const packet = { type, flags, body }
    if (type === MQTT_PACKET_TYPE.CONNACK) {
      packet.sessionPresent = (body[0] & 0x01) === 1
      packet.returnCode = body[1] ?? 255
    } else if (type === MQTT_PACKET_TYPE.PUBLISH) {
      packet.duplicate = (flags & 0x08) !== 0
      packet.qos = (flags >> 1) & 0x03
      packet.retain = (flags & 0x01) !== 0
      const topicLength = body.readUInt16BE(0)
      packet.topic = body.subarray(2, 2 + topicLength).toString("utf8")
      let cursor = 2 + topicLength
      packet.packetId = 0
      if (packet.qos > 0) {
        packet.packetId = body.readUInt16BE(cursor)
        cursor += 2
      }
      packet.payload = body.subarray(cursor)
    } else if (type === MQTT_PACKET_TYPE.PUBACK) {
      packet.packetId = body.readUInt16BE(0)
    }
    packets.push(packet)
    offset = totalLength
  }
  return { packets, rest: buffer.subarray(offset) }
}

function round3(value) {
  return Math.round(value * 1000) / 1000
}

export class MqttClient {
  constructor({
    host = "127.0.0.1",
    port = 1883,
    clientId = `scada-poc-${process.pid}`,
    keepAliveSec = 30,
    username = null,
    password = null,
    reconnectBaseMs = 50,
    reconnectMaxMs = 2000,
    connectTimeoutMs = 1000,
    pubackTimeoutMs = 300,
    offlineBufferSize = 1000,
  } = {}) {
    this.host = host
    this.port = port
    this.clientId = clientId
    this.keepAliveSec = keepAliveSec
    this.username = username
    this.password = password
    this.reconnectBaseMs = reconnectBaseMs
    this.reconnectMaxMs = reconnectMaxMs
    this.connectTimeoutMs = connectTimeoutMs
    this.pubackTimeoutMs = pubackTimeoutMs
    this.offlineBufferSize = offlineBufferSize
    this.socket = null
    this.receiveBuffer = Buffer.alloc(0)
    this.connected = false
    this.stopped = false
    this.connecting = false
    this.nextPacketId = 1
    this.pending = new Map()
    this.offlineQueue = []
    this.reconnectTimer = null
    this.reconnectAttempt = 0
    this.keepAliveTimer = null
    this.metrics = {
      connectAttempts: 0,
      connects: 0,
      disconnects: 0,
      reconnectAttempts: 0,
      publishesQos0: 0,
      publishesQos1: 0,
      pubacksReceived: 0,
      queuedOffline: 0,
      replayedOffline: 0,
      droppedOffline: 0,
      qos1Retransmits: 0,
      bytesSent: 0,
      bytesReceived: 0,
      offlineQueuePeak: 0,
      backoffDelays: [],
      connectedAt: null,
      disconnectedAt: null,
    }
  }

  nextId() {
    const id = this.nextPacketId
    this.nextPacketId = this.nextPacketId >= 65535 ? 1 : this.nextPacketId + 1
    return id
  }

  publish(topic, payload, { qos = 0, retain = false } = {}) {
    const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ""), "utf8")
    if (this.connected && this.socket && !this.socket.destroyed) {
      return this.sendPublish({ topic, payload: body, qos, retain, duplicate: false })
    }
    return this.enqueueOffline({ topic, payload: body, qos, retain })
  }

  enqueueOffline(item) {
    this.metrics.queuedOffline += 1
    return new Promise((resolve, reject) => {
      const entry = { ...item, resolve, reject, duplicate: false }
      if (this.offlineQueue.length >= this.offlineBufferSize) {
        const dropped = this.offlineQueue.shift()
        this.metrics.droppedOffline += 1
        dropped.reject(new Error("offline ring buffer overflow"))
      }
      this.offlineQueue.push(entry)
      this.metrics.offlineQueuePeak = Math.max(this.metrics.offlineQueuePeak, this.offlineQueue.length)
    })
  }

  sendPublish(item) {
    return new Promise((resolve, reject) => {
      const packetId = item.qos > 0 ? this.nextId() : 0
      const entry = {
        ...item,
        packetId,
        resolve,
        reject,
        attempts: 0,
        timer: null,
      }
      if (item.qos > 0) {
        this.pending.set(packetId, entry)
        this.armPubackTimer(entry)
        this.metrics.publishesQos1 += 1
      } else {
        this.metrics.publishesQos0 += 1
      }
      this.writePublishPacket(entry)
      if (item.qos === 0) resolve()
    })
  }

  writePublishPacket(entry) {
    if (!this.socket || this.socket.destroyed) return
    const packet = encodePublish({
      topic: entry.topic,
      payload: entry.payload,
      qos: entry.qos,
      retain: entry.retain,
      duplicate: entry.duplicate,
      packetId: entry.packetId,
    })
    this.metrics.bytesSent += packet.length
    this.socket.write(packet)
    entry.attempts += 1
  }

  armPubackTimer(entry) {
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      if (!this.pending.has(entry.packetId)) return
      if (!this.connected || !this.socket || this.socket.destroyed) return
      entry.duplicate = true
      this.metrics.qos1Retransmits += 1
      this.writePublishPacket(entry)
      this.armPubackTimer(entry)
    }, this.pubackTimeoutMs)
  }

  start() {
    this.stopped = false
    this.connect().catch(() => {
      this.scheduleReconnect()
    })
  }

  async waitForConnected(timeoutMs = 3000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (this.connected && this.socket && !this.socket.destroyed) return true
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return false
  }

  connect() {
    if (this.stopped) return Promise.reject(new Error("client stopped"))
    if (this.connected && this.socket && !this.socket.destroyed) return Promise.resolve()
    if (this.connecting) return Promise.resolve()
    this.connecting = true
    this.metrics.connectAttempts += 1
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.port })
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.connecting = false
        socket.destroy()
        reject(new Error("mqtt connect timeout"))
      }, this.connectTimeoutMs)

      socket.once("connect", () => {
        if (this.stopped) {
          socket.destroy()
          return
        }
        const connectPacket = encodeConnect({
          clientId: this.clientId,
          keepAliveSec: this.keepAliveSec,
          username: this.username,
          password: this.password,
        })
        this.metrics.bytesSent += connectPacket.length
        socket.write(connectPacket)
      })
      socket.once("error", (error) => {
        if (!settled) {
          settled = true
          this.connecting = false
          clearTimeout(timer)
          reject(error)
        }
      })
      socket.once("close", () => {
        if (!settled) {
          settled = true
          this.connecting = false
          clearTimeout(timer)
          reject(new Error("mqtt connection closed during handshake"))
        }
      })

      this.attachHandshake(socket, () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.connecting = false
        resolve()
      }, (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.connecting = false
        reject(error)
      })
    })
  }

  attachHandshake(socket, onReady, onError) {
    let handshakeDone = false
    let buffer = Buffer.alloc(0)

    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      this.metrics.bytesReceived += chunk.length
      const parsed = parsePackets(buffer)
      buffer = parsed.rest
      for (const packet of parsed.packets) {
        if (packet.type === MQTT_PACKET_TYPE.CONNACK && !handshakeDone) {
          if (packet.returnCode !== 0) {
            socket.destroy()
            onError(new Error(`mqtt connack returnCode=${packet.returnCode}`))
            return
          }
          handshakeDone = true
          socket.removeListener("data", onData)
          this.socket = socket
          this.receiveBuffer = buffer
          this.connected = true
          this.metrics.connects += 1
          this.metrics.connectedAt = Date.now()
          this.reconnectAttempt = 0
          this.attachConnectedSocket(socket)
          this.startKeepAlive()
          onReady()
          this.flushAfterConnect()
          return
        }
      }
    }
    socket.on("data", onData)
  }

  attachConnectedSocket(socket) {
    this.socket = socket
    socket.removeAllListeners("data")
    socket.removeAllListeners("error")
    socket.removeAllListeners("close")
    if (this.receiveBuffer.length > 0) {
      this.processIncoming(this.receiveBuffer)
      this.receiveBuffer = Buffer.alloc(0)
    }
    socket.on("data", (chunk) => {
      this.metrics.bytesReceived += chunk.length
      this.receiveBuffer = Buffer.concat([this.receiveBuffer, chunk])
      this.processIncoming(this.receiveBuffer)
    })
    socket.on("error", () => {
      // close handler schedules reconnect
    })
    socket.on("close", () => {
      this.handleDisconnect()
    })
  }

  processIncoming(buffer) {
    const parsed = parsePackets(buffer)
    this.receiveBuffer = parsed.rest
    for (const packet of parsed.packets) {
      this.handlePacket(packet)
    }
  }

  handlePacket(packet) {
    if (packet.type === MQTT_PACKET_TYPE.PUBACK) {
      const entry = this.pending.get(packet.packetId)
      if (entry) {
        this.pending.delete(packet.packetId)
        if (entry.timer) clearTimeout(entry.timer)
        this.metrics.pubacksReceived += 1
        entry.resolve()
      }
    } else if (packet.type === MQTT_PACKET_TYPE.PINGRESP) {
      // keepalive acknowledged
    }
  }

  startKeepAlive() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer)
    const intervalMs = Math.max(1000, Math.floor((this.keepAliveSec * 1000) / 2))
    this.keepAliveTimer = setInterval(() => {
      if (this.connected && this.socket && !this.socket.destroyed) {
        this.metrics.bytesSent += PINGREQ_PACKET.length
        this.socket.write(PINGREQ_PACKET)
      }
    }, intervalMs)
    if (this.keepAliveTimer.unref) this.keepAliveTimer.unref()
  }

  handleDisconnect() {
    if (!this.connected) return
    this.connected = false
    this.metrics.disconnects += 1
    this.metrics.disconnectedAt = Date.now()
    this.socket = null
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
    // 将未确认的 QoS1 放回离线队列头部，重连后以 DUP 重发
    const pendingEntries = [...this.pending.values()]
    this.pending.clear()
    for (const entry of pendingEntries) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.duplicate = true
      this.offlineQueue.unshift(entry)
    }
    if (!this.stopped) {
      this.scheduleReconnect()
    }
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return
    this.metrics.reconnectAttempts += 1
    const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.metrics.backoffDelays.push(delay)
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null
      if (this.stopped) return
      try {
        await this.connect()
      } catch {
        this.scheduleReconnect()
      }
    }, delay)
  }

  flushAfterConnect() {
    const queue = this.offlineQueue
    this.offlineQueue = []
    for (const item of queue) {
      if (item.qos > 0) {
        const packetId = this.nextId()
        const entry = {
          ...item,
          packetId,
          attempts: 0,
          timer: null,
        }
        this.pending.set(packetId, entry)
        this.armPubackTimer(entry)
        this.metrics.replayedOffline += 1
        this.writePublishPacket(entry)
      } else {
        const packet = encodePublish({
          topic: item.topic,
          payload: item.payload,
          qos: 0,
          retain: item.retain,
          duplicate: false,
        })
        this.metrics.bytesSent += packet.length
        this.socket.write(packet)
        this.metrics.replayedOffline += 1
        item.resolve()
      }
    }
  }

  async waitForIdle(timeoutMs = 2000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (this.offlineQueue.length === 0 && this.pending.size === 0 && this.connected) {
        return true
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return false
  }

  snapshot() {
    return {
      connected: this.connected,
      pendingQos1: this.pending.size,
      offlineQueueLength: this.offlineQueue.length,
      ...this.metrics,
      backoffDelays: [...this.metrics.backoffDelays],
      avgBackoffDelayMs:
        this.metrics.backoffDelays.length === 0
          ? 0
          : round3(
              this.metrics.backoffDelays.reduce((sum, value) => sum + value, 0) /
                this.metrics.backoffDelays.length
            ),
    }
  }

  async close() {
    this.stopped = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer)
    }
    this.pending.clear()
    const socket = this.socket
    this.connected = false
    this.socket = null
    if (socket && !socket.destroyed) {
      try {
        this.metrics.bytesSent += DISCONNECT_PACKET.length
        socket.write(DISCONNECT_PACKET)
      } catch {
        // ignore close write error
      }
      await new Promise((resolve) => {
        socket.once("close", resolve)
        socket.destroy()
        setTimeout(resolve, 50)
      })
    }
  }
}
