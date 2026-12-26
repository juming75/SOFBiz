import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import { LIVE_ATTRIBUTION_MODULE } from "../../../../modules/live-attribution"
import { ensureOfbizOrderAndAttribution } from "../../../../lib/live-attribution-bridge"
import type { LiveReconcileResult } from "../../../../modules/ofbiz-adapter/live-types"
import { queryInt, queryString, sendLiveAdminError } from "../../../../lib/live-admin"
import {
  liveAdminStoreIsolationEnabled,
  requireLiveSessionAccess,
  type LiveAdminGuardAdapter,
} from "../../../../lib/live-admin-guard"

interface AttributionRow {
  id: string
  order_id: string
  cart_id: string | null
  live_session_id: string
  live_room_id: string | null
  anchor_type: string
  status: "pending" | "synced" | "failed"
  ofbiz_order_id: string | null
  ofbiz_synced_at: Date | null
  last_error: string | null
  created_at: Date
}

interface AttributionSummary {
  total: number
  byStatus: Record<string, number>
  bySession: Record<string, { total: number; synced: number; failed: number; pending: number }>
}

interface AttributionServiceLike {
  listLiveOrderAttributions(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<AttributionRow[]>
  retrieveLiveOrderAttribution(id: string): Promise<AttributionRow>
  updateLiveOrderAttributions(input: Record<string, unknown>): Promise<unknown>
  summarize(filter: { live_session_id?: string; status?: string }): Promise<AttributionSummary>
}

interface AdapterLike {
  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: { channelOrderId?: string; liveRoomId?: string; anchorType?: string }
  ): Promise<{ orderId: string }>
  reconcileLiveCounts(liveSessionId: string): Promise<LiveReconcileResult>
}

/**
 * GET /admin/live/attributions?session_id=&status=&limit=
 * 直播订单归因列表 + 汇总（按场次/状态统计，供运营对账与失败排查）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  try {
    const service = req.scope.resolve(LIVE_ATTRIBUTION_MODULE) as AttributionServiceLike
    const sessionId = queryString(req.query.session_id)
    const status = queryString(req.query.status)
    const limit = queryInt(req.query.limit, 50, 1, 200)

    if (liveAdminStoreIsolationEnabled()) {
      if (!sessionId) {
        res.status(400).json({ code: 40001, message: "多店隔离下需指定 session_id" })
        return
      }
      const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
      if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    }

    const filter: Record<string, unknown> = {}
    if (sessionId) filter.live_session_id = sessionId
    if (status) filter.status = status

    const items = await service.listLiveOrderAttributions(filter, {
      order: { created_at: "DESC" },
      take: limit,
    })
    const summary = await service.summarize(sessionId ? { live_session_id: sessionId } : {})
    res.json({ items, count: items.length, summary })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/**
 * POST /admin/live/attributions
 * - { action: "retry", attribution_id }：重放单条失败归因到 OFBiz（幂等，OFBiz 已记录时返回 alreadyRecorded）。
 * - { action: "reconcile", live_session_id }：按归因订单重算 OFBiz 小黄车计数（对账/补偿）。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const action = typeof body.action === "string" ? body.action : ""
  const service = req.scope.resolve(LIVE_ATTRIBUTION_MODULE) as AttributionServiceLike
  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike

  try {
    if (action === "retry") {
      const attributionId = typeof body.attribution_id === "string" ? body.attribution_id : ""
      if (!attributionId) {
        res.status(400).json({ code: 40001, message: "缺少 attribution_id" })
        return
      }
      const record = await service.retrieveLiveOrderAttribution(attributionId)
      if (!record) {
        res.status(404).json({ code: 40401, message: `归因记录不存在: ${attributionId}` })
        return
      }
      if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, record.live_session_id))) return
      if (record.status === "synced") {
        res.json({ record, alreadySynced: true })
        return
      }
      try {
        const result = await ensureOfbizOrderAndAttribution(req.scope, {
          orderId: record.order_id,
          liveSessionId: record.live_session_id,
          liveRoomId: record.live_room_id,
          anchorType: record.anchor_type || "ROBOT",
        })
        const updated = await service.updateLiveOrderAttributions({
          id: record.id,
          status: "synced",
          ofbiz_order_id: result?.orderId ?? null,
          ofbiz_synced_at: new Date(),
          last_error: null,
        })
        res.json({ record: updated, synced: true })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const updated = await service.updateLiveOrderAttributions({
          id: record.id,
          status: "failed",
          last_error: message.slice(0, 500),
        })
        res.status(502).json({ code: 50202, message, record: updated })
      }
      return
    }

    if (action === "reconcile") {
      const sessionId = typeof body.live_session_id === "string" ? body.live_session_id : ""
      if (!sessionId) {
        res.status(400).json({ code: 40001, message: "缺少 live_session_id" })
        return
      }
      if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
      const result = await adapter.reconcileLiveCounts(sessionId)
      res.json({ result })
      return
    }

    res.status(400).json({
      code: 40001,
      message: "action 必须为 retry 或 reconcile",
    })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
