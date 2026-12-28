import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHANNEL_HUB_MODULE } from "../../../../../../../modules/channel-hub"
import {
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../../lib/channel-hub/http"
import {
  UnknownAdapterError,
  resolveAdapter,
  type QueryGraphFn,
} from "../../../../../../../lib/channel-hub/adapters"
import { loadChannelOr404 } from "../../../../../../../lib/channel-hub/ofbiz-proxy"
import { evaluateListingCompliance, type ListingComplianceOutcome } from "../../../../../../../lib/channel-hub/compliance-gate"
import { resolveSellerComplianceAdapter } from "../../../../../../../lib/seller/compliance-proxy"
import {
  listingToSnapshot,
  type ChannelHubServiceLike,
  type ValidationResult,
} from "../../../../../../../lib/channel-hub/types"
import { validateListingSnapshot } from "../../../../../../../lib/channel-hub/validation"

function nextStatusOnFailure(current: string): string {
  if (current === "DRAFT") return "DRAFT"
  if (current === "REJECTED") return "REJECTED"
  if (current === "ONLINE" || current === "SUBMITTING") return current
  return "REJECTED"
}

function summarizeErrors(result: ValidationResult): string {
  const text = result.errors.map((item) => item.message).join("；")
  return text.length > 1000 ? `${text.slice(0, 1000)}…` : text || "渠道 Listing 预检失败"
}

function queryGraphFromReq(req: MedusaRequest): QueryGraphFn | undefined {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as {
      graph?: (input: unknown) => Promise<{ data: Array<Record<string, unknown>> }>
    }
    if (!query || typeof query.graph !== "function") return undefined
    return (input) => query.graph!(input)
  } catch {
    return undefined
  }
}

/**
 * A7: POST /admin/channels/[id]/listings/[listingId]/validate
 * 调用适配器预检并落校验结果：
 * - 成功：status=READY（ONLINE/SUBMITTING 保持原状态），last_error=null，last_synced_at=now；
 * - 失败：返回 422/42242 + errors 列表，status 保持 DRAFT/REJECTED（其余转 REJECTED），写入 last_error；
 * - 渠道不存在 40417；Listing 不存在 40418；未知适配器 42241。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const listingId = pathParam(req, "listingId")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const listing = await service.findChannelListingById(listingId, channel.id)
    if (!listing) {
      sendChannelError(res, 404, 40418, `渠道 Listing 不存在: ${listingId}`)
      return
    }

    const snapshot = listingToSnapshot(listing, channel)
    const localResult = validateListingSnapshot(snapshot, channel.config)
    if (!localResult.ok) {
      const updated = await service.updateChannelListings({
        id: listing.id,
        status: nextStatusOnFailure(listing.status),
        last_error: summarizeErrors(localResult),
      })
      sendChannelError(res, 422, 42242, "渠道 Listing 预检失败", {
        errors: localResult.errors,
        listing: updated,
      })
      return
    }

    // Task 8：合规门禁接入（已复核必需证据缺失 BLOCK；未复核/过期/暂无规则 WARN 不阻断）
    let compliance: ListingComplianceOutcome
    try {
      const complianceAdapter = resolveSellerComplianceAdapter(req)
      compliance = await evaluateListingCompliance(complianceAdapter, {
        channelId: channel.id,
        listingId: listing.id,
        productId: listing.ofbiz_product_id,
        channelCode: channel.ofbiz_channel_code ?? channel.code,
        channelConfig: channel.config,
        attributeOverrides: listing.attribute_overrides,
        requestBody: (req.body ?? {}) as Record<string, unknown>,
        listingVersion: listing.listing_version,
      })
    } catch (error) {
      compliance = {
        result: "WARN" as const,
        summary: `合规门禁服务暂不可用：${error instanceof Error ? error.message : String(error)}（不影响既有预检，不直接阻断）`,
        warnings: [
          {
            code: "COMPLIANCE_UNAVAILABLE",
            message: error instanceof Error ? error.message : String(error),
          },
        ],
        gaps: [],
        gateCheckId: null,
        lookupStatus: null,
        context: {},
      }
    }
    if (compliance.result === "BLOCK") {
      const updated = await service.updateChannelListings({
        id: listing.id,
        status: nextStatusOnFailure(listing.status),
        last_error: compliance.summary,
      })
      sendChannelError(res, 422, 42242, "渠道 Listing 预检失败", {
        errors: [{ field: "compliance", message: compliance.summary }],
        compliance,
        listing: updated,
      })
      return
    }

    let adapter
    try {
      adapter = resolveAdapter(channel.adapter_key, { queryGraph: queryGraphFromReq(req) })
    } catch (error) {
      if (error instanceof UnknownAdapterError) {
        const updated = await service.updateChannelListings({
          id: listing.id,
          last_error: error.message,
        })
        sendChannelError(res, 422, 42241, error.message, { listing: updated })
        return
      }
      throw error
    }

    let adapterResult: ValidationResult
    try {
      adapterResult = await adapter.validateListing(snapshot)
    } catch (error) {
      adapterResult = {
        ok: false,
        errors: [
          {
            field: "adapter",
            message: error instanceof Error ? error.message : String(error),
          },
        ],
      }
    }

    if (!adapterResult.ok) {
      const updated = await service.updateChannelListings({
        id: listing.id,
        status: nextStatusOnFailure(listing.status),
        last_error: summarizeErrors(adapterResult),
      })
      sendChannelError(res, 422, 42242, "渠道 Listing 预检失败", {
        errors: adapterResult.errors,
        listing: updated,
      })
      return
    }

    const nextStatus =
      listing.status === "ONLINE" || listing.status === "SUBMITTING" ? listing.status : "READY"
    const updated = await service.updateChannelListings({
      id: listing.id,
      status: nextStatus,
      last_error: null,
      last_synced_at: new Date(),
    })
    res.json({
      listing: updated,
      valid: true,
      errors: [],
      details: adapterResult.details ?? null,
      compliance,
    })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.listings.validate", error)
  }
}
