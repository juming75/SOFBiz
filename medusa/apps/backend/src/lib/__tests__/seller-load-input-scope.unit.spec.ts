import { loadSellerMetricsInput } from "../seller/load-input"
import { GROWTH_MODULE } from "../../modules/growth"
import { ERP_INTEGRATION_MODULE } from "../../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"

/**
 * R1 行级隔离：loadSellerMetricsInput 必须把 scope_id 下推到全部 growth 行为表查询，
 * 任何一个列表调用退化为 {} 全量过滤都会造成跨 scope 串数据。
 * ERP/OFBiz 解析失败被既有降级逻辑吞掉（返回空/blocked），不影响本断言。
 */
describe("loadSellerMetricsInput scope pushdown (R1)", () => {
  it("六个 growth 列表查询全部携带 scope_id 过滤", async () => {
    const calls: Array<{ method: string; filter: Record<string, unknown> }> = []
    const record = (method: string) => async (filter: Record<string, unknown>) => {
      calls.push({ method, filter })
      return []
    }
    const growth = {
      listGrowthEvents: record("events"),
      listGrowthRfqs: record("rfqs"),
      listGrowthConversions: record("conversions"),
      listGrowthTouches: record("touches"),
      listGrowthTrafficObservations: record("traffic"),
      listGrowthMetricThresholds: record("thresholds"),
    }
    const container = {
      resolve: (token: unknown) => {
        if (token === GROWTH_MODULE) return growth
        if (token === ERP_INTEGRATION_MODULE) throw new Error("erp unavailable in test")
        if (token === OFBIZ_ADAPTER_MODULE) throw new Error("ofbiz unavailable in test")
        throw new Error(`unexpected token: ${String(token)}`)
      },
    }

    const result = await loadSellerMetricsInput(container as never, {
      days: 7,
      scopeId: "store_9001",
      now: new Date("2026-12-28T00:00:00.000Z"),
    })

    expect(result.scopeId).toBe("store_9001")
    const byMethod = Object.fromEntries(calls.map((call) => [call.method, call.filter]))
    expect(Object.keys(byMethod).sort()).toEqual(
      ["conversions", "events", "rfqs", "thresholds", "touches", "traffic"].sort()
    )
    for (const [method, filter] of Object.entries(byMethod)) {
      expect({ method, scope_id: filter.scope_id }).toEqual({
        method,
        scope_id: "store_9001",
      })
    }
    // 阈值查询保持 scope_type=seller 复合过滤
    expect(byMethod.thresholds.scope_type).toBe("seller")
  })
})
