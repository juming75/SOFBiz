"use server"

import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import {
  AUTH_COOKIE_OPTIONS,
  authHeaders,
  getAuthToken,
  getPendingToken,
} from "../auth"
import { AUTH_COOKIE, PENDING_AUTH_COOKIE } from "../config"
import { landingPathForRole } from "../auth-roles"
import { ofbizSsoEntryUrl, ofbizSsoExchange, ofbizUnifiedLogin } from "../ofbiz-auth"
import {
  buildBuyerSession,
  buildOfbizSession,
  serializeUnifiedSession,
  SOFBIZ_SESSION_COOKIE,
  UNIFIED_COOKIE_OPTIONS,
} from "../unified-session"
import {
  readAddressBody,
  toCustomerAddress,
  validateAddress,
} from "../address"
import { transferGuestCart } from "../cart-transfer"
import { linkGrowthIdentity } from "../growth/server"
import { sdk } from "../medusa"

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`)
}

function safeRedirect(value: string | null, fallback: string) {
  return value && value.startsWith("/") && !value.startsWith("//")
    ? value
    : fallback
}

/**
 * 手机号 / 微信首次登录后的建档：用 actorless token 创建客户档案，
 * 再刷新 token 绑定 actor，最后写入正式登录 Cookie。
 */
export async function completeProfile(formData: FormData) {
  const pendingToken = await getPendingToken()
  if (!pendingToken) {
    redirect("/login")
  }

  const email = String(formData.get("email") ?? "").trim()
  const firstName = String(formData.get("first_name") ?? "").trim()
  const lastName = String(formData.get("last_name") ?? "").trim()
  const next = safeRedirect(
    String(formData.get("next") ?? "").trim(),
    "/account"
  )

  if (!email || !email.includes("@")) {
    fail(
      `/account/complete-profile?next=${encodeURIComponent(next)}`,
      "请填写有效的邮箱"
    )
  }

  let created = false
  try {
    await sdk.store.customer.create(
      {
        email,
        first_name: firstName || undefined,
        last_name: lastName || undefined,
      },
      {},
      authHeaders(pendingToken)
    )
    created = true
  } catch {
    created = false
  }

  if (!created) {
    fail(
      `/account/complete-profile?next=${encodeURIComponent(next)}`,
      "创建账号失败：该邮箱可能已被注册，请改用邮箱密码登录"
    )
  }

  let token: string | null = null
  try {
    const refreshed = await sdk.auth.refresh(authHeaders(pendingToken))
    if (refreshed && typeof refreshed === "object" && "token" in refreshed) {
      token = (refreshed as { token: string }).token
    }
  } catch {
    token = null
  }

  if (!token) {
    fail("/login", "登录状态已过期，请重新登录")
  }

  const store = await cookies()
  store.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS)
  store.set(
    SOFBIZ_SESSION_COOKIE,
    serializeUnifiedSession(buildBuyerSession(email, `${firstName} ${lastName}`.trim() || null)),
    UNIFIED_COOKIE_OPTIONS
  )
  store.delete(PENDING_AUTH_COOKIE)
  await transferGuestCart(token)
  await linkGrowthIdentity(token)
  revalidatePath("/", "layout")
  redirect(next)
}

export async function login(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim()
  const password = String(formData.get("password") ?? "")
  const requestedRedirect = String(formData.get("redirect") ?? "").trim()

  if (!email || !password) {
    fail("/login", "请输入邮箱/账号与密码")
  }

  // Phase 1：统一入口优先按 OFBiz 账号认证（FACTORY/MERCHANT/BUYER 角色由 SecurityGroup 决定）
  const unified = await ofbizUnifiedLogin(email, password)
  if (unified.ok) {
    const securityGroups = unified.data.securityGroups ?? []
    // Phase 4 彻底版：FACTORY/MERCHANT 的 ERP 落点按 SecurityGroup 岗位组细分
    // （仓库→/facility、生产→/manufacturing、财务→/accounting、人力→/humanres、默认→/webtools），
    // 不再硬编码 /webtools/control/main。
    const fallback = landingPathForRole(unified.data.roleTypeId, securityGroups)
    // Phase 2：FACTORY/MERCHANT 登录后直接换票进入 ERP（/sso/control/login），
    // 换票只可使用一次，因此不再先调 sso-exchange 消耗它；BUYER 仍换取 REST 令牌。
    const erpEntry =
      unified.data.roleTypeId !== "BUYER"
        ? ofbizSsoEntryUrl(unified.data.ssoTicket, fallback)
        : null
    const ofbizToken = erpEntry ? null : await ofbizSsoExchange(unified.data.ssoTicket)
    const target =
      requestedRedirect && requestedRedirect !== "/account"
        ? safeRedirect(requestedRedirect, fallback)
        : fallback
    const store = await cookies()
    store.set(
      SOFBIZ_SESSION_COOKIE,
      serializeUnifiedSession(
        buildOfbizSession({
          uid: unified.data.userLoginId,
          role: unified.data.roleTypeId,
          partyId: unified.data.partyId ?? null,
          displayName: unified.data.displayName ?? unified.data.userLoginId,
          ofbizToken,
        })
      ),
      UNIFIED_COOKIE_OPTIONS
    )
    store.delete(AUTH_COOKIE)
    revalidatePath("/", "layout")
    // 未显式指定站内回跳时，FACTORY/MERCHANT 走 ERP 单点入口；BUYER 回商城首页/账户。
    redirect(erpEntry && (!requestedRedirect || requestedRedirect === "/account") ? erpEntry : target)
  }
  if (unified.definitive) {
    fail("/login", unified.message || "登录失败")
  }

  // 回退：商城客户（BUYER）走 Medusa customer 认证
  const token = await sdk.auth
    .login("customer", "emailpass", { email, password })
    .catch(() => null)

  if (typeof token !== "string") {
    fail("/login", "邮箱或密码不正确")
  }

  const store = await cookies()
  store.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS)
  store.set(
    SOFBIZ_SESSION_COOKIE,
    serializeUnifiedSession(buildBuyerSession(email)),
    UNIFIED_COOKIE_OPTIONS
  )
  await transferGuestCart(token)
  await linkGrowthIdentity(token)
  revalidatePath("/", "layout")
  redirect(safeRedirect(requestedRedirect, "/account"))
}

export async function register(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim()
  const password = String(formData.get("password") ?? "")
  const firstName = String(formData.get("first_name") ?? "").trim()
  const lastName = String(formData.get("last_name") ?? "").trim()

  if (!email || !email.includes("@")) {
    fail("/register", "请填写有效的邮箱")
  }
  if (password.length < 6) {
    fail("/register", "密码至少 6 位")
  }

  const registered = await sdk.auth
    .register("customer", "emailpass", { email, password })
    .then(() => true)
    .catch(() => false)

  if (!registered) {
    fail("/register", "注册失败：该邮箱可能已注册")
  }

  const registerToken = await sdk.auth
    .login("customer", "emailpass", { email, password })
    .catch(() => null)

  if (typeof registerToken !== "string") {
    fail("/login", "账号已创建，请使用邮箱密码登录")
  }

  const created = await sdk.store.customer
    .create(
      {
        email,
        first_name: firstName || undefined,
        last_name: lastName || undefined,
      },
      {},
      authHeaders(registerToken)
    )
    .then(() => true)
    .catch(() => false)

  if (!created) {
    fail("/login", "账号已创建，请使用邮箱密码登录")
  }

  const token = await sdk.auth
    .login("customer", "emailpass", { email, password })
    .catch(() => null)

  if (typeof token !== "string") {
    fail("/login", "账号已创建，请使用邮箱密码登录")
  }

  const store = await cookies()
  store.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS)
  store.set(
    SOFBIZ_SESSION_COOKIE,
    serializeUnifiedSession(buildBuyerSession(email, `${firstName} ${lastName}`.trim() || null)),
    UNIFIED_COOKIE_OPTIONS
  )
  await transferGuestCart(token)
  await linkGrowthIdentity(token)
  revalidatePath("/", "layout")
  redirect("/account")
}

export async function logout() {
  const store = await cookies()
  store.delete(AUTH_COOKIE)
  store.delete(SOFBIZ_SESSION_COOKIE)
  store.delete(PENDING_AUTH_COOKIE)
  revalidatePath("/", "layout")
  redirect("/")
}

export async function createAddress(formData: FormData) {
  const token = await getAuthToken()
  if (!token) {
    redirect("/login?redirect=/account/addresses")
  }

  const body = readAddressBody(formData)
  if (!validateAddress(body)) {
    fail("/account/addresses", "请完整填写收货人、地址与邮编")
  }

  try {
    await sdk.store.customer.createAddress(
      toCustomerAddress(body),
      {},
      authHeaders(token)
    )
  } catch {
    fail("/account/addresses", "保存地址失败，请稍后重试")
  }

  revalidatePath("/account/addresses")
  revalidatePath("/checkout")
  redirect("/account/addresses")
}

export async function updateAddress(formData: FormData) {
  const token = await getAuthToken()
  const addressId = String(formData.get("address_id") ?? "").trim()
  if (!token || !addressId) {
    redirect("/login?redirect=/account/addresses")
  }

  const body = readAddressBody(formData)
  if (!validateAddress(body)) {
    fail(`/account/addresses/${addressId}`, "请完整填写收货人、地址与邮编")
  }

  try {
    await sdk.store.customer.updateAddress(
      addressId,
      toCustomerAddress(body),
      {},
      authHeaders(token)
    )
  } catch {
    fail(`/account/addresses/${addressId}`, "更新地址失败，请稍后重试")
  }

  revalidatePath("/account/addresses")
  revalidatePath("/checkout")
  redirect("/account/addresses")
}

export async function deleteAddress(formData: FormData) {
  const token = await getAuthToken()
  const addressId = String(formData.get("address_id") ?? "").trim()
  if (!token || !addressId) {
    redirect("/login?redirect=/account/addresses")
  }

  try {
    await sdk.store.customer.deleteAddress(addressId, authHeaders(token))
  } catch {
    fail("/account/addresses", "删除地址失败，请稍后重试")
  }

  revalidatePath("/account/addresses")
  revalidatePath("/checkout")
  redirect("/account/addresses")
}

export async function setDefaultAddress(formData: FormData) {
  const token = await getAuthToken()
  const addressId = String(formData.get("address_id") ?? "").trim()
  if (!token || !addressId) {
    redirect("/login?redirect=/account/addresses")
  }

  try {
    const { customer } = await sdk.store.customer.retrieve(
      { fields: "id,metadata" },
      authHeaders(token)
    )
    await sdk.store.customer.update(
      {
        metadata: {
          ...(customer.metadata ?? {}),
          default_address_id: addressId,
        },
      },
      {},
      authHeaders(token)
    )
  } catch {
    fail("/account/addresses", "设置默认地址失败")
  }

  revalidatePath("/account/addresses")
  revalidatePath("/checkout")
  redirect("/account/addresses")
}
