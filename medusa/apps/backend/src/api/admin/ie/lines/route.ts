import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * IE 产线拓扑代理：GET 透传 OFBiz /carpai/ie/v1/lines 列表过滤（facilityId/statusId），
 * POST 透传保存产线（carpaiIec2SaveLine，OFBiz 侧鉴权写权限）。
 * 本路由仅做会话代理与入参裁剪，OFBiz 为权威数据源。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  try {
    const result = await resolveOrgAdapter(req).listIeLines(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const key of [
    "lineId",
    "lineName",
    "facilityId",
    "taktMinutesPerPiece",
    "availableMinutesPerDay",
    "dailyDemand",
    "statusId",
    "remarks",
  ]) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) {
      payload[key] = value.trim()
    } else if (typeof value === "number" && Number.isFinite(value)) {
      payload[key] = value
    }
  }
  try {
    const result = await resolveOrgAdapter(req).saveIeLine(payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
