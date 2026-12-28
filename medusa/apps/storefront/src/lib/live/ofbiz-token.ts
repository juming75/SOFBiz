import "server-only"

/**
 * OFBiz 服务端令牌管理器（生产门禁：令牌自动续期）。
 *
 * 优先级：
 * 1. `OFBIZ_SERVICE_TOKEN` 显式静态令牌（仅兼容/调试；生产不推荐，不会自动续期）；
 * 2. 服务账号凭据（`OFBIZ_SERVICE_USER` / `OFBIZ_SERVICE_PASSWORD`，缺省回落
 *    `OFBIZ_REST_USER` / `OFBIZ_REST_PASSWORD`）→ HTTP Basic 调
 *    `POST {OFBIZ_ORIGIN}/rest/auth/carpai/token` 换取 JWT（默认 1800s）；
 *    到期前 60s 主动刷新，并发请求共享同一个刷新 Promise；调用方收到 401 时可
 *    `invalidateOfbizToken()` 后重试一次。
 *
 * 说明：JWT 仅存于服务端进程内存，不写日志、不暴露给浏览器。
 */

const TOKEN_PATH = "/rest/auth/carpai/token"
const REFRESH_MARGIN_MS = 60_000
const DEFAULT_TTL_SEC = 1800
const FETCH_TIMEOUT_MS = 8000

interface CachedToken {
  token: string
  expiresAt: number
}

let cache: CachedToken | null = null
let inflight: Promise<string | null> | null = null

/** 测试/排障用：清空进程内令牌缓存 */
export function invalidateOfbizToken(): void {
  cache = null
  inflight = null
}

function staticToken(): string {
  return process.env.OFBIZ_SERVICE_TOKEN?.trim() ?? ""
}

function serviceCredentials(): { user: string; password: string } | null {
  const user = process.env.OFBIZ_SERVICE_USER?.trim() || process.env.OFBIZ_REST_USER?.trim() || ""
  const password = process.env.OFBIZ_SERVICE_PASSWORD ?? process.env.OFBIZ_REST_PASSWORD ?? ""
  if (!user || !password) return null
  return { user, password }
}

/** 令牌端点：支持 OFBIZ_TOKEN_URL 显式覆盖；默认由 OFBIZ_REST_BASE 推导同源 /rest/auth/carpai/token */
export function ofbizTokenEndpoint(): string {
  const explicit = process.env.OFBIZ_TOKEN_URL?.trim()
  if (explicit) return explicit
  const base = (process.env.OFBIZ_REST_BASE ?? "http://localhost:8089/rest/carpai").trim()
  try {
    // 兼容 /rest/carpai（直播约定）与 /rest（后端 OFBIZ_REST_URL 约定）两种基址
    return `${new URL(base).origin}${TOKEN_PATH}`
  } catch {
    const origin = base.replace(/\/+$/, "").replace(/\/rest(?:\/carpai)?$/, "")
    return `${origin}${TOKEN_PATH}`
  }
}

/** 当前配置是否支持自动续期（配置了服务账号凭据且未固定静态令牌） */
export function canAutoRenewOfbizToken(): boolean {
  return !staticToken() && serviceCredentials() !== null
}

async function fetchOfbizToken(): Promise<string | null> {
  const creds = serviceCredentials()
  if (!creds) return null
  try {
    const basic = Buffer.from(`${creds.user}:${creds.password}`).toString("base64")
    const response = await fetch(ofbizTokenEndpoint(), {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: "{}",
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload = (await response.json().catch(() => null)) as
      | {
          data?: { access_token?: unknown; expires_in?: unknown }
          access_token?: unknown
          expires_in?: unknown
        }
      | null
    const token = payload?.data?.access_token ?? payload?.access_token
    if (typeof token !== "string" || !token) return null
    const rawTtl = Number(payload?.data?.expires_in ?? payload?.expires_in ?? DEFAULT_TTL_SEC)
    const ttlSec = Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : DEFAULT_TTL_SEC
    cache = { token, expiresAt: Date.now() + ttlSec * 1000 }
    return token
  } catch {
    return null
  }
}

/**
 * 获取当前可用的 OFBiz 服务令牌；未配置任何令牌/凭据或换取失败时返回空字符串。
 * 令牌未到刷新窗口时直接命中缓存；并发调用共享同一个刷新请求。
 */
export async function getOfbizServiceToken(): Promise<string> {
  const fixed = staticToken()
  if (fixed) return fixed

  if (cache && cache.expiresAt - REFRESH_MARGIN_MS > Date.now()) {
    return cache.token
  }

  if (!serviceCredentials()) {
    return cache?.token ?? ""
  }

  if (!inflight) {
    inflight = fetchOfbizToken().finally(() => {
      inflight = null
    })
  }
  const refreshed = await inflight
  if (refreshed) return refreshed
  // 刷新失败：仍有效的旧令牌可继续使用，过期则返回空（调用方按未鉴权处理）
  return cache && cache.expiresAt > Date.now() ? cache.token : ""
}
