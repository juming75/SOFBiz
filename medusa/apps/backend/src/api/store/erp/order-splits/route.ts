import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { listOrderStoreSplits } from "../../../../lib/order-store-splits"
import { getM3StoreDefinition } from "../../../../lib/m3-multi-store"

interface OrderSnapshot {
  id: string
  email?: string | null
  customer_id?: string | null
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const orderId = stringValue(req.query.order_id)
  const email = stringValue(req.query.customer_email)
  const authCustomerId = stringValue(
    (req as unknown as { auth_context?: { actor_id?: unknown } }).auth_context?.actor_id
  )

  if (!orderId) {
    res.status(400).json({ code: 40001, message: "缺少 order_id" })
    return
  }
  if (!authCustomerId && !email) {
    res.status(403).json({ code: 40302, message: "需要客户登录态，或提供与订单一致的 customer_email" })
    return
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "email", "customer_id"],
    filters: { id: orderId },
  })
  const order = (data?.[0] ?? null) as OrderSnapshot | null
  if (!order) {
    res.status(404).json({ code: 40401, message: `订单不存在: ${orderId}` })
    return
  }

  const emailMatches = !!email && !!order.email && email.toLowerCase() === order.email.toLowerCase()
  const ownerMatches = !!authCustomerId && !!order.customer_id && authCustomerId === order.customer_id
  if (!emailMatches && !ownerMatches) {
    res.status(403).json({ code: 40302, message: "无权查看该订单拆单" })
    return
  }

  const splits = await listOrderStoreSplits(req.scope, orderId)
  const items = splits.map((split) => {
    let storeName = split.store_code
    try {
      storeName = getM3StoreDefinition(split.store_code).name
    } catch {
      // 未知店铺仍返回 code，便于排障；不向客户端暴露内部错误堆栈。
    }
    return {
      id: split.id,
      order_id: split.order_id,
      store_code: split.store_code,
      store_name: storeName,
      currency_code: split.currency_code,
      item_ids: split.item_ids ?? [],
      items_amount: split.items_amount ?? split.gross_amount,
      shipping_amount: split.shipping_amount ?? "0.00",
      tax_amount: split.tax_amount ?? "0.00",
      discount_amount: split.discount_amount ?? "0.00",
      payable_amount: split.payable_amount,
      status: split.status,
      fulfillment_status: split.sync_status,
      channel_order_id: split.channel_order_id ?? null,
      ofbiz_order_id: split.ofbiz_order_id ?? null,
      updated_at: split.updated_at ?? null,
    }
  })

  res.json({ order_id: orderId, items, count: items.length })
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim()
  return null
}
