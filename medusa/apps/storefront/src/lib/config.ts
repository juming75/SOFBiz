export const MEDUSA_BACKEND_URL =
  process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL ?? "http://localhost:9000"

export const MEDUSA_PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? ""

export const DEFAULT_COUNTRY_CODE =
  process.env.NEXT_PUBLIC_DEFAULT_COUNTRY_CODE ?? "cn"

export const DEFAULT_REGION_ID = process.env.NEXT_PUBLIC_MEDUSA_REGION_ID ?? ""

export const CART_COOKIE = "sofbiz_cart_id"

export const AUTH_COOKIE = "sofbiz_auth_token"

/** 手机/微信首次登录拿到的临时 token（尚未绑定客户档案） */
export const PENDING_AUTH_COOKIE = "sofbiz_pending_auth_token"

export const SITE_NAME = "SOFBiz 工业品供应链"
export const SITE_TAGLINE = "一个平台，四类制造，一套供应链底座"
