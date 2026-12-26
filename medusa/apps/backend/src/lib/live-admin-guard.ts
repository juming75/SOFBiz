import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

/**
 * 管理端直播代理的店铺隔离守卫（T30 评审 P1-4R）。
 *
 * 默认（未配置以下环境变量）保持一期「单店单管理员」行为，不做限制；
 * 多店部署必须配置以下任一（推荐同时配置）：
 *   LIVE_ADMIN_STORE_MAP={"admin@example.com":["9000"],"ops@example.com":["9001"]}
 *   LIVE_ADMIN_STORE_IDS=9000,9001   （未在 MAP 中命中时的兜底允许列表）
 * 配置后：管理端登录用户只能读写其允许店铺的直播间/场次/脚本/小黄车/弹幕/机器人配置。
 */
interface StoreAccessConfig {
  enabled: boolean
  byActor: Record<string, string[]>
  fallback: string[] | null
}

let cachedConfig: StoreAccessConfig | null = null

function loadStoreAccessConfig(): StoreAccessConfig {
  if (cachedConfig) return cachedConfig
  const rawMap = process.env.LIVE_ADMIN_STORE_MAP?.trim()
  const rawIds = process.env.LIVE_ADMIN_STORE_IDS?.trim()
  const byActor: Record<string, string[]> = {}
  let parseFailed = false
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap) as Record<string, string[] | string>
      for (const [key, value] of Object.entries(parsed)) {
        const list = Array.isArray(value) ? value : String(value).split(",")
        byActor[key.trim().toLowerCase()] = list.map((s) => String(s).trim()).filter(Boolean)
      }
    } catch {
      parseFailed = true
    }
  }
  const fallback = rawIds
    ? rawIds.split(",").map((s) => s.trim()).filter(Boolean)
    : null
  cachedConfig = {
    enabled: Boolean(rawMap || rawIds),
    // MAP 配置格式错误且无兜底时按拒绝处理（fail-closed）
    byActor: parseFailed && !fallback ? {} : byActor,
    fallback: parseFailed && !fallback ? [] : fallback,
  }
  return cachedConfig
}

export function liveAdminStoreIsolationEnabled(): boolean {
  return loadStoreAccessConfig().enabled
}

interface AdminActor {
  id?: string
  email?: string
}

async function resolveAdminActor(req: MedusaRequest): Promise<AdminActor> {
  const authContext = (req as unknown as { auth_context?: { actor_id?: unknown; actor_type?: unknown } }).auth_context
  const actorId = typeof authContext?.actor_id === "string" ? authContext.actor_id : undefined
  if (!actorId) return {}
  try {
    const userService = req.scope.resolve(Modules.USER) as unknown as {
      retrieveUser?: (id: string) => Promise<{ email?: string } | null>
      retrieve?: (id: string) => Promise<{ email?: string } | null>
    }
    const user = userService.retrieveUser
      ? await userService.retrieveUser(actorId)
      : await userService.retrieve?.(actorId)
    return { id: actorId, email: typeof user?.email === "string" ? user.email : undefined }
  } catch {
    return { id: actorId }
  }
}

/** 返回允许的店铺列表；null 表示未启用隔离（单店模式不限制） */
export async function getAllowedLiveStores(req: MedusaRequest): Promise<string[] | null> {
  const config = loadStoreAccessConfig()
  if (!config.enabled) return null
  const actor = await resolveAdminActor(req)
  const keys = [actor.email?.toLowerCase(), actor.id?.toLowerCase()].filter(Boolean) as string[]
  for (const key of keys) {
    if (config.byActor[key]) return config.byActor[key]
  }
  return config.fallback ?? []
}

export async function requireLiveStoreAccess(
  req: MedusaRequest,
  res: MedusaResponse,
  storeId: string | undefined | null
): Promise<boolean> {
  const allowed = await getAllowedLiveStores(req)
  if (allowed === null) return true
  const sid = typeof storeId === "string" ? storeId.trim() : ""
  if (!sid) {
    res.status(400).json({ code: 40001, message: "缺少 storeId" })
    return false
  }
  if (allowed.includes(sid)) return true
  res.status(403).json({ code: 40301, message: `无权操作该店铺直播数据: ${sid}` })
  return false
}

export interface LiveAdminGuardAdapter {
  getLiveRoom(liveRoomId: string): Promise<{ storeId?: string }>
  getLiveSessionState(liveSessionId: string): Promise<{
    session?: { storeId?: string }
    room?: { storeId?: string }
  }>
  listLiveCues?(liveSessionId: string): Promise<{ items?: Array<{ scriptCueId?: string }> }>
  listLiveProducts?(liveSessionId: string): Promise<{ items?: Array<{ liveProductId?: string }> }>
  listLiveMessages?(
    liveSessionId: string,
    params?: { auditStatusId?: string; limit?: number; liveMessageId?: string }
  ): Promise<{ items?: Array<{ liveMessageId?: string }> }>
}

function denyGuardUnavailable(res: MedusaResponse, reason: string): false {
  res.status(403).json({ code: 40301, message: `无法校验直播资源店铺归属: ${reason}` })
  return false
}

export async function requireLiveRoomAccess(
  req: MedusaRequest,
  res: MedusaResponse,
  adapter: LiveAdminGuardAdapter,
  liveRoomId: string
): Promise<boolean> {
  if (!liveAdminStoreIsolationEnabled()) return true
  try {
    const room = await adapter.getLiveRoom(liveRoomId)
    if (!room?.storeId) {
      // 房间不存在或缺少店铺归属：隔离启用时 fail-closed，避免绕过校验
      return denyGuardUnavailable(res, "房间不存在或无店铺归属")
    }
    return await requireLiveStoreAccess(req, res, room.storeId)
  } catch {
    return denyGuardUnavailable(res, "房间归属查询失败")
  }
}

export async function requireLiveSessionAccess(
  req: MedusaRequest,
  res: MedusaResponse,
  adapter: LiveAdminGuardAdapter,
  liveSessionId: string
): Promise<boolean> {
  if (!liveAdminStoreIsolationEnabled()) return true
  try {
    const state = await adapter.getLiveSessionState(liveSessionId)
    const storeId = state?.session?.storeId ?? state?.room?.storeId
    if (!storeId) return denyGuardUnavailable(res, "场次不存在或无店铺归属")
    return await requireLiveStoreAccess(req, res, storeId)
  } catch {
    return denyGuardUnavailable(res, "场次归属查询失败")
  }
}

type LiveResourceType = "cue" | "product" | "message"

/**
 * 针对仅携带资源 ID（cue/product/message）的写接口：
 * 1) 多店隔离启用时必须通过 `sessionId` 查询参数（或 body.sessionId）定位场次；
 * 2) 校验该场次所属店铺在调用方允许范围内；
 * 3) 校验资源 ID 确实属于该场次（防止用自有 sessionId + 他店资源 ID 跨店改/删，T31 评审 P1-7）。
 */
export async function requireLiveResourceInSession(
  req: MedusaRequest,
  res: MedusaResponse,
  adapter: LiveAdminGuardAdapter,
  resourceType: LiveResourceType,
  resourceId: string
): Promise<boolean> {
  if (!liveAdminStoreIsolationEnabled()) return true
  const querySessionId = typeof req.query?.sessionId === "string" ? req.query.sessionId.trim() : ""
  const body = (req.body ?? {}) as Record<string, unknown>
  const bodySessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : ""
  const sessionId = querySessionId || bodySessionId
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId（多店隔离下按场次校验店铺权限）" })
    return false
  }
  if (!(await requireLiveSessionAccess(req, res, adapter, sessionId))) return false
  try {
    let found = false
    if (resourceType === "cue") {
      if (!adapter.listLiveCues) return denyGuardUnavailable(res, "缺少场次脚本查询能力")
      const data = await adapter.listLiveCues(sessionId)
      found = (data?.items ?? []).some((item) => item.scriptCueId === resourceId)
    } else if (resourceType === "product") {
      if (!adapter.listLiveProducts) return denyGuardUnavailable(res, "缺少场次小黄车查询能力")
      const data = await adapter.listLiveProducts(sessionId)
      found = (data?.items ?? []).some((item) => item.liveProductId === resourceId)
    } else {
      if (!adapter.listLiveMessages) return denyGuardUnavailable(res, "缺少场次弹幕查询能力")
      // P2-15：按 liveMessageId 精确过滤，避免长场次（>500 条）历史弹幕归属核对失败
      const data = await adapter.listLiveMessages(sessionId, {
        liveMessageId: resourceId,
        auditStatusId: "ALL",
        limit: 1,
      })
      found = (data?.items ?? []).some((item) => item.liveMessageId === resourceId)
    }
    if (!found) {
      res.status(403).json({ code: 40301, message: "资源不属于指定场次或无权操作" })
      return false
    }
    return true
  } catch {
    return denyGuardUnavailable(res, "资源归属查询失败")
  }
}
