import net from "node:net"
import {
  FUNCTION_CODES,
  buildExceptionResponse,
  encodeMbusTcp,
  encodePointValue,
  registerCountOf,
} from "./modbus.mjs"

function normalizePoins(points) {
  return points.map((point, index) => ({
    ...point,
    index,
    registerCount: registerCountOf(point),
  }))
}

export function startSimulator({ host = "127.0.0.1", port = 11502, points, dropRate = 0, disconnectRate = 0, delayMs = 0 } = {}) {
  const indexed = normalizePoins(points)
  const registerCount = Math.max(128, ...indexed.map((point) => point.address + point.registerCount + 1))
  const registerBuffer = Buffer.alloc(registerCount * 2)
  const sockets = new Set()
  const stats = {
    connections: 0,
    requests: 0,
    responses: 0,
    drops: 0,
    disconnects: 0,
    exceptions: 0,
    unsupported: 0,
  }

  function refill(level) {
    registerBuffer.fill(0)
    for (const point of indexed) {
      encodePointValue(point, level, registerBuffer)
    }
  }
  refill(0)

  function everyNth(rate) {
    if (!rate || rate <= 0) return 0
    return Math.max(2, Math.round(1 / rate))
  }
  const dropEvery = everyNth(dropRate)
  const disconnectEvery = everyNth(disconnectRate)
  let requestNumber = 0

  function buildReadPdu(functionCode, address, quantity) {
    if (address < 0 || address + quantity > registerCount) {
      return buildExceptionResponse(functionCode, 2)
    }
    if (functionCode === FUNCTION_CODES.READ_HOLDING_REGISTERS || functionCode === FUNCTION_CODES.READ_INPUT_REGISTERS) {
      const pdu = Buffer.alloc(2 + quantity * 2)
      pdu.writeUInt8(functionCode, 0)
      pdu.writeUInt8(quantity * 2, 1)
      registerBuffer.copy(pdu, 2, address * 2, address * 2 + quantity * 2)
      return pdu
    }
    if (functionCode === FUNCTION_CODES.READ_COILS || functionCode === FUNCTION_CODES.READ_DISCRETE_INPUTS) {
      const byteCount = Math.ceil(quantity / 8)
      const pdu = Buffer.alloc(2 + byteCount)
      pdu.writeUInt8(functionCode, 0)
      pdu.writeUInt8(byteCount, 1)
      for (let i = 0; i < quantity; i += 1) {
        const register = registerBuffer.readUInt16BE(Math.floor(address / 16) * 2)
        const bit = (register >> (address % 16)) & 1
        if (bit) {
          pdu[2 + Math.floor(i / 8)] |= 1 << (i % 8)
        }
      }
      return pdu
    }
    return buildExceptionResponse(functionCode, 1)
  }

  function handleFrame(socket, frame) {
    const transactionId = frame.readUInt16BE(0)
    const unitId = frame.readUInt8(6)
    const functionCode = frame.readUInt8(7)
    if (frame.length < 12) return
    const address = frame.readUInt16BE(8)
    const quantity = frame.readUInt16BE(10)
    requestNumber += 1
    stats.requests += 1

    if (disconnectEvery && requestNumber % disconnectEvery === 0) {
      stats.disconnects += 1
      socket.destroy()
      return
    }
    if (dropEvery && requestNumber % dropEvery === 0) {
      stats.drops += 1
      return
    }

    refill(Math.floor(requestNumber / 10))
    const pdu = buildReadPdu(functionCode, address, quantity)
    if ((pdu[0] & 0x80) !== 0) {
      stats.exceptions += 1
    } else {
      stats.responses += 1
    }
    const response = encodeMbusTcp(unitId, pdu, transactionId)
    if (delayMs > 0) {
      setTimeout(() => {
        if (!socket.destroyed) socket.write(response)
      }, delayMs)
    } else if (!socket.destroyed) {
      socket.write(response)
    }
  }

  const server = net.createServer((socket) => {
    sockets.add(socket)
    stats.connections += 1
    let pending = Buffer.alloc(0)
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk])
      while (pending.length >= 6) {
        const length = pending.readUInt16BE(4)
        const total = 6 + length
        if (total < 8 || pending.length < total) break
        const frame = pending.subarray(0, total)
        pending = pending.subarray(total)
        handleFrame(socket, frame)
      }
    })
    const cleanup = () => {
      sockets.delete(socket)
    }
    socket.on("close", cleanup)
    socket.on("error", cleanup)
  })

  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => {
      resolve({
        host,
        port,
        server,
        stats,
        snapshot() {
          return {
            ...stats,
            connectionsOpen: sockets.size,
            registers: registerCount,
          }
        },
        stop() {
          for (const socket of sockets) socket.destroy()
          return new Promise((done) => server.close(() => done()))
        },
      })
    })
  })
}
