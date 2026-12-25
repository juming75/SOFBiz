/**
 * LIVE 频道同构运行配置（浏览器与服务端均可读取，禁止放密钥）。
 * 服务端专属地址/Token/MCP 配置见 ./server-config（带 server-only 边界）。
 */

export const LIVE_MOCK_MODE =
  (process.env.OFBIZ_LIVE_MOCK ?? process.env.NEXT_PUBLIC_LIVE_MOCK ?? "true")
    .toString()
    .toLowerCase() !== "false"

/** 浏览器可见的 mock 标记（用于页面角标） */
export const LIVE_MOCK_PUBLIC =
  (process.env.NEXT_PUBLIC_LIVE_MOCK ?? (LIVE_MOCK_MODE ? "true" : "false")) === "true"

export const LIVE_POLL_INTERVAL_MS = 4000

export const LIVE_GUEST_TOKEN_KEY = "sofbiz_live_guest_token"
