"use server"

import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { CART_COOKIE, DEFAULT_COUNTRY_CODE } from "./config"
import { authHeaders, getAuthToken } from "./auth"
import { sdk } from "./medusa"
import { CART_FIELDS, getCart, getCartId } from "./data/cart"
import { getDefaultRegion } from "./data/regions"
import { attachLiveAttributionToCart } from "./live/attribution-server"
import { attachGrowthAttributionToCart, trackServerGrowthEvent } from "./growth/server"

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
}

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`)
}

export async function addToCart(formData: FormData) {
  const variantId = String(formData.get("variant_id") ?? "").trim()
  const quantity = Math.max(1, Math.floor(Number(formData.get("quantity") ?? 1)) || 1)
  const returnTo = String(formData.get("return_to") ?? "").trim()
  const failurePath = returnTo.startsWith("/") ? returnTo : "/products"
  if (!variantId) {
    fail(failurePath, "请选择商品规格")
  }

  try {
    let cartId = await getCartId()
    if (!cartId) {
      const region = await getDefaultRegion()
      const token = await getAuthToken()
      const { cart } = await sdk.store.cart.create(
        { region_id: region.id },
        {},
        authHeaders(token)
      )
      cartId = cart.id
      const store = await cookies()
      store.set(CART_COOKIE, cartId, COOKIE_OPTIONS)
    }
    await sdk.store.cart.createLineItem(cartId, {
      variant_id: variantId,
      quantity,
    })
    // 从直播间带来的归因 cookie 并入 cart.metadata（无 cookie 时为空操作）
    await attachLiveAttributionToCart(cartId)
    // 同意后把匿名归因（visitor/utm/click_id）并入 cart.metadata，供订单转化归因
    const token = await getAuthToken()
    await attachGrowthAttributionToCart(cartId, token)
    void trackServerGrowthEvent("add_to_cart", {
      path: failurePath,
      object_id: variantId,
      metadata: { variant_id: variantId, quantity },
    })
  } catch {
    fail(failurePath, "加入购物车失败，请稍后重试")
  }

  revalidatePath("/cart")
  revalidatePath("/checkout")
  revalidatePath("/")
  redirect("/cart")
}

export async function updateLineItem(formData: FormData) {
  const lineId = String(formData.get("line_id") ?? "").trim()
  const quantity = Math.floor(Number(formData.get("quantity") ?? 1))
  const cartId = await getCartId()
  if (!cartId || !lineId) {
    fail("/cart", "购物车不存在")
  }

  try {
    if (!Number.isFinite(quantity) || quantity < 1) {
      await sdk.store.cart.deleteLineItem(cartId, lineId)
    } else {
      await sdk.store.cart.updateLineItem(cartId, lineId, { quantity })
    }
  } catch {
    fail("/cart", "更新数量失败")
  }

  revalidatePath("/cart")
  revalidatePath("/checkout")
  redirect("/cart")
}

export async function removeLineItem(formData: FormData) {
  const lineId = String(formData.get("line_id") ?? "").trim()
  const cartId = await getCartId()
  if (!cartId || !lineId) {
    fail("/cart", "购物车不存在")
  }

  try {
    await sdk.store.cart.deleteLineItem(cartId, lineId)
  } catch {
    fail("/cart", "删除商品失败")
  }

  revalidatePath("/cart")
  revalidatePath("/checkout")
  redirect("/cart")
}

export async function placeOrder(formData: FormData) {
  const token = await getAuthToken()
  if (!token) {
    redirect("/login?redirect=/checkout")
  }

  const cart = await getCart()
  if (!cart) {
    redirect("/cart")
  }
  if (!cart.items?.length) {
    redirect("/products")
  }
  void trackServerGrowthEvent("begin_checkout", { path: "/checkout" })

  const email = String(formData.get("email") ?? "").trim()
  const firstName = String(formData.get("first_name") ?? "").trim()
  const lastName = String(formData.get("last_name") ?? "").trim()
  const company = String(formData.get("company") ?? "").trim()
  const phone = String(formData.get("phone") ?? "").trim()
  const address1 = String(formData.get("address_1") ?? "").trim()
  const address2 = String(formData.get("address_2") ?? "").trim()
  const city = String(formData.get("city") ?? "").trim()
  const province = String(formData.get("province") ?? "").trim()
  const postalCode = String(formData.get("postal_code") ?? "").trim()
  const countryCode = (
    String(formData.get("country") ?? "") || DEFAULT_COUNTRY_CODE
  ).toLowerCase()
  const shippingOptionId = String(
    formData.get("shipping_option_id") ?? ""
  ).trim()
  const providerId = String(formData.get("provider_id") ?? "").trim()

  if (!email || !email.includes("@")) {
    fail("/checkout", "请填写有效的联系邮箱")
  }
  if (!firstName || !address1 || !city || !postalCode) {
    fail("/checkout", "请完整填写收货人、地址与邮编")
  }
  if (!shippingOptionId) {
    fail("/checkout", "请选择配送方式")
  }
  if (!providerId) {
    fail("/checkout", "当前区域没有可用的支付方式")
  }

  const allowedCountries = new Set(
    (cart.region?.countries ?? []).map((country) => country.iso_2?.toLowerCase())
  )
  if (allowedCountries.size > 0 && !allowedCountries.has(countryCode)) {
    fail("/checkout", "收货国家不在当前销售区域内")
  }

  const address = {
    first_name: firstName,
    last_name: lastName || undefined,
    company: company || undefined,
    phone: phone || undefined,
    address_1: address1,
    address_2: address2 || undefined,
    city,
    province: province || undefined,
    postal_code: postalCode,
    country_code: countryCode,
  }

  let orderId: string | null = null
  let failure: string | null = null
  try {
    await sdk.store.cart.update(
      cart.id,
      {
        email,
        shipping_address: address,
        billing_address: address,
      },
      {},
      authHeaders(token)
    )
    await sdk.store.cart.addShippingMethod(
      cart.id,
      {
        option_id: shippingOptionId,
      },
      {},
      authHeaders(token)
    )
    const { cart: updated } = await sdk.store.cart.retrieve(cart.id, {
      fields: CART_FIELDS,
    })
    await sdk.store.payment.initiatePaymentSession(
      updated,
      {
        provider_id: providerId,
      },
      {},
      authHeaders(token)
    )
    // 下单前确保匿名归因已写入 cart metadata（随订单复制到 order.metadata）
    await attachGrowthAttributionToCart(cart.id, token)
    const result = await sdk.store.cart.complete(
      cart.id,
      {},
      authHeaders(token)
    )
    if (result.type === "order") {
      orderId = result.order.id
    } else {
      failure = result.error?.message ?? "下单失败，请稍后重试"
    }
  } catch {
    failure = "下单失败，请检查收货信息后重试"
  }

  if (!orderId) {
    fail("/checkout", failure ?? "下单失败，请稍后重试")
  }

  const store = await cookies()
  store.delete(CART_COOKIE)
  revalidatePath("/")
  revalidatePath("/cart")
  redirect(`/order/${orderId}`)
}
