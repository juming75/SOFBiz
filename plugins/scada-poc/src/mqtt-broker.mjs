import net from "node:net"
import {
  MQTT_PACKET_TYPE,
  PINGRESP_PACKET,
  encodeConnack,
  encodePuback,
  parsePackets,
} from "./mqtt.mjs"

export function startMqttBroker({
  host = "127.0.0.1",
  port = 11883,
  refuseConnections = 0,
  dropFirstPuback = false,
  disconnectAfterPublishes = 0,
  ackDelayMs = 0,
} = {}) {
  const sockets = new Set()
  const messages = []
  const stats = {
    connectionAttempts: 0,
    refusedConnections: 0,
    acceptedConnections: 0,
    connects: 0,
    publishesReceived: 0,
    qos0Received: 0,
    qos1Received: 0,
    duplicatePublishes: 0,
    pubacksSent: 0,
    droppedPubacks: 0,
    forcedDisconnects: 0,
    pingsReceived: 0,
  }
  let droppedFirstPuback = false

  function sendPuback(socket, packetId) {
    const ack = encodePuback(packetId)
    if (ackDelayMs > 0) {
      setTimeout(() => {
        if (!socket.destroyed) {
          stats.pubacksSent += 1
          socket.write(ack)
        }
      }, ackDelayMs)
    } else if (!socket.destroyed) {
      stats.pubacksSent += 1
      socket.write(ack)
    }
  }

  function handlePacket(socket, packet) {
    if (packet.type === MQTT_PACKET_TYPE.CONNECT) {
      stats.connects += 1
      socket.write(encodeConnack(0, false))
      return
    }
    if (packet.type === MQTT_PACKET_TYPE.PINGREQ) {
      stats.pingsReceived += 1
      if (!socket.destroyed) socket.write(PINGRESP_PACKET)
      return
    }
    if (packet.type === MQTT_PACKET_TYPE.DISCONNECT) {
      socket.end()
      return
    }
    if (packet.type !== MQTT_PACKET_TYPE.PUBLISH) return
    stats.publishesReceived += 1
    if (packet.qos === 0) stats.qos0Received += 1
    if (packet.qos === 1) stats.qos1Received += 1
    if (packet.duplicate) stats.duplicatePublishes += 1
    messages.push({
      topic: packet.topic,
      payload: packet.payload.toString("utf8"),
      qos: packet.qos,
      duplicate: packet.duplicate,
      packetId: packet.packetId,
      at: Date.now(),
    })
    if (disconnectAfterPublishes > 0 && stats.publishesReceived === disconnectAfterPublishes) {
      stats.forcedDisconnects += 1
      socket.destroy()
      return
    }
    if (packet.qos === 1) {
      if (dropFirstPuback && !droppedFirstPuback) {
        droppedFirstPuback = true
        stats.droppedPubacks += 1
        return
      }
      sendPuback(socket, packet.packetId)
    }
  }

  const server = net.createServer((socket) => {
    stats.connectionAttempts += 1
    if (stats.connectionAttempts <= refuseConnections) {
      stats.refusedConnections += 1
      socket.destroy()
      return
    }
    stats.acceptedConnections += 1
    sockets.add(socket)
    let buffer = Buffer.alloc(0)
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      const parsed = parsePackets(buffer)
      buffer = parsed.rest
      for (const packet of parsed.packets) {
        if (socket.destroyed) break
        handlePacket(socket, packet)
      }
    })
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => sockets.delete(socket))
  })

  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => {
      resolve({
        host,
        port,
        server,
        snapshot() {
          return { ...stats, openConnections: sockets.size, messagesStored: messages.length }
        },
        getMessages() {
          return messages
        },
        stop() {
          for (const socket of sockets) socket.destroy()
          return new Promise((done) => server.close(() => done()))
        },
      })
    })
  })
}
