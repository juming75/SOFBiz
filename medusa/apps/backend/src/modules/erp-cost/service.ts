import { MedusaService } from "@medusajs/framework/utils"
import ErpCostSnapshot from "./models/erp-cost-snapshot"

class ErpCostModuleService extends MedusaService({
  ErpCostSnapshot,
}) {
  /**
   * 按 OFBiz snapshotId 或商品+来源幂等 upsert 成本投影。
   * 同步任务单条失败不应影响其他商品，调用方负责记录日志。
   */
  async upsertFromOfbiz(input: {
    ofbiz_snapshot_id?: string | null
    product_id: string
    variant_id?: string | null
    ofbiz_product_id: string
    facility_id?: string | null
    cost_domain?: string | null
    source_type?: string | null
    source_id?: string | null
    currency_code?: string | null
    unit_cost?: number | string | null
    weighted_avg_unit_cost?: number | string | null
    landed_cost?: number | string | null
    quantity?: number | string | null
    cumulative_quantity?: number | string | null
    cumulative_cost?: number | string | null
    detail?: Record<string, unknown> | null
    synced_at?: Date | string | null
  }) {
    const numeric = (value: number | string | null | undefined) =>
      value === null || value === undefined || value === "" ? null : Number(value)
    const syncedAt = input.synced_at ? new Date(input.synced_at) : new Date()
    const payload = {
      ofbiz_snapshot_id: input.ofbiz_snapshot_id ?? null,
      product_id: input.product_id,
      variant_id: input.variant_id ?? null,
      ofbiz_product_id: input.ofbiz_product_id,
      facility_id: input.facility_id ?? null,
      cost_domain: input.cost_domain ?? "PURCHASE",
      source_type: input.source_type ?? "OFBIZ_SYNC",
      source_id: input.source_id ?? null,
      currency_code: input.currency_code ?? "CNY",
      unit_cost: numeric(input.unit_cost),
      weighted_avg_unit_cost: numeric(input.weighted_avg_unit_cost),
      landed_cost: numeric(input.landed_cost),
      quantity: numeric(input.quantity),
      cumulative_quantity: numeric(input.cumulative_quantity),
      cumulative_cost: numeric(input.cumulative_cost),
      detail: input.detail ?? null,
      synced_at: syncedAt,
    }

    if (input.ofbiz_snapshot_id) {
      const existing = await this.listErpCostSnapshots(
        { ofbiz_snapshot_id: input.ofbiz_snapshot_id },
        { take: 1 }
      )
      if (existing[0]) {
        return await this.updateErpCostSnapshots({ id: existing[0].id }, payload)
      }
    }

    const fallback = await this.listErpCostSnapshots(
      {
        product_id: input.product_id,
        variant_id: input.variant_id ?? null,
        source_type: payload.source_type,
        source_id: input.source_id ?? null,
      },
      { take: 1 }
    )
    if (fallback[0]) {
      return await this.updateErpCostSnapshots({ id: fallback[0].id }, payload)
    }
    return await this.createErpCostSnapshots(payload)
  }
}

export default ErpCostModuleService
