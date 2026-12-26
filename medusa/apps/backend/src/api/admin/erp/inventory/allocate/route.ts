import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { randomUUID } from "crypto"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import {
  buildAllocationPlan,
  InventoryAllocationError,
} from "../../../../../lib/inventory-allocation"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { M3_DEFAULT_STORE_CODE } from "../../../../../lib/m3-multi-store"

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/**
 * 成品仓 -> 商品仓 库存划拨（管理端）。
 *
 * 1. 解析商品/变体对应的 OFBiz 商品 ID、店铺与仓映射；
 * 2. 调 OFBiz `POST /carpai/inventory/transfer`（事务 + 幂等 + 源仓 ATP 校验，成品仓 -N、商品仓镜像仓 +N）；
 * 3. 以 OFBiz 商品仓镜像仓当前 onHand 为权威值，把 Medusa 商品仓库存水平调整到一致（绝对对齐，重试不重复加）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const productModule = req.scope.resolve(Modules.PRODUCT) as any

  let variantId = bodyString(body, "variantId", "variant_id")
  let productIdInput = bodyString(body, "productId", "product_id")
  let storeCode = bodyString(body, "storeCode", "store_code")

  try {
    let variantMetadata: Record<string, unknown> = {}
    if (variantId) {
      const { data } = await query.graph({
        entity: "variant",
        fields: ["id", "product_id", "metadata"],
        filters: { id: variantId },
      })
      const variant = (data?.[0] ?? null) as
        | { id: string; product_id?: string; metadata?: Record<string, unknown> | null }
        | null
      if (!variant) {
        res.status(404).json({ code: 40401, message: `商品变体不存在: ${variantId}` })
        return
      }
      variantMetadata = (variant.metadata ?? {}) as Record<string, unknown>
      productIdInput = productIdInput || (variant.product_id ?? "")
    }

    if (!productIdInput) {
      res.status(422).json({ code: 42201, message: "缺少 variantId 或 productId" })
      return
    }

    const [product] = (await productModule.listProducts(
      { id: productIdInput },
      { relations: ["variants"], take: 1 }
    )) as Array<{
      id: string
      metadata?: Record<string, unknown> | null
      variants?: Array<{ id: string; metadata?: Record<string, unknown> | null }>
    }>
    if (!product) {
      res.status(404).json({ code: 40401, message: `商品不存在: ${productIdInput}` })
      return
    }

    const metadata = (product.metadata ?? {}) as Record<string, unknown>
    const ofbizProductId =
      typeof metadata.ofbiz_product_id === "string" ? metadata.ofbiz_product_id.trim() : ""
    if (!ofbizProductId) {
      res.status(422).json({
        code: 42201,
        message: `商品未绑定 ofbiz_product_id: ${product.id}`,
      })
      return
    }
    if (!variantId) {
      variantId = product.variants?.[0]?.id ?? ""
      variantMetadata = (product.variants?.[0]?.metadata ?? {}) as Record<string, unknown>
    }
    if (!variantId) {
      res.status(422).json({ code: 42201, message: `商品没有可划拨的变体: ${product.id}` })
      return
    }

    const metadataStoreCode =
      (typeof variantMetadata.store_code === "string" && variantMetadata.store_code.trim()) ||
      (typeof metadata.store_code === "string" && metadata.store_code.trim()) ||
      M3_DEFAULT_STORE_CODE

    const plan = buildAllocationPlan({
      productId: ofbizProductId,
      storeCode: storeCode || metadataStoreCode,
      quantity: body.quantity as number | string,
      fromFacilityId: bodyString(body, "fromFacilityId", "from_facility_id") || null,
      toFacilityId: bodyString(body, "toFacilityId", "to_facility_id") || null,
      requestId: bodyString(body, "requestId", "request_id") || randomUUID(),
      note: bodyString(body, "note") || null,
    })

    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as {
      transferInventory: (payload: {
        productId: string
        fromFacilityId: string
        toFacilityId: string
        quantity: number
        requestId: string
        note?: string
      }) => Promise<{
        transferId: string
        requestId: string
        quantity: number
        statusId: string
        idempotentReplay: boolean
        balances: {
          from: { facilityId: string; onHand: number; availableToPromise: number }
          to: { facilityId: string; onHand: number; availableToPromise: number }
        }
      }>
    }

    const transfer = await adapter.transferInventory({
      productId: plan.productId,
      fromFacilityId: plan.fromFacilityId,
      toFacilityId: plan.toFacilityId,
      quantity: plan.quantity,
      requestId: plan.requestId,
      ...(plan.note ? { note: plan.note } : {}),
    })

    // 解析 Medusa 商品仓库存地点与变体关联库存项
    const stockLocationService = req.scope.resolve(Modules.STOCK_LOCATION) as any
    const locations = (await stockLocationService.listStockLocations({}, { take: 100 })) as Array<{
      id: string
      metadata?: Record<string, unknown> | null
    }>
    let location =
      locations.find((item) => item.metadata?.ofbiz_facility_id === plan.toFacilityId) ?? null
    if (!location && locations.length === 1) {
      // 单仓历史部署：种子仅一个库存地点且尚未写 ofbiz_facility_id 元数据
      location = locations[0]
    }
    if (!location) {
      res.status(422).json({
        code: 42201,
        message: `未找到映射到商品仓 ${plan.toFacilityId} 的 Medusa 库存地点`,
      })
      return
    }

    const { data: variantData } = await query.graph({
      entity: "variant",
      fields: [
        "id",
        "inventory_items.inventory_item_id",
        "inventory_items.required_quantity",
      ],
      filters: { id: variantId },
    })
    const inventoryLinks = ((variantData?.[0] as { inventory_items?: Array<Record<string, unknown>> } | undefined)
      ?.inventory_items ?? []) as Array<{ inventory_item_id?: string; required_quantity?: number }>
    const inventoryItemId = inventoryLinks.find((link) => typeof link.inventory_item_id === "string")
      ?.inventory_item_id
    if (!inventoryItemId) {
      res.status(422).json({
        code: 42201,
        message: `变体未关联库存项，无法同步商品仓库存: ${variantId}`,
      })
      return
    }
    const requiredQuantity = Number(inventoryLinks[0]?.required_quantity ?? 1) || 1

    // 以 OFBiz 商品仓镜像仓 onHand 为权威值绝对对齐 Medusa stocked_quantity
    const targetStocked = Number(transfer.balances?.to?.onHand ?? plan.quantity)
    const inventoryService = req.scope.resolve(Modules.INVENTORY) as any
    let currentStocked = 0
    let levelExists = true
    try {
      const level = await inventoryService.retrieveInventoryLevelByItemAndLocation(
        inventoryItemId,
        location.id
      )
      currentStocked = Number(level?.stocked_quantity ?? 0)
    } catch {
      levelExists = false
    }
    const delta = targetStocked - currentStocked
    if (!levelExists) {
      await inventoryService.createInventoryLevels([
        {
          inventory_item_id: inventoryItemId,
          location_id: location.id,
          stocked_quantity: targetStocked,
        },
      ])
    } else if (delta !== 0) {
      await inventoryService.adjustInventory(inventoryItemId, location.id, delta)
    }

    await recordErpAdminAudit(req, {
      action: "inventory.allocate",
      targetType: "carpai_inventory_transfer",
      targetId: transfer.transferId,
      statusCode: transfer.idempotentReplay ? 200 : 201,
      detail: {
        storeCode: plan.storeCode,
        productId: plan.productId,
        variantId,
        fromFacilityId: plan.fromFacilityId,
        toFacilityId: plan.toFacilityId,
        quantity: plan.quantity,
        requestId: plan.requestId,
        idempotentReplay: transfer.idempotentReplay,
        medusaLocationId: location.id,
        medusaStockedBefore: currentStocked,
        medusaStockedAfter: targetStocked,
        requiredQuantity,
      },
    })

    res.status(transfer.idempotentReplay ? 200 : 201).json({
      transfer,
      medusa: {
        locationId: location.id,
        inventoryItemId,
        stockedBefore: currentStocked,
        stockedAfter: targetStocked,
        adjusted: delta,
      },
    })
  } catch (error) {
    if (error instanceof InventoryAllocationError) {
      const status = error.code === "unknown_store" ? 422 : 422
      res.status(status).json({ code: 42232, message: error.message })
      return
    }
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "inventory.allocate",
        targetType: "carpai_inventory_transfer",
        targetId: null,
        result: "failure",
        statusCode: status,
        detail: { productId: productIdInput, error: error.message.slice(0, 500), code: error.code },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "inventory.allocate",
      targetType: "carpai_inventory_transfer",
      targetId: null,
      result: "failure",
      statusCode: 502,
      detail: { productId: productIdInput, error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
