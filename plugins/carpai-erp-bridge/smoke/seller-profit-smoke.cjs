/**
 * P1a 利润瀑布与落地成本冒烟脚本（seller-data-decisions Task 5 / TR-5.2）
 *
 * 覆盖：OFBiz JWT、成本费率创建/幂等重放/同键冲突/非法参数、停用、利润瀑布完整计算与
 * 零容差勾稽（Σ明细=totalCost、netRevenue-totalCost=grossProfit）、重复计算幂等与重算 revision、
 * 缺数缺口清单（INCOMPLETE）、跨币种汇率缺失与补录、聚合汇总与明细勾稽、缺口检查接口。
 *
 * 运行（Node 20+，需能解析 pg，可设置 NODE_PATH=medusa/node_modules）：
 *   OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=*** \
 *   OFBIZ_DATABASE_URL=postgres://user:pass@host:5432/ofbiz \
 *   SMOKE_ALLOW_WRITES=1 \
 *   node plugins/carpai-erp-bridge/smoke/seller-profit-smoke.cjs
 *
 * 可选环境变量：SMOKE_OFBIZ_BASE（默认 http://127.0.0.1:8089）
 * 注意：脚本会写入带唯一 runId 的隔离测试数据并在结束时清理；未设置 SMOKE_ALLOW_WRITES=1 拒绝执行。
 */
const fs = require("fs")
const path = require("path")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const OFBIZ_BASE = process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
const OFBIZ_REST = `${OFBIZ_BASE}/rest`

function readEnv(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=")
    if (idx > 0 && !line.trim().startsWith("#")) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}

const backendEnv = readEnv(path.join(REPO_ROOT, "medusa/apps/backend/.env"))
const env = { ...backendEnv, ...process.env }
const OFBIZ_USER = env.OFBIZ_REST_USER || env.OFBIZ_USER || ""
const OFBIZ_PASS = env.OFBIZ_REST_PASSWORD || ""
const OFBIZ_DB_URL = env.OFBIZ_DATABASE_URL || ""

const results = []
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${detail}`)
}

async function jfetch(url, opts) {
  const res = await fetch(url, opts)
  const text = await res.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: res.status, body }
}

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100
}

async function main() {
  if (!OFBIZ_USER || !OFBIZ_PASS) {
    console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
    process.exit(2)
  }
  if (!OFBIZ_DB_URL) {
    console.error("缺少 OFBIZ_DATABASE_URL（脚本不提供内置数据库凭据）")
    process.exit(2)
  }
  if (env.SMOKE_ALLOW_WRITES !== "1") {
    console.error("拒绝执行：脚本会写入隔离测试数据，请确认目标为一次性本地/CI 环境后设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }

  const runId = Date.now().toString(36).toUpperCase().slice(-8)
  const productId = `SP${runId}`
  const orderId = `SPO${runId}`
  const fxProductId = `SPX${runId}`
  const fxOrderId = `SPXO${runId}`
  const createdRateIds = []
  const createdFxIds = []
  const createdLandedCostIds = []

  let token = null
  try {
    const basic = "Basic " + Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASS}`).toString("base64")
    const r = await jfetch(`${OFBIZ_REST}/auth/carpai/token`, {
      method: "POST",
      headers: { Authorization: basic, "Content-Type": "application/json", "Accept-Language": "zh-CN" },
    })
    token = r.body?.access_token ?? r.body?.data?.access_token ?? r.body?.token ?? null
    check("OFBiz JWT 签发", Boolean(token), `HTTP ${r.status}`)
  } catch (e) {
    check("OFBiz JWT 签发", false, e.message)
  }
  const auth = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  }

  const db = new Client({ connectionString: OFBIZ_DB_URL })
  await db.connect()
  const orderDate = "2026-12-20 10:00:00"
  const effectiveFrom = "2026-01-01 00:00:00"

  async function createRate(payload) {
    const r = await jfetch(`${OFBIZ_REST}/carpai/costs/rates`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ ...payload, effectiveFrom, sourceType: "FIXTURE", sourceRef: payload.sourceRef || "fixture:smoke" }),
    })
    const rateId = r.body?.data?.rate?.rateId
    if (rateId) createdRateIds.push(rateId)
    return r
  }

  try {
    // 1. 隔离测试数据：商品 + HS + 订单 + 行 + 折扣 + 订单属性
    await db.query("DELETE FROM product_attribute WHERE product_id IN ($1,$2)", [productId, fxProductId])
    await db.query("DELETE FROM order_attribute WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
    await db.query("DELETE FROM order_adjustment WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
    await db.query("DELETE FROM order_item WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
    await db.query("DELETE FROM order_header WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
    await db.query("DELETE FROM product WHERE product_id IN ($1,$2)", [productId, fxProductId])

    await db.query(
      "INSERT INTO product (product_id, product_type_id, internal_name) VALUES ($1,'FINISHED_GOOD',$2), ($3,'FINISHED_GOOD',$4)",
      [productId, `SMOKE ${runId}`, fxProductId, `SMOKE FX ${runId}`]
    )
    await db.query(
      "INSERT INTO product_attribute (product_id, attr_name, attr_value) VALUES ($1,'HS_CODE','481910'), ($2,'HS_CODE','481910')",
      [productId, fxProductId]
    )
    for (const [oid, pid, qty, price] of [
      [orderId, productId, 2, 100],
      [fxOrderId, fxProductId, 2, 100],
    ]) {
      await db.query(
        `INSERT INTO order_header (order_id, order_type_id, order_name, sales_channel_enum_id, order_date, entry_date,
          status_id, currency_uom, product_store_id)
         VALUES ($1,'SALES_ORDER',$2,'WEB_SALES_CHANNEL',$3,$3,'ORDER_CREATED','CNY','9000')`,
        [oid, `SMOKE ${oid}`, orderDate]
      )
      await db.query(
        `INSERT INTO order_item (order_id, order_item_seq_id, order_item_type_id, product_id, quantity, unit_price, status_id)
         VALUES ($1,'00001','PRODUCT_ORDER_ITEM',$2,$3,$4,'ITEM_CREATED')`,
        [oid, pid, qty, price]
      )
      await db.query(
        `INSERT INTO order_attribute (order_id, attr_name, attr_value) VALUES
         ($1,'CARPAI_MARKET_CODE','US'), ($1,'CARPAI_CHANNEL_CODE','STOREFRONT')`,
        [oid]
      )
    }
    await db.query(
      `INSERT INTO order_adjustment (order_adjustment_id, order_id, order_item_seq_id, order_adjustment_type_id, amount)
       VALUES ($1,$2,'_NA_','DISCOUNT_ADJUSTMENT',-20.00)`,
      [`SMA${runId}`, orderId]
    )

    // 2. 参数校验与冲突
    const invalid = await createRate({
      rateTypeId: "PURCHASE",
      scopeType: "PRODUCT",
      productId,
      calcMethod: "PERCENT",
      percentRate: "0.1",
      percentBase: "ITEM_AMOUNT",
      currencyUomId: "CNY",
    })
    check("非法费率返回 422/42248", invalid.status === 422 && invalid.body?.code === 42248, `HTTP ${invalid.status} code=${invalid.body?.code}`)

    const missingDisable = await jfetch(`${OFBIZ_REST}/carpai/costs/rates/NOT-EXIST/disable`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    check("停用不存在费率返回 404/40422", missingDisable.status === 404 && missingDisable.body?.code === 40422, `HTTP ${missingDisable.status} code=${missingDisable.body?.code}`)

    // 3. 创建 8 个必需成本要素
    const rateSpecs = [
      { rateTypeId: "PURCHASE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "30.00", currencyUomId: "CNY" },
      { rateTypeId: "FIRST_LEG", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "5.00", currencyUomId: "CNY" },
      { rateTypeId: "DUTY", scopeType: "PRODUCT_MKT", productId, marketCode: "US", hsCode: "481910", calcMethod: "PERCENT", percentRate: "0.10", percentBase: "DECLARED_VALUE", currencyUomId: "CNY" },
      { rateTypeId: "PAYMENT_FEE", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.03", percentBase: "NET_REVENUE", currencyUomId: "CNY" },
      { rateTypeId: "COMMISSION", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.05", percentBase: "NET_REVENUE", currencyUomId: "CNY" },
      { rateTypeId: "LAST_MILE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "4.00", currencyUomId: "CNY" },
      { rateTypeId: "RETURN_LOSS", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.02", percentBase: "NET_REVENUE", currencyUomId: "CNY" },
      { rateTypeId: "WAREHOUSE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "1.50", currencyUomId: "CNY" },
    ]
    let allCreated = true
    for (const spec of rateSpecs) {
      const r = await createRate(spec)
      if (r.status !== 201 || r.body?.code !== 0) {
        allCreated = false
        console.log("create rate failed:", spec.rateTypeId, r.status, JSON.stringify(r.body).slice(0, 200))
      }
    }
    check("创建 8 个必需成本要素费率", allCreated, `count=${createdRateIds.length}`)

    const replay = await createRate(rateSpecs[0])
    check("同键同体幂等重放 200/replayed", replay.status === 200 && replay.body?.data?.replayed === true, `HTTP ${replay.status}`)
    const conflict = await createRate({ ...rateSpecs[0], unitAmount: "31.00" })
    check("同键不同体冲突 409/40910", conflict.status === 409 && conflict.body?.code === 40910, `HTTP ${conflict.status} code=${conflict.body?.code}`)

    // 4. 计算利润瀑布（完整）
    const compute = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ orderId }),
    })
    const snapshot = compute.body?.data?.snapshots?.[0]
    if (snapshot?.landedCostId) createdLandedCostIds.push(snapshot.landedCostId)
    check(
      "计算利润瀑布 COMPLETE",
      compute.status === 200 && compute.body?.code === 0 && snapshot?.statusId === "COMPLETE" && compute.body?.data?.completeCount === 1,
      `HTTP ${compute.status} status=${snapshot?.statusId}`
    )
    const itemSum = (snapshot?.items ?? []).reduce((sum, item) => sum + Number(item.amount || 0), 0)
    check(
      "8 要素金额与零容差勾稽",
      snapshot &&
        round2(snapshot.itemAmount) === 200 &&
        round2(snapshot.discountAmount) === 20 &&
        round2(snapshot.netRevenue) === 180 &&
        round2(snapshot.totalCost) === 106 &&
        round2(snapshot.grossProfit) === 74 &&
        round2(itemSum) === round2(snapshot.totalCost) &&
        round2(snapshot.netRevenue - snapshot.totalCost) === round2(snapshot.grossProfit) &&
        Number(snapshot.grossMarginRate) === 0.411111,
      `totalCost=${snapshot?.totalCost} grossProfit=${snapshot?.grossProfit} itemSum=${round2(itemSum)} margin=${snapshot?.grossMarginRate}`
    )

    const computeReplay = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ orderId }),
    })
    check(
      "重复计算幂等（同快照 revision=1）",
      computeReplay.body?.data?.snapshots?.[0]?.landedCostId === snapshot?.landedCostId &&
        Number(computeReplay.body?.data?.snapshots?.[0]?.revision) === 1,
      `landedCostId=${computeReplay.body?.data?.snapshots?.[0]?.landedCostId}`
    )
    const recompute = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ orderId, recalculate: true }),
    })
    check(
      "recalculate 重算递增 revision=2",
      recompute.body?.data?.snapshots?.[0]?.landedCostId === snapshot?.landedCostId &&
        Number(recompute.body?.data?.snapshots?.[0]?.revision) === 2,
      `revision=${recompute.body?.data?.snapshots?.[0]?.revision}`
    )

    // 5. 查询瀑布与缺口
    const query = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall?orderId=${encodeURIComponent(orderId)}`, { headers: auth })
    check(
      "查询利润瀑布返回快照与明细",
      query.status === 200 && query.body?.data?.count === 1 && query.body?.data?.snapshots?.[0]?.items?.length === 8,
      `HTTP ${query.status} items=${query.body?.data?.snapshots?.[0]?.items?.length}`
    )

    const gaps = await jfetch(
      `${OFBIZ_REST}/carpai/margin/gaps?productId=${encodeURIComponent(productId)}&marketCode=US&channelCode=STOREFRONT`,
      { headers: auth }
    )
    check(
      "缺口检查：8 要素已配置无缺口",
      gaps.status === 200 && gaps.body?.data?.gaps?.length === 0 && gaps.body?.data?.resolved?.length === 8,
      `gaps=${gaps.body?.data?.gaps?.length} resolved=${gaps.body?.data?.resolved?.length}`
    )

    // 6. 聚合汇总与明细勾稽
    const summary = await jfetch(
      `${OFBIZ_REST}/carpai/margin/summary?from=${encodeURIComponent("2026-12-01 00:00:00")}&to=${encodeURIComponent("2026-12-31 23:59:59")}&groupBy=day`,
      { headers: auth }
    )
    const row = (summary.body?.data?.rows ?? []).find((item) => item.bucket === "2026-12-20" && item.currencyUomId === "CNY")
    check(
      "聚合汇总与明细零容差勾稽",
      summary.status === 200 &&
        row &&
        round2(Number(row.netRevenue) - Number(row.totalCost)) === round2(Number(row.grossProfit)) &&
        Number(summary.body?.data?.coverage?.ratio) > 0,
      `row=${row ? `${row.netRevenue}/${row.totalCost}/${row.grossProfit}` : "missing"} coverage=${summary.body?.data?.coverage?.ratio}`
    )

    // 7. 缺数负例 + 跨币种汇率缺失与补录
    await createRate({
      rateTypeId: "PURCHASE",
      scopeType: "PRODUCT",
      productId: fxProductId,
      calcMethod: "FIXED_PER_UNIT",
      unitAmount: "10.00",
      currencyUomId: "USD",
    })
    const fxCompute = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ orderId: fxOrderId }),
    })
    const fxSnapshot = fxCompute.body?.data?.snapshots?.[0]
    if (fxSnapshot?.landedCostId) createdLandedCostIds.push(fxSnapshot.landedCostId)
    const fxGap = (fxSnapshot?.missingComponents ?? []).find((gap) => gap.componentTypeId === "PURCHASE")
    check(
      "缺参数输出 INCOMPLETE 且不计算合计/毛利",
      fxSnapshot?.statusId === "INCOMPLETE" && fxSnapshot?.totalCost == null && fxSnapshot?.grossProfit == null,
      `status=${fxSnapshot?.statusId} totalCost=${fxSnapshot?.totalCost}`
    )
    check("跨币种缺汇率输出 FX_RATE_MISSING 缺口", fxGap?.reason === "FX_RATE_MISSING", `reason=${fxGap?.reason}`)

    const fxCreate = await jfetch(`${OFBIZ_REST}/carpai/costs/fx-rates`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        fromCurrencyUomId: "USD",
        toCurrencyUomId: "CNY",
        conversionRate: "7.00",
        effectiveFrom,
        sourceType: "FIXTURE",
        sourceRef: "fixture:smoke",
      }),
    })
    if (fxCreate.body?.data?.fxRate?.fxRateId) createdFxIds.push(fxCreate.body.data.fxRate.fxRateId)
    check("创建人工汇率", fxCreate.status === 201 && fxCreate.body?.code === 0, `HTTP ${fxCreate.status} code=${fxCreate.body?.code}`)

    const fxRecompute = await jfetch(`${OFBIZ_REST}/carpai/margin/waterfall/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ orderId: fxOrderId, recalculate: true }),
    })
    const purchase = (fxRecompute.body?.data?.snapshots?.[0]?.items ?? []).find((item) => item.componentTypeId === "PURCHASE")
    check(
      "补录汇率后 PURCHASE 按 7.00 换算为 140.00",
      purchase?.statusId === "RESOLVED" && round2(purchase?.amount) === 140 && Number(purchase?.fxRate) === 7,
      `status=${purchase?.statusId} amount=${purchase?.amount} fxRate=${purchase?.fxRate}`
    )
  } catch (error) {
    check("冒烟执行未抛异常", false, error instanceof Error ? error.message : String(error))
  } finally {
    try {
      for (const id of createdLandedCostIds) {
        await db.query("DELETE FROM carpai_landed_cost_item WHERE landed_cost_id = $1", [id])
        await db.query("DELETE FROM carpai_landed_cost WHERE landed_cost_id = $1", [id])
        await db.query("DELETE FROM carpai_seller_data_audit WHERE target_id = $1", [id])
      }
      for (const id of createdRateIds) {
        await db.query("DELETE FROM carpai_seller_data_audit WHERE target_id = $1", [id])
        await db.query("DELETE FROM carpai_cost_rate WHERE rate_id = $1", [id])
      }
      for (const id of createdFxIds) {
        await db.query("DELETE FROM carpai_seller_data_audit WHERE target_id = $1", [id])
        await db.query("DELETE FROM carpai_fx_rate WHERE fx_rate_id = $1", [id])
      }
      await db.query("DELETE FROM product_attribute WHERE product_id IN ($1,$2)", [productId, fxProductId])
      await db.query("DELETE FROM order_attribute WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
      await db.query("DELETE FROM order_adjustment WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
      await db.query("DELETE FROM order_item WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
      await db.query("DELETE FROM order_header WHERE order_id IN ($1,$2)", [orderId, fxOrderId])
      await db.query("DELETE FROM product WHERE product_id IN ($1,$2)", [productId, fxProductId])
      console.log("cleanup: 隔离测试数据已清理")
    } catch (cleanupError) {
      console.error("cleanup failed:", cleanupError instanceof Error ? cleanupError.message : String(cleanupError))
    }
    await db.end()
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
