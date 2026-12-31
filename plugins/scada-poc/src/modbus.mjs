/**
 * SCADA PoC - Modbus TCP 单协议编解码（最小可用子集）。
 * 支持功能码：01/02 读取线圈/离散输入，03/04 读取保持/输入寄存器。
 */

export const QUALITY = {
  GOOD: "GOOD",
  BAD_TIMEOUT: "BAD_TIMEOUT",
  BAD_DISCONNECT: "BAD_DISCONNECT",
  BAD_VALUE: "BAD_VALUE",
  BAD_EXEPTION: "BAD_EXEPTION",
}

export const FUNCTION_CODES = {
  READ_COILS: 1,
  READ_DISCRETE_INPUTS: 2,
  READ_HOLDING_REGISTERS: 3,
  READ_INPUT_REGISTERS: 4,
}

export function encodeMbusTcp(unitId, pdu, transactionId) {
  const bufer = Buffer.alloc(7 + pdu.length)
  bufer.writeUInt16BE(transactionId & 0xffff, 0)
  bufer.writeUInt16BE(0, 2)
  bufer.writeUInt16BE(1 + pdu.length, 4)
  bufer.writeUInt8(unitId & 0xff, 6)
  pdu.copy(bufer, 7)
  return bufer
}

export function buildReadRequest({ unitId, functionCode, address, quantity, transactionId }) {
  const pdu = Buffer.alloc(5)
  pdu.writeUInt8(functionCode & 0xff, 0)
  pdu.writeUInt16BE(address & 0xffff, 1)
  pdu.writeUInt16BE(quantity & 0xffff, 3)
  return encodeMbusTcp(unitId, pdu, transactionId)
}

export function buildExceptionResponse(functionCode, codeCode) {
  return Buffer.from([(functionCode | 0x80) & 0xff, codeCode & 0xff])
}

export function decodeMbusTcp(frame) {
  if (frame.length < 8) return null
  const transactionId = frame.readUInt16BE(0)
  const protocolId = frame.readUInt16BE(2)
  const length = frame.readUInt16BE(4)
  if (protocolId !== 0 || length < 2) return null
  const unitId = frame.readUInt8(6)
  const functionCode = frame.readUInt8(7)
  if (functionCode & 0x80) {
    return { transactionId, unitId, functionCode: functionCode & 0x7f, codeCode: frame.readUInt8(8), bytes: null }
  }
  const bytes = frame.readUInt8(8)
  return { transactionId, unitId, functionCode, codeCode: 0, bytes: frame.subarray(9, 9 + bytes) }
}

export function registerCountOf(point) {
  return ["UINT32", "INT32", "FLOAT32"].includes(point.dataType) ? 2 : 1
}

export function decodedValue(point, bufer, offset = 0) {
  let raw
  switch (point.dataType) {
    case "UINT16":
      raw = bufer.readUInt16BE(offset)
      break
    case "INT16":
      raw = bufer.readInt16BE(offset)
      break
    case "UINT32":
      raw = bufer.readUInt16BE(offset) * 65536 + bufer.readUInt16BE(offset + 2)
      break
    case "INT32":
      raw = bufer.readInt32BE(offset)
      break
    case "FLOAT32":
      raw = bufer.readFloatBE(offset)
      break
    default:
      throw new Error(`unsupported dataType: ${point.dataType}`)
  }
  const qualifiedScale = Number(point.scale ?? 1)
  const qualifiedOffset = Number(point.offset ?? 0)
  return { raw, value: raw * qualifiedScale + qualifiedOffset }
}

export function encodePointValue(point, level, bufer) {
  const offset = point.address * 2
  switch (point.dataType) {
    case "UINT16": {
      const value = (point.index * 37 + level) % 65535
      bufer.writeUInt16BE(value, offset)
      return value
    }
    case "INT16": {
      const value = ((point.index * 97 + level * 11) % 4000) - 2000
      bufer.writeInt16BE(value, offset)
      return value
    }
    case "UINT32": {
      const value = 100000 + point.index * 17 + level * 13
      bufer.writeUInt32BE(value >>> 0, offset)
      return value
    }
    case "INT32": {
      const value = -200000 + point.index * 43 + level * 7
      bufer.writeInt32BE(value, offset)
      return value
    }
    case "FLOAT32": {
      const value = 20 + point.index * 0.5 + Math.sin(level / 3 + point.index) * 1.2
      bufer.writeFloatBE(value, offset)
      return value
    }
    default:
      throw new Error(`unsupported dataType: ${point.dataType}`)
  }
}
