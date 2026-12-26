import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

/** growth 路由统一错误出口：错误体固定 { code, message }，不泄露 SQL/堆栈 */
export function sendGrowthError(
  res: MedusaResponse,
  status: number,
  code: number,
  message: string
) {
  res.status(status).json({ code, message })
}

export function sendGrowthUnexpected(res: MedusaResponse, scope: string, error: unknown) {
  // 内部错误只进服务端日志，响应固定泛化文案，避免泄漏 SQL/约束/堆栈
  console.error(`[growth] ${scope} failed`, error)
  res.status(500).json({ code: 50001, message: "growth 服务暂时不可用，请稍后重试" })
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

/** 客户端 IP：仅当连接来自本机代理时才信任反代头，避免直连伪造 XFF 绕过限流 */
export function clientIp(req: MedusaRequest): string {
  const headers = (req.headers ?? {}) as Record<string, unknown>
  const socket = (req as unknown as { socket?: { remoteAddress?: string } }).socket
  const remote = socket?.remoteAddress ?? ""
  const fromLoopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1"
  if (fromLoopback) {
    const forwarded = headers["x-forwarded-for"]
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0].trim()
    }
    const realIp = headers["x-real-ip"]
    if (typeof realIp === "string" && realIp.trim()) return realIp.trim()
  }
  return remote || "unknown"
}

export function rateLimitKey(req: MedusaRequest, suffix?: string): string {
  return suffix ? `${clientIp(req)}|${suffix}` : clientIp(req)
}
