import { LIVE_GUEST_TOKEN_KEY } from "./config"

/** 观众未登录时的本地匿名标识（对应 CarpaiLiveMessage.guestToken） */
export function getGuestToken(): string {
  if (typeof window === "undefined") return ""
  let token = window.localStorage.getItem(LIVE_GUEST_TOKEN_KEY)
  if (!token) {
    token = `G-WEB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    window.localStorage.setItem(LIVE_GUEST_TOKEN_KEY, token)
  }
  return token
}
