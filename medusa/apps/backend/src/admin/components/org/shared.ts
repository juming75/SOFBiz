/**
 * 组织/人员管理（Party 模型）Admin UI 共享类型、请求封装与标签。
 * 字段与 /admin/org/* 管理端代理路由保持一致；仅使用管理端会话 Cookie。
 */

export interface OrgRoleView {
  roleTypeId: string
  description?: string | null
}

export interface OrgUserLoginView {
  userLoginId?: string | null
  partyId?: string | null
  enabled?: string | null
  requirePasswordChange?: string | null
  lastUpdatedStamp?: string | null
}

export interface OrgPartyView {
  partyId: string
  partyTypeId: "PERSON" | "PARTY_GROUP" | string
  statusId?: string | null
  description?: string | null
  externalId?: string | null
  createdDate?: string | null
  firstName?: string | null
  lastName?: string | null
  comments?: string | null
  groupName?: string | null
  displayName: string
  roles: OrgRoleView[]
}

export interface OrgPartyDetail extends OrgPartyView {
  emails?: Array<{ contactMechId: string; infoString?: string | null }>
  phones?: Array<{
    contactMechId: string
    countryCode?: string | null
    areaCode?: string | null
    contactNumber?: string | null
  }>
  userLogins: OrgUserLoginView[]
}

export interface OrgPartyListData {
  items: OrgPartyView[]
  count: number
  limit?: number
  offset?: number
}

export interface OrgRoleType {
  roleTypeId: string
  description?: string | null
  parentTypeId?: string | null
}

export interface OrgRoleTypeListData {
  items: OrgRoleType[]
  count: number
  limit?: number
}

export const PARTY_TYPE_LABEL: Record<string, string> = {
  PERSON: "个人",
  PARTY_GROUP: "组织",
}

export const PARTY_STATUS_LABEL: Record<string, string> = {
  PARTY_ENABLED: "启用",
  PARTY_DISABLED: "停用",
}

export const LOGIN_ENABLED_LABEL: Record<string, string> = {
  Y: "启用",
  N: "停用",
}

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1.5 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

export class OrgApiError extends Error {
  status: number
  payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "OrgApiError"
    this.status = status
    this.payload = payload
  }
}

/** 统一管理端请求：携带会话 Cookie，JSON 解析，错误只透传后端 message。 */
export async function orgFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new OrgApiError(message, res.status, body)
  }
  return (body ?? {}) as T
}

export function listOrgParties(query: {
  keyword?: string
  partyTypeId?: string
  statusId?: string
  limit?: number
  offset?: number
}): Promise<OrgPartyListData> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return orgFetch(`/admin/org/parties${qs ? `?${qs}` : ""}`)
}

export function getOrgParty(partyId: string): Promise<OrgPartyDetail> {
  return orgFetch(`/admin/org/parties/${encodeURIComponent(partyId)}`)
}

export interface CreatePartyPayload {
  partyTypeId: string
  firstName?: string
  lastName?: string
  groupName?: string
  roleTypeId?: string
  description?: string
}

export function createOrgParty(payload: CreatePartyPayload): Promise<OrgPartyDetail> {
  return orgFetch("/admin/org/parties", { method: "POST", body: JSON.stringify(payload) })
}

export function updateOrgParty(
  partyId: string,
  payload: { firstName?: string; lastName?: string; groupName?: string; description?: string }
): Promise<OrgPartyDetail> {
  return orgFetch(`/admin/org/parties/${encodeURIComponent(partyId)}`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function setOrgPartyStatus(partyId: string, statusId: string): Promise<OrgPartyDetail> {
  return orgFetch(`/admin/org/parties/${encodeURIComponent(partyId)}/status`, {
    method: "POST",
    body: JSON.stringify({ statusId }),
  })
}

export function assignOrgRole(partyId: string, roleTypeId: string): Promise<Record<string, unknown>> {
  return orgFetch(`/admin/org/parties/${encodeURIComponent(partyId)}/roles`, {
    method: "POST",
    body: JSON.stringify({ roleTypeId }),
  })
}

export function revokeOrgRole(partyId: string, roleTypeId: string): Promise<OrgPartyDetail> {
  return orgFetch(
    `/admin/org/parties/${encodeURIComponent(partyId)}/roles/${encodeURIComponent(roleTypeId)}/revoke`,
    { method: "POST" }
  )
}

export function createOrgUserLogin(
  partyId: string,
  payload: { userLoginId: string; currentPassword: string; currentPasswordVerify?: string }
): Promise<OrgUserLoginView> {
  return orgFetch(`/admin/org/parties/${encodeURIComponent(partyId)}/user-logins`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function setUserLoginEnabled(userLoginId: string, enabled: boolean): Promise<OrgUserLoginView> {
  return orgFetch(
    `/admin/org/user-logins/${encodeURIComponent(userLoginId)}/${enabled ? "enable" : "disable"}`,
    { method: "POST" }
  )
}

export function listOrgRoles(keyword?: string): Promise<OrgRoleTypeListData> {
  const qs = keyword ? `?keyword=${encodeURIComponent(keyword)}` : ""
  return orgFetch(`/admin/org/roles${qs}`)
}

export function formatDateTime(value?: string | Date | null): string {
  if (!value) return "-"
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString("zh-CN", { hour12: false })
}
