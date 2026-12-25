/**
 * 直播归因的浏览器侧存储（cookie，供服务端 Server Action 读取）。
 * 写入时机：观众在直播间点击「加入购物袋」；服务端在加购/直播袋结算时把它并入 Medusa cart.metadata，
 * 订单成立后由 Medusa order.placed 订阅器回写 OFBiz OrderAttribute（T8 / T17）。
 */
export const LIVE_ATTR_COOKIE = "sofbiz_live_attr"

/** 归因有效期 24 小时：跨场次逛播时以最近一次加购所属场次为准 */
export const LIVE_ATTR_TTL_SECONDS = 60 * 60 * 24

export interface LiveAttribution {
  liveSessionId: string
  liveRoomId?: string | null
  anchorType?: string
}

/** 紧凑编码（s/r/a）以控制 cookie 体积；值经 encodeURIComponent，可安全写入 document.cookie */
export function encodeLiveAttribution(attr: LiveAttribution): string {
  return encodeURIComponent(
    JSON.stringify({
      s: attr.liveSessionId,
      r: attr.liveRoomId ?? undefined,
      a: (attr.anchorType ?? "ROBOT").toUpperCase(),
    })
  )
}

export function decodeLiveAttribution(raw: string | undefined | null): LiveAttribution | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { s?: string; r?: string; a?: string }
    if (!parsed?.s) return null
    return {
      liveSessionId: parsed.s,
      liveRoomId: parsed.r ?? null,
      anchorType: parsed.a ?? "ROBOT",
    }
  } catch {
    return null
  }
}

/** 浏览器侧写入（客户端组件调用） */
export function rememberLiveAttribution(attr: LiveAttribution): void {
  if (typeof document === "undefined") return
  document.cookie = `${LIVE_ATTR_COOKIE}=${encodeLiveAttribution(attr)}; path=/; max-age=${LIVE_ATTR_TTL_SECONDS}; samesite=lax`
}
