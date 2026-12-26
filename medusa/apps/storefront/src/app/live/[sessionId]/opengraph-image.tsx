import { ImageResponse } from "next/og"

export const alt = "SOFBiz LIVE 直播间"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

/** 直播间分享封面（含 sessionId；ASCII 文案，避免依赖 CJK 字体） */
export default async function LiveRoomOgImage({
  params,
}: {
  params: Promise<{ sessionId: string }>
}) {
  const { sessionId } = await params
  const shortId = sessionId.length > 28 ? `${sessionId.slice(0, 28)}…` : sessionId
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px",
          background: "linear-gradient(135deg, #0e1015 0%, #1b2230 55%, #3a2f23 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              display: "flex",
              background: "#dc2626",
              padding: "8px 18px",
              fontSize: 28,
              fontWeight: 700,
              letterSpacing: 6,
            }}
          >
            LIVE
          </div>
          <div style={{ display: "flex", fontSize: 28, color: "rgba(255,255,255,0.7)" }}>
            SOFBiz Live Room
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ display: "flex", fontSize: 72, fontWeight: 900, letterSpacing: -1 }}>
            Session {shortId}
          </div>
          <div style={{ display: "flex", fontSize: 32, color: "rgba(255,255,255,0.72)" }}>
            AI Host · Real-time Q&A · Live-only Price
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "#ff8a4c" }}>
          Watch live, ask anything, grab live-only deals
        </div>
      </div>
    ),
    size
  )
}
