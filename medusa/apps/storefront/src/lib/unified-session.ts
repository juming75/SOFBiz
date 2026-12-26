import { createHmac, timingSafeEqual } from "crypto"
import { cache } from "react"
import { cookies } from "next/headers"
import { AUTH_COOKIE } from "./config"
import { decodeJwtPayload } from "./auth"
import { isSofbizRole, type SofbizRole } from "./auth-roles"

export const SOFBIZ_SESSION_COOKIE = "sofbiz_session"
const SESSION_TTL_SECONDS = 60 * 60 * 24

export interface UnifiedSession {
  uid: string
  role: SofbizRole
  partyId?: string | null
  displayName?: string | null
  /** FACTORY/MERCHANT 经一次性换票得到的 OFBiz 短期用户令牌（仅存服务端 HttpOnly Cookie） */
  ofbizToken?: string | null
  exp: number
}

export const UNIFIED_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_TTL_SECONDS,
}

function getSessionSecret(): string {
  const secret = process.env.SOFBIZ_SESSION_SECRET?.trim()
  if (secret) return secret
  if (process.env.NODE_ENV === "production") {
    throw new Error("SOFBIZ_SESSION_SECRET 未配置，生产环境拒绝签发统一会话")
  }
  // 仅本地开发兜底；生产必须在环境变量中配置独立密钥
  return "sofbiz-dev-session-secret-change-me"
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url")
}

export function serializeUnifiedSession(session: Omit<UnifiedSession, "exp"> & { exp?: number }): string {
  const full: UnifiedSession = {
    ...session,
    exp: session.exp ?? Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  }
  const payload = Buffer.from(JSON.stringify(full), "utf8").toString("base64url")
  const signature = sign(payload, getSessionSecret())
  return `${payload}.${signature}`
}

export function parseUnifiedSession(raw: string | null | undefined): UnifiedSession | null {
  if (!raw) return null
  const parts = raw.split(".")
  if (parts.length !== 2) return null
  const [payload, signature] = parts
  try {
    const expected = sign(payload, getSessionSecret())
    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as UnifiedSession
    if (!parsed || typeof parsed.uid !== "string" || !isSofbizRole(parsed.role)) return null
    if (typeof parsed.exp !== "number" || parsed.exp * 1000 <= Date.now()) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * 读取当前统一会话：
 * 1) 优先 `sofbiz_session` 签名 Cookie（三类角色）；
 * 2) 兼容历史仅持有 Medusa customer token（`sofbiz_auth_token`）的采购商会话，派生为 BUYER。
 */
export const getUnifiedSession = cache(async (): Promise<UnifiedSession | null> => {
  const store = await cookies()
  const raw = store.get(SOFBIZ_SESSION_COOKIE)?.value
  const session = parseUnifiedSession(raw)
  if (session) return session

  const legacyToken = store.get(AUTH_COOKIE)?.value
  if (legacyToken) {
    const payload = decodeJwtPayload(legacyToken)
    return {
      uid: typeof payload?.actor_id === "string" ? payload.actor_id : "customer",
      role: "BUYER",
      exp: Math.floor(Date.now() / 1000) + 60,
    }
  }
  return null
})

export function buildBuyerSession(uid: string, displayName?: string | null): Omit<UnifiedSession, "exp"> {
  return { uid, role: "BUYER", displayName: displayName ?? null }
}

export function buildOfbizSession(input: {
  uid: string
  role: SofbizRole
  partyId?: string | null
  displayName?: string | null
  ofbizToken?: string | null
}): Omit<UnifiedSession, "exp"> {
  return {
    uid: input.uid,
    role: input.role,
    partyId: input.partyId ?? null,
    displayName: input.displayName ?? null,
    ofbizToken: input.ofbizToken ?? null,
  }
}
