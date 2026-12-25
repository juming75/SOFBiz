import { cache } from "react"
import { cookies } from "next/headers"
import type { HttpTypes } from "@medusajs/types"
import { AUTH_COOKIE, PENDING_AUTH_COOKIE } from "./config"
import { sdk } from "./medusa"

export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  // 邮箱密码登录签发的 JWT 有效期 1 天，过期后需要重新登录
  maxAge: 60 * 60 * 24,
}

export const CUSTOMER_FIELDS = [
  "id",
  "email",
  "first_name",
  "last_name",
  "phone",
  "company_name",
  "metadata",
  "*addresses",
].join(",")

export async function getAuthToken() {
  const store = await cookies()
  return store.get(AUTH_COOKIE)?.value ?? null
}

export async function getPendingToken() {
  const store = await cookies()
  return store.get(PENDING_AUTH_COOKIE)?.value ?? null
}

export const PENDING_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 15,
}

export type JwtPayload = {
  actor_id?: string
  actor_type?: string
  auth_identity_id?: string
  auth_provider?: string
}

/** 仅解析载荷用于路由判断，token 本身来自可信后端。 */
export function decodeJwtPayload(token: string): JwtPayload | null {
  const segment = token.split(".")[1]
  if (!segment) {
    return null
  }
  try {
    const normalized = segment.replace(/-/g, "+").replace(/_/g, "/")
    return JSON.parse(Buffer.from(normalized, "base64").toString("utf8"))
  } catch {
    return null
  }
}

/** 是否已绑定客户档案（actorless token 需要先补邮箱建档） */
export function isActorBound(token: string) {
  return Boolean(decodeJwtPayload(token)?.actor_id)
}

export function authHeaders(
  token: string | null
): Record<string, string> | undefined {
  return token ? { Authorization: `Bearer ${token}` } : undefined
}

export const getCustomer = cache(
  async (): Promise<HttpTypes.StoreCustomer | null> => {
    const token = await getAuthToken()
    if (!token) {
      return null
    }
    try {
      const { customer } = await sdk.store.customer.retrieve(
        { fields: CUSTOMER_FIELDS },
        authHeaders(token)
      )
      return customer
    } catch {
      return null
    }
  }
)

export const getCustomerAddresses = cache(
  async (): Promise<HttpTypes.StoreCustomerAddress[]> => {
    const token = await getAuthToken()
    if (!token) {
      return []
    }
    try {
      const { addresses } = await sdk.store.customer.listAddress(
        { limit: 50 },
        authHeaders(token)
      )
      return addresses ?? []
    } catch {
      return []
    }
  }
)
