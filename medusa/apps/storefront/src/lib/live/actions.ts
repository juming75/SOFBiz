"use server"

/**
 * LIVE 频道供客户端组件调用的 Server Actions。
 * 客户端不直接持有 OFBiz 地址/Token/MCP 密钥，统一经此层与服务端 client/agent 访问。
 */
import { cookies, headers } from "next/headers"
import { revalidatePath } from "next/cache"
import { CART_COOKIE, MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "@/lib/config"
import { sdk } from "@/lib/medusa"
import { authHeaders, getAuthToken } from "@/lib/auth"
import { getCartId } from "@/lib/data/cart"
import { getDefaultRegion } from "@/lib/data/regions"
import {
  getLiveSessionState,
  listLiveMessages,
  postLiveMessage,
  recordProductClick,
  robotReply,
} from "./client"
import { LIVE_MOCK_MODE } from "./config"
import { generateRobotReply } from "./agent"
import { toPublicLiveState } from "./public-state"
import { publishLiveMessage } from "./realtime-server"
import { parseLiveLocale } from "./i18n/locale"
import type { LiveMessage, LiveSessionState } from "./types"

const CART_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
}

export async function refreshLiveStateAction(
  sessionId: string
): Promise<{ ok: true; state: LiveSessionState } | { ok: false; message: string }> {
  try {
    const state = await getLiveSessionState(sessionId)
    return { ok: true, state: toPublicLiveState(state) }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "直播状态加载失败" }
  }
}

export async function sendLiveMessageAction(input: {
  liveSessionId: string
  content: string
  guestToken?: string | null
  clientTempId?: string
  /** 观众端 UI 语种（阶段 1：仅 mock 本地编排用于英文应答；白名单归一化） */
  locale?: string | null
}): Promise<
  | {
      ok: true
      message: LiveMessage
      replies?: LiveMessage[]
      agent?: { provider: string; degraded: boolean; latencyMs: number }
    }
  | { ok: false; message: string }
> {
  const content = input.content.trim()
  if (!content) return { ok: false, message: "消息不能为空" }
  if (content.length > 500) return { ok: false, message: "单条消息不能超过 500 字" }

  // 语种白名单归一化：非法/缺省一律按中文现状处理，避免客户端注入任意值进编排/日志
  const replyLocale = parseLiveLocale(input.locale) ?? "zh-CN"

  // 观众真实 IP（经反向代理时取 X-Forwarded-For 首段），用于服务端 IP 级限流（防 guestToken 轮换绕过）
  const hdrs = await headers()
  const forwarded = hdrs.get("x-forwarded-for") ?? ""
  const clientIp = forwarded.split(",")[0]?.trim() || hdrs.get("x-real-ip") || null

  // 1) 观众弹幕先落库（真实模式走 OFBiz；mock 模式写内存态）
  const saved = await postLiveMessage({
    liveSessionId: input.liveSessionId,
    content,
    guestToken: input.guestToken ?? null,
    clientIp,
    roleTypeId: "VIEWER",
  })

  // 实时广播观众弹幕（T27：Redis pub/sub，跨实例 SSE 订阅者即时收到；失败不影响落库结果）
  await publishLiveMessage(input.liveSessionId, saved).catch(() => undefined)

  // 2) 机器人应答（P2-6 单一实现）：
  //    真实模式统一走 OFBiz carpaiLiveRobotReply（MCP/本地降级、敏感词过滤、AI 标识与 ROBOT 落库都在服务端）；
  //    mock 模式才使用 storefront 本地 mock agent 生成并落内存态。
  let robotMessage: LiveMessage | null = null
  let agent: { provider: string; degraded: boolean; latencyMs: number }
  if (LIVE_MOCK_MODE) {
    const state = await getLiveSessionState(input.liveSessionId)
    const reply = await generateRobotReply({
      liveSessionId: input.liveSessionId,
      question: content,
      state,
      robotConfig: state.robotConfig ?? null,
      viewerMessage: saved,
      locale: replyLocale,
    })
    agent = { provider: reply.provider, degraded: reply.degraded ?? false, latencyMs: reply.latencyMs }
    try {
      robotMessage = await postLiveMessage({
        liveSessionId: input.liveSessionId,
        content: reply.text,
        roleTypeId: "ROBOT",
        productId: reply.productId ?? null,
        auditStatusId: "MSG_VISIBLE",
        filteredFlag: "Y",
      })
      await publishLiveMessage(input.liveSessionId, robotMessage).catch(() => undefined)
    } catch (e) {
      console.error(
        `[live-action] persist mock robot reply failed | session=${input.liveSessionId} provider=${reply.provider}`,
        e instanceof Error ? e.message : String(e)
      )
    }
  } else {
    const started = Date.now()
    try {
      const r = await robotReply({ liveSessionId: input.liveSessionId, content, provider: "auto" })
      agent = {
        provider: r.provider ?? "local",
        degraded: Boolean(r.fallback),
        latencyMs: Date.now() - started,
      }
      if (r.replyMessageId) {
        const found = await listLiveMessages(input.liveSessionId, {
          liveMessageId: r.replyMessageId,
          limit: 1,
          auditStatusId: "MSG_VISIBLE",
        })
        robotMessage = found.items?.[0] ?? null
        if (robotMessage) {
          await publishLiveMessage(input.liveSessionId, robotMessage).catch(() => undefined)
        }
      }
    } catch (e) {
      // 机器人应答失败不影响观众消息已发送的事实；前台轮询仍可看到后续重试结果
      agent = { provider: "local", degraded: true, latencyMs: Date.now() - started }
      console.error(
        `[live-action] OFBiz robot reply failed | session=${input.liveSessionId}`,
        e instanceof Error ? e.message : String(e)
      )
    }
  }

  return {
    ok: true,
    message: saved,
    replies: robotMessage ? [robotMessage] : [],
    agent,
  }
}

export async function recordLiveProductClickAction(
  liveProductId: string
): Promise<{ ok: true; clickCount: number } | { ok: false; message: string }> {
  try {
    const hdrs = await headers()
    const forwarded = hdrs.get("x-forwarded-for") ?? ""
    const clientIp = forwarded.split(",")[0]?.trim() || hdrs.get("x-real-ip") || null
    const clickCount = await recordProductClick(liveProductId, clientIp)
    return { ok: true, clickCount }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "点击上报失败" }
  }
}

/**
 * 直播袋去结算（T17 真实链路）：把直播袋商品经 Medusa 的 /store/live/cart/lines
 * 加入现有购物车并写入直播归因 metadata，随后跳转现有 /checkout 结算。
 * 商品映射依赖 Medusa 商品 metadata.ofbiz_product_id（由 ofbiz-catalog-sync 写入），
 * 未同步的商品会被后端整单拒绝并返回未映射清单。
 */
export async function checkoutLiveBagAction(input: {
  liveSessionId: string
  liveRoomId?: string | null
  anchorType?: string
  items: Array<{ productId: string; quantity: number }>
}): Promise<{ ok: true; redirectTo: string } | { ok: false; message: string }> {
  if (!MEDUSA_PUBLISHABLE_KEY) {
    return { ok: false, message: "交易后端未配置 Publishable Key，无法走真实结算" }
  }
  if (!input.items?.length) {
    return { ok: false, message: "直播袋为空" }
  }
  try {
    let cartId = await getCartId()
    if (!cartId) {
      const region = await getDefaultRegion()
      const token = await getAuthToken()
      const { cart } = await sdk.store.cart.create(
        { region_id: region.id },
        {},
        authHeaders(token)
      )
      cartId = cart.id
      const store = await cookies()
      store.set(CART_COOKIE, cartId, CART_COOKIE_OPTIONS)
    }

    const response = await fetch(`${MEDUSA_BACKEND_URL}/store/live/cart/lines`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-publishable-api-key": MEDUSA_PUBLISHABLE_KEY,
      },
      body: JSON.stringify({
        cart_id: cartId,
        live_session_id: input.liveSessionId,
        live_room_id: input.liveRoomId ?? undefined,
        anchor_type: input.anchorType ?? "ROBOT",
        items: input.items,
      }),
      cache: "no-store",
    })
    if (!response.ok) {
      const errorBody = (await response.json().catch(() => ({}))) as { message?: string }
      return { ok: false, message: errorBody.message ?? `加入购物车失败 (${response.status})` }
    }

    revalidatePath("/cart")
    revalidatePath("/checkout")
    return { ok: true, redirectTo: "/checkout" }
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "直播结算预处理失败，请稍后重试",
    }
  }
}
