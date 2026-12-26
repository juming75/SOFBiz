import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import type { LiveRoomDto, LiveSessionDto } from "../../../../modules/ofbiz-adapter/live-types"
import { queryString, sendLiveAdminError } from "../../../../lib/live-admin"
import { getAllowedLiveStores, requireLiveStoreAccess } from "../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveRooms(params: { storeId?: string; statusId?: string }): Promise<{ items: LiveRoomDto[]; count: number }>
  listLiveSessions(liveRoomId: string): Promise<{ items: LiveSessionDto[]; count: number }>
  createLiveRoom(payload: Record<string, unknown>): Promise<LiveRoomDto>
}

/**
 * GET /admin/live/rooms?storeId=&statusId=
 * 直播间列表 + 每个房间的场次（管理端运营台首屏一次拉齐，避免 N+1 往返）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const requestedStoreId = queryString(req.query.storeId)
    const statusId = queryString(req.query.statusId)
    const allowedStores = await getAllowedLiveStores(req)
    let rooms: LiveRoomDto[] = []
    if (allowedStores === null) {
      const { items = [] } = await adapter.listLiveRooms({ storeId: requestedStoreId, statusId })
      rooms = items
    } else if (requestedStoreId) {
      if (!(await requireLiveStoreAccess(req, res, requestedStoreId))) return
      const { items = [] } = await adapter.listLiveRooms({ storeId: requestedStoreId, statusId })
      rooms = items
    } else {
      if (allowedStores.length === 0) {
        res.status(403).json({ code: 40301, message: "当前管理员未分配任何店铺直播权限" })
        return
      }
      const results = await Promise.all(
        allowedStores.map((sid) => adapter.listLiveRooms({ storeId: sid, statusId }))
      )
      rooms = results.flatMap((r) => r.items ?? [])
    }
    const withSessions = await Promise.all(
      rooms.map(async (room) => {
        try {
          const { items } = await adapter.listLiveSessions(room.liveRoomId)
          return { ...room, sessions: items }
        } catch {
          return { ...room, sessions: [] as LiveSessionDto[] }
        }
      })
    )
    res.json({ rooms: withSessions, count: withSessions.length })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/**
 * POST /admin/live/rooms — 新建直播间（一店一间，storeId 唯一）。
 * body: storeId(必填), roomName, hostType, robotConfigId, coverUrl, intro, moderationMode, statusId
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const storeId = typeof body.storeId === "string" ? body.storeId.trim() : ""
  if (!storeId) {
    res.status(400).json({ code: 40001, message: "缺少 storeId" })
    return
  }
  try {
    if (!(await requireLiveStoreAccess(req, res, storeId))) return
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const room = await adapter.createLiveRoom({ ...body, storeId })
    res.status(201).json({ room })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
