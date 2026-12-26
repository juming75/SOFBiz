import { NextRequest, NextResponse } from "next/server"
import { MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "@/lib/config"

/**
 * 增长域 Store API 同源代理：
 * 浏览器直连 Medusa 会被 STORE_CORS 拦截，这里只放行白名单写接口，
 * 服务端注入 publishable key，避免前端依赖跨域配置。
 */
const ALLOWED_PATHS: string[][] = [["rfq"], ["events"], ["assistant", "chat"]]

function isAllowed(path: string[]): boolean {
  return ALLOWED_PATHS.some(
    (allowed) => allowed.length === path.length && allowed.every((segment, index) => segment === path[index])
  )
}

async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  if (!Array.isArray(path) || !isAllowed(path)) {
    return NextResponse.json({ code: 40400, message: "Not found" }, { status: 404 })
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  }
  if (MEDUSA_PUBLISHABLE_KEY) headers["x-publishable-api-key"] = MEDUSA_PUBLISHABLE_KEY
  // 透传真实客户端 IP 供后端限流；后端仅在本机代理连接时才信任该头
  const forwarded = request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip")
  const clientIp = forwarded?.split(",")[0]?.trim()
  if (clientIp) {
    headers["x-forwarded-for"] = clientIp
    headers["x-real-ip"] = clientIp
  }

  const body = request.method === "POST" ? await request.text() : undefined
  try {
    const upstream = await fetch(`${MEDUSA_BACKEND_URL}/store/growth/${path.join("/")}`, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
    })
    const text = await upstream.text()
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    })
  } catch {
    return NextResponse.json(
      { code: 50201, message: "增长服务暂时不可用" },
      { status: 502 }
    )
  }
}

export const POST = handle
