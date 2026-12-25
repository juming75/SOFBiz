import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import type { LiveRoomDto, LiveSessionDto } from "../../../../modules/ofbiz-adapter/live-types"
import { queryString, sendLiveAdminError } from "../../../../lib/live-admin"

interface AdapterLike {
  listLiveRooms(params: { storeId?: string; statusId?: string }): Promise<{ items: LiveRoomDto[]; count: number }>
  listLiveSessions(liveRoomId: string): Promise<{ items: LiveSessionDto[]; count: number }>
}

/**
 * GET /admin/live/rooms?storeId=&statusId=
 * 直播间列表 + 每个房间的场次（管理端运营台首屏一次拉齐，避免 N+1 往返）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const { items: rooms = [] } = await adapter.listLiveRooms({
      storeId: queryString(req.query.storeId),
      statusId: queryString(req.query.statusId),
    })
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
