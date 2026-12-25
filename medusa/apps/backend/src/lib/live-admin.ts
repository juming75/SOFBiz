import type { MedusaResponse } from "@medusajs/framework/http"
import { OfbizApiError } from "../modules/ofbiz-adapter/client"

/** 管理端直播路由的统一错误出口：OFBiz 业务错误透传 code/httpStatus，其余收敛 500 */
export function sendLiveAdminError(res: MedusaResponse, error: unknown) {
  if (error instanceof OfbizApiError) {
    res.status(error.httpStatus || 500).json({
      code: error.code,
      message: error.message,
    })
    return
  }
  res.status(500).json({
    code: 50001,
    message: error instanceof Error ? error.message : "Internal server error",
  })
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

/** req.params 在 Medusa 路由里是普通对象，统一按字符串读取 */
export function pathParam(req: { params?: Record<string, unknown> }, key: string): string {
  const value = req.params?.[key]
  return typeof value === "string" ? value : ""
}
