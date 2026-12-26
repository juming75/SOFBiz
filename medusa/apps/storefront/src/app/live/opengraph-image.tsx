import { ImageResponse } from "next/og"

export const alt = "SOFBiz LIVE 直播频道"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

/** 直播广场分享封面（ASCII 文案，避免依赖 CJK 字体） */
export default function LiveSquareOgImage() {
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
            AI Virtual Host · 7x24 Live Commerce
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ display: "flex", fontSize: 86, fontWeight: 900, letterSpacing: -2 }}>
            SOFBiz LIVE
          </div>
          <div style={{ display: "flex", fontSize: 34, color: "rgba(255,255,255,0.72)" }}>
            Factory-direct industrial supply live channel
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "#ff8a4c" }}>
          Live price · Real-time Q&A · Coupon drops
        </div>
      </div>
    ),
    size
  )
}
