import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { addToCartWorkflow, updateCartWorkflow } from "@medusajs/medusa/core-flows"
import { LIVE_META_KEYS } from "../../../../../subscribers/live-order-attribution"

interface LiveCartLineInput {
  cart_id?: string
  live_session_id?: string
  live_room_id?: string
  anchor_type?: string
  items?: Array<{ product_id?: string; quantity?: number }>
}

interface ProductLike {
  id: string
  metadata?: Record<string, unknown> | null
  variants?: Array<{ id: string }> | null
}

/**
 * 直播间小黄车加购（T17）：把 OFBiz 商品加入现有 Medusa 购物车并透传直播归因。
 *
 * POST /store/live/cart/lines
 * body: {
 *   cart_id, live_session_id, live_room_id?, anchor_type?,
 *   items: [{ product_id, quantity }]
 * }
 *
 * - 商品映射：取 Medusa 商品 metadata.ofbiz_product_id（由 ofbiz-catalog-sync 任务写入）对应的第一个变体；
 * - 加购走 core-flow addToCartWorkflow，归因写进 cart.metadata（completeCart 时复制到 order.metadata），
 *   订单成立后由 order.placed 订阅器回写 OFBiz OrderAttribute（T8）；
 * - 任一商品尚未同步到商城时整单拒绝，返回 404 与未映射清单，避免半单归因。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as LiveCartLineInput
  const cartId = body.cart_id?.trim()
  const liveSessionId = body.live_session_id?.trim()
  const rawItems = (body.items ?? []).filter((item) => item?.product_id)

  if (!cartId) {
    res.status(400).json({ code: "LIVE_CART_ID_REQUIRED", message: "缺少 cart_id" })
    return
  }
  if (!liveSessionId) {
    res.status(400).json({ code: "LIVE_SESSION_REQUIRED", message: "缺少 live_session_id" })
    return
  }
  if (rawItems.length === 0) {
    res.status(400).json({ code: "LIVE_ITEMS_REQUIRED", message: "缺少待加购商品 items" })
    return
  }

  const cartModule = req.scope.resolve(Modules.CART)
  const productModule = req.scope.resolve(Modules.PRODUCT)

  try {
    await cartModule.retrieveCart(cartId)
  } catch {
    res.status(404).json({ code: "CART_NOT_FOUND", message: `购物车不存在: ${cartId}` })
    return
  }

  // 与 ofbiz-catalog-sync 同口径：按商品 metadata.ofbiz_product_id 建立 OFBiz → Medusa 映射
  const products = (await productModule.listProducts(
    {},
    { relations: ["variants"], take: 500 }
  )) as ProductLike[]
  const variantByOfbizId = new Map<string, string>()
  for (const product of products) {
    const ofbizId = product.metadata?.ofbiz_product_id
    const variantId = product.variants?.[0]?.id
    if (typeof ofbizId === "string" && ofbizId && variantId) {
      variantByOfbizId.set(ofbizId, variantId)
    }
  }

  const lines: Array<{ variant_id: string; quantity: number }> = []
  const unmapped: string[] = []
  for (const item of rawItems) {
    const productId = String(item.product_id)
    const variantId = variantByOfbizId.get(productId)
    if (!variantId) {
      unmapped.push(productId)
      continue
    }
    const quantity = Math.max(1, Math.floor(Number(item.quantity ?? 1)) || 1)
    lines.push({ variant_id: variantId, quantity })
  }
  if (unmapped.length > 0) {
    res.status(404).json({
      code: "LIVE_PRODUCT_NOT_SYNCED",
      message: `商品尚未同步到商城，无法加入购物车: ${unmapped.join(", ")}`,
      unmapped,
    })
    return
  }

  await addToCartWorkflow(req.scope).run({
    input: { cart_id: cartId, items: lines },
  })

  await updateCartWorkflow(req.scope).run({
    input: {
      id: cartId,
      metadata: {
        [LIVE_META_KEYS.sessionId]: liveSessionId,
        ...(body.live_room_id ? { [LIVE_META_KEYS.roomId]: body.live_room_id } : {}),
        [LIVE_META_KEYS.anchorType]: (body.anchor_type ?? "ROBOT").toUpperCase(),
        [LIVE_META_KEYS.cartId]: cartId,
      },
    },
  })

  const cart = await cartModule.retrieveCart(cartId, { relations: ["items"] })
  res.json({ cart })
}
