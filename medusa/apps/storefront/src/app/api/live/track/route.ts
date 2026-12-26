import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

const ALLOWED_EVENTS = new Set([
  "live_view",
  "live_product_click",
  "live_add_to_cart",
  "live_chat_send",
  "live_order",
  "live_share",
])

const MAX_PAYLOAD_LENGTH = 4096

/**
 * LIVE 埋点 mock 接收端（T18）：当前项目无现成分析方案，
 * 统一以结构化日志行 `[live-track]` 记录事件，后续可替换为外部分析服务。
 */
export async function POST(request: Request) {
  let body: { name?: unknown; ts?: unknown; payload?: unknown }
  try {
    body = (await request.json()) as { name?: unknown; ts?: unknown; payload?: unknown }
  } catch {
    return NextResponse.json({ ok: false, message: "invalid json" }, { status: 400 })
  }
  const name = typeof body.name === "string" ? body.name : ""
  if (!ALLOWED_EVENTS.has(name)) {
    return NextResponse.json({ ok: false, message: "unknown event" }, { status: 400 })
  }
  const payload = body.payload && typeof body.payload === "object" ? body.payload : {}
  const serialized = JSON.stringify(payload)
  if (serialized.length > MAX_PAYLOAD_LENGTH) {
    return NextResponse.json({ ok: false, message: "payload too large" }, { status: 413 })
  }
  const ts = typeof body.ts === "string" ? body.ts : new Date().toISOString()
  console.info(`[live-track] ${name} ${ts} ${serialized}`)
  return NextResponse.json({ ok: true, received: name }, { status: 202 })
}
