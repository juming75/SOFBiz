import { authHeaders } from "./auth"
import { getCartId } from "./data/cart"
import { sdk } from "./medusa"

/** 登录成功后把匿名购物车迁移到当前客户；失败时不影响登录。 */
export async function transferGuestCart(token: string) {
  const cartId = await getCartId()
  if (!cartId) {
    return
  }
  try {
    await sdk.store.cart.transferCart(cartId, {}, authHeaders(token))
  } catch {
    // 购物车已属于该客户或已完成后端会拒绝，无需阻断登录
  }
}
