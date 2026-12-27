import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type {
  ErpChannelAllocationCreateRequest,
  ErpChannelAllocationDocument,
  ErpChannelAllocationList,
  ErpChannelAllocationReleaseRequest,
  ErpChannelInventoryResponse,
  ErpChannelReconcileResponse,
} from "../../modules/ofbiz-adapter/types"
import { enforceChannelStoreScope } from "../authz"
import { sendChannelError } from "./http"
import type { ChannelAccountRecord, ChannelHubServiceLike } from "./types"

export interface OfbizChannelProxyLike {
  getChannelInventory: (
    channelCode: string,
    productId: string,
    params?: { facilityId?: string; buffer?: number; inventoryMode?: string }
  ) => Promise<ErpChannelInventoryResponse>
  listChannelAllocations: (
    channelCode: string,
    params?: { productId?: string; facilityId?: string; statusId?: string; limit?: number }
  ) => Promise<ErpChannelAllocationList>
  createChannelAllocation: (
    channelCode: string,
    payload: ErpChannelAllocationCreateRequest
  ) => Promise<ErpChannelAllocationDocument>
  releaseChannelAllocation: (
    channelCode: string,
    allocationId: string,
    payload: ErpChannelAllocationReleaseRequest
  ) => Promise<ErpChannelAllocationDocument>
  reconcileChannel: (
    channelCode: string,
    params?: { productId?: string }
  ) => Promise<ErpChannelReconcileResponse>
}

export function resolveOfbizProxy(req: MedusaRequest): OfbizChannelProxyLike {
  return req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as OfbizChannelProxyLike
}

export function bodyString(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return undefined
}

/** 将 OFBiz 业务错误（OfbizApiError）透传为 Admin 错误体；未知错误返回 502/50202。 */
export function sendOfbizProxyError(res: MedusaResponse, error: unknown, fallbackCode = 50202) {
  if (error instanceof OfbizApiError) {
    const status =
      Number.isInteger(error.httpStatus) && error.httpStatus >= 400 && error.httpStatus < 600
        ? error.httpStatus
        : 502
    sendChannelError(res, status, error.code, error.message)
    return
  }
  console.error("[channel-hub] ofbiz proxy failed", error)
  const message = error instanceof Error ? error.message : String(error)
  sendChannelError(res, 502, fallbackCode, message.slice(0, 500))
}

export async function loadChannelOr404(
  req: MedusaRequest,
  service: ChannelHubServiceLike,
  res: MedusaResponse,
  id: string
): Promise<ChannelAccountRecord | null> {
  const channel = await service.findChannelAccountById(id)
  if (!channel) {
    sendChannelError(res, 404, 40417, `渠道档案不存在: ${id}`)
    return null
  }
  const scope = await enforceChannelStoreScope(req, channel)
  if (!scope.allowed) {
    sendChannelError(res, scope.statusCode, scope.code, scope.message)
    return null
  }
  return channel
}

/** 渠道必须映射到 OFBiz 渠道短码才能代理分配桶；否则 422/42241。 */
export function requireOfbizChannelCode(
  channel: ChannelAccountRecord,
  res: MedusaResponse
): string | null {
  const code = (channel.ofbiz_channel_code ?? "").trim().toUpperCase()
  if (!code) {
    sendChannelError(res, 422, 42241, `渠道未映射 ofbizChannelCode: ${channel.code}`)
    return null
  }
  return code
}
