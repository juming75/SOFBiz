import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

/**
 * channel-hub 路由统一错误出口：错误体固定 { code, message }（可附带 errors/listing 等补充字段），
 * 不泄露 SQL/堆栈；错误码严格使用 contracts/errors/error-codes.md §2.4 已登记码。
 */
export function sendChannelError(
  res: MedusaResponse,
  status: number,
  code: number,
  message: string,
  extra?: Record<string, unknown>
) {
  res.status(status).json({ code, message, ...(extra ?? {}) })
}

export function sendChannelUnexpected(res: MedusaResponse, scope: string, error: unknown) {
  console.error(`[channel-hub] ${scope} failed`, error)
  res.status(500).json({ code: 50001, message: "channel-hub 服务暂时不可用，请稍后重试" })
}

export function queryString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim()
  return undefined
}

export function queryInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Math.floor(Number(value))
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

export function pathParam(req: { params?: Record<string, unknown> }, key: string): string {
  const value = req.params?.[key]
  return typeof value === "string" ? value : ""
}

export function bodyObject(req: MedusaRequest): Record<string, unknown> {
  const body = (req as unknown as { body?: unknown }).body
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {}
}

export function headerValue(req: MedusaRequest, name: string): string | undefined {
  const headers = (req.headers ?? {}) as Record<string, unknown>
  const raw = headers[name.toLowerCase()]
  if (typeof raw === "string" && raw.trim()) return raw.trim()
  if (Array.isArray(raw) && typeof raw[0] === "string" && raw[0].trim()) return raw[0].trim()
  return undefined
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error) return false
  const candidate = error as { code?: unknown; message?: unknown; driverError?: { code?: unknown; message?: unknown } }
  const codes = [candidate.code, candidate.driverError?.code]
  if (codes.some((code) => String(code) === "23505")) return true
  const message = [
    typeof candidate.message === "string" ? candidate.message : "",
    typeof candidate.driverError?.message === "string" ? candidate.driverError.message : "",
  ].join(" ")
  return /duplicate key|unique constraint|already exists/i.test(message)
}
