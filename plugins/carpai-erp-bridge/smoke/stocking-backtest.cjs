/**
 * P1b 海外仓备货决策回测脚本（seller-data-decisions Task 6 / TR-6.2）
 *
 * 覆盖：隔离数据集（海外仓/参数/成本要素/历史订单/规则）创建，同一 asOfDate 重放两次，
 * 断言 adviceKey / signalsHash / adviceType / qtyMin / qtyMax 完全一致且幂等重放不新建快照；
 * 输出缺数据统计与缺口清单；人工确认记录可查且只写确认表+审计（不建采购单/调拨/改库存）；
 * carpai_ro 只读视图可查、public 基表拒绝访问。
 *
 * 运行（Node 20+，需能解析 pg，可设置 NODE_PATH=medusa/node_modules）：
 *   OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=*** \
 *   OFBIZ_DATABASE_URL=postgres://user:pass@host:5432/ofbiz \
 *   SMOKE_ALLOW_WRITES=1 \
 *   node plugins/carpai-erp-bridge/smoke/stocking-backtest.cjs
 *
 * 可选环境变量：SMOKE_OFBIZ_BASE（默认 http://127.0.0.1:8089）
 * 注意：脚本写入带唯一 runId 的隔离测试数据并在结束时清理；未设置 SMOKE_ALLOW_WRITES=1 拒绝执行。
 */
const fs = require("fs")
const path = require("path")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const OFBIZ_BASE = process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
const OFBIZ_REST = `${OFBIZ_BASE}/rest`
const AS_OF_DATE = "2026-12-20"
const EFFECTIVE_FROM = "2026-01-01 00:00:00"
const RULE_CONFIG = {
  minHistoryDays: 30,
  minSampleOrders: 10,
  trialMaxDailySales: 2,
  trialMaxQty: 100,
  trialDays: 14,
  rangePct: 0.2,
  minMarginRate: 0.15,
  highTurnoverDays: 120,
  negativeGrowthThreshold: -0.3,
  weights: { demand: 0.4, margin: 0.3, turnover: 0.2, return: 0.1 },
}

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

function dec(value) {
  if (value === null || value === undefined) return null
  return Number(value)
}

function sameNullable(a, b) {
  return dec(a) === dec(b)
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
  const productId = `ST${runId}`
  const missingProductId = `SM${runId}`
  const facilityId = `SF${runId}`
  const facility2Id = `SG${runId}`
  const warehouseCode = `SW-${runId}`
  const warehouse2Code = `SX-${runId}`
  const ruleVersionId = `BR${runId}`
  const orderIds = []
  const rateIds = []
  const warehouseIds = []
  const adviceIds = []
  const auditTargetIds = []

  let token = null
  const basic = "Basic " + Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASS}`).toString("base64")
  const tokenRes = await jfetch(`${OFBIZ_REST}/auth/carpai/token`, {
    method: "POST",
    headers: { Authorization: basic, "Content-Type": "application/json", "Accept-Language": "zh-CN" },
  })
  token = tokenRes.body?.access_token ?? tokenRes.body?.data?.access_token ?? tokenRes.body?.token ?? null
  check("OFBiz JWT 签发", Boolean(token), `HTTP ${tokenRes.status}`)
  const auth = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
    "Accept-Language": "zh-CN",
  }

  const db = new Client({ connectionString: OFBIZ_DB_URL })
  await db.connect()
  let previousActiveRule = null

  async function createRate(payload) {
    const r = await jfetch(`${OFBIZ_REST}/carpai/costs/rates`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        ...payload,
        currencyUomId: "CNY",
        effectiveFrom: EFFECTIVE_FROM,
        sourceType: "FIXTURE",
        sourceRef: `fixture:backtest:${runId}`,
      }),
    })
    const rateId = r.body?.data?.rate?.rateId
    if (rateId) rateIds.push(rateId)
    return r
  }

  try {
    // 1. 隔离数据集：Facility / Product / 价格 / 属性 / 历史销售订单
    await db.query("INSERT INTO facility (facility_id, facility_type_id, facility_name) VALUES ($1,'CARPAI_WH_OVERSEAS',$2), ($3,'CARPAI_WH_OVERSEAS',$4)", [
      facilityId, `BT Warehouse ${runId}`, facility2Id, `BT Warehouse 2 ${runId}`,
    ])
    await db.query(
      "INSERT INTO product (product_id, product_type_id, internal_name) VALUES ($1,'FINISHED_GOOD',$2), ($3,'FINISHED_GOOD',$4)",
      [productId, `BT ${runId}`, missingProductId, `BT missing ${runId}`]
    )
    await db.query(
      `INSERT INTO product_attribute (product_id, attr_name, attr_value) VALUES
       ($1,'HS_CODE','481910'), ($1,'SELLER_CATEGORY_CODE','CONNECTED_VEHICLE'),
       ($2,'HS_CODE','481910'), ($2,'SELLER_CATEGORY_CODE','CONNECTED_VEHICLE')`,
      [productId, missingProductId]
    )
    await db.query(
      `INSERT INTO product_price (product_id, product_price_type_id, product_price_purpose_id, currency_uom_id,
        product_store_group_id, from_date, price)
       VALUES ($1,'LIST_PRICE','PURCHASE','CNY','_NA_','2026-01-01 00:00:00',100.00),
              ($2,'LIST_PRICE','PURCHASE','CNY','_NA_','2026-01-01 00:00:00',100.00)`,
      [productId, missingProductId]
    )

    const baseTime = Date.parse("2026-12-20T10:00:00+08:00")
    const salesPattern = []
    for (let day = 0; day < 10; day++) salesPattern.push([`RB${runId}R${day}`, 4, day])
    salesPattern.push([`RB${runId}P1`, 7, 15], [`RB${runId}P2`, 7, 20], [`RB${runId}OLD`, 1, 66])
    // 基准日后的订单只用于回测命中统计，不得进入 asOfDate 信号窗口
    const hitWindowDays = 14
    const futurePattern = []
    for (let day = 1; day <= 10; day++) futurePattern.push([`RB${runId}F${day}`, 4, -day])
    for (const [orderId, qty, daysAgo] of [...salesPattern, ...futurePattern]) {
      orderIds.push(orderId)
      const orderDate = new Date(baseTime - daysAgo * 86400000).toISOString().slice(0, 19).replace("T", " ")
      await db.query(
        `INSERT INTO order_header (order_id, order_type_id, order_name, sales_channel_enum_id, order_date, entry_date,
          status_id, currency_uom, product_store_id)
         VALUES ($1,'SALES_ORDER',$2,'WEB_SALES_CHANNEL',$3,$3,'ORDER_CREATED','CNY','9000')`,
        [orderId, `BT ${orderId}`, orderDate]
      )
      await db.query(
        `INSERT INTO order_item (order_id, order_item_seq_id, order_item_type_id, product_id, quantity, unit_price, status_id)
         VALUES ($1,'00001','PRODUCT_ORDER_ITEM',$2,$3,100.00,'ITEM_CREATED')`,
        [orderId, productId, qty]
      )
    }

    // 2. 海外仓与备货参数（主仓完整参数；缺数仓不配置参数用于输出缺口统计）
    const wh1 = await jfetch(`${OFBIZ_REST}/carpai/warehouses/overseas`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        warehouseCode, warehouseName: `BT Warehouse ${runId}`, warehouseType: "THIRD_PARTY",
        platformCode: "ALI", marketCode: "US", countryCode: "US", facilityId,
        sourceType: "MANUAL",
      }),
    })
    const warehouseId = wh1.body?.data?.warehouse?.warehouseId
    if (warehouseId) {
      warehouseIds.push(warehouseId)
      auditTargetIds.push(warehouseId)
    }
    check("登记海外仓", wh1.status === 201 && wh1.body?.code === 0 && Boolean(warehouseId), `HTTP ${wh1.status} id=${warehouseId}`)

    const wh2 = await jfetch(`${OFBIZ_REST}/carpai/warehouses/overseas`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        warehouseCode: warehouse2Code, warehouseName: `BT Missing ${runId}`, warehouseType: "THIRD_PARTY",
        platformCode: "ALI", marketCode: "US", countryCode: "US", facilityId: facility2Id,
        sourceType: "MANUAL",
      }),
    })
    const warehouse2Id = wh2.body?.data?.warehouse?.warehouseId
    if (warehouse2Id) {
      warehouseIds.push(warehouse2Id)
      auditTargetIds.push(warehouse2Id)
    }
    check("登记缺数海外仓", wh2.status === 201 && Boolean(warehouse2Id), `HTTP ${wh2.status} id=${warehouse2Id}`)

    const paramSpecs = [
      ["LEAD_TIME_DAYS", 10], ["TRANSIT_DAYS", 5], ["MOQ", 10],
      ["SAFETY_STOCK_DAYS", 15], ["REVIEW_CYCLE_DAYS", 7], ["CAPITAL_COST_RATE", 0.08],
    ]
    let paramsOk = true
    for (const [paramType, paramValue] of paramSpecs) {
      const r = await jfetch(`${OFBIZ_REST}/carpai/stocking/params`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          paramType, scopeType: "WAREHOUSE", warehouseId, paramValue,
          effectiveFrom: EFFECTIVE_FROM, sourceType: "FIXTURE", sourceRef: `fixture:backtest:${runId}`,
        }),
      })
      if (r.status !== 201 || r.body?.code !== 0) {
        paramsOk = false
        console.log("create param failed:", paramType, r.status, JSON.stringify(r.body).slice(0, 200))
      }
    }
    check("创建 6 项备货参数", paramsOk, `count=${paramSpecs.length}`)

    // 3. 成本要素费率（仅 PRODUCT 范围，避免影响其他商品）
    const rateSpecs = [
      { rateTypeId: "PURCHASE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "30.00" },
      { rateTypeId: "FIRST_LEG", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "5.00" },
      { rateTypeId: "DUTY", scopeType: "PRODUCT_MKT", productId, marketCode: "US", hsCode: "481910", calcMethod: "PERCENT", percentRate: "0.10", percentBase: "DECLARED_VALUE" },
      { rateTypeId: "PAYMENT_FEE", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.03", percentBase: "NET_REVENUE" },
      { rateTypeId: "COMMISSION", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.05", percentBase: "NET_REVENUE" },
      { rateTypeId: "LAST_MILE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "4.00" },
      { rateTypeId: "RETURN_LOSS", scopeType: "PRODUCT", productId, calcMethod: "PERCENT", percentRate: "0.02", percentBase: "NET_REVENUE" },
      { rateTypeId: "WAREHOUSE", scopeType: "PRODUCT", productId, calcMethod: "FIXED_PER_UNIT", unitAmount: "1.50" },
    ]
    let ratesOk = true
    for (const spec of rateSpecs) {
      const r = await createRate(spec)
      if (r.status !== 201 || r.body?.code !== 0) {
        ratesOk = false
        console.log("create rate failed:", spec.rateTypeId, r.status, JSON.stringify(r.body).slice(0, 200))
      }
    }
    check("创建 8 项成本要素费率", ratesOk, `count=${rateIds.length}`)

    // 4. 规则版本：创建 DRAFT → 激活（记录原 ACTIVE 以便恢复）
    const beforeRules = await jfetch(`${OFBIZ_REST}/carpai/stocking/rules?limit=100`, { headers: auth })
    previousActiveRule = beforeRules.body?.data?.activeRuleVersionId ?? null
    const ruleCreate = await jfetch(`${OFBIZ_REST}/carpai/stocking/rules`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        ruleVersionId, name: `Backtest Rule ${runId}`, effectiveFrom: EFFECTIVE_FROM,
        configJson: JSON.stringify(RULE_CONFIG), note: `backtest ${runId}`,
      }),
    })
    if (ruleCreate.body?.data?.rule?.ruleVersionId) auditTargetIds.push(ruleVersionId)
    check("创建规则版本 DRAFT", ruleCreate.status === 201 && ruleCreate.body?.data?.rule?.statusId === "DRAFT", `HTTP ${ruleCreate.status}`)
    const ruleActivate = await jfetch(`${OFBIZ_REST}/carpai/stocking/rules/${encodeURIComponent(ruleVersionId)}/activate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    check("激活规则版本", ruleActivate.status === 200 && ruleActivate.body?.data?.statusId === "ACTIVE", `HTTP ${ruleActivate.status}`)

    // 5. 回测重放：同一 asOfDate 计算两次
    const computeBody = { warehouseId, productId, asOfDate: AS_OF_DATE, ruleVersionId }
    const first = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(computeBody),
    })
    const firstAdvice = first.body?.data?.advice?.[0]
    if (firstAdvice?.adviceId) {
      adviceIds.push(firstAdvice.adviceId)
      auditTargetIds.push(firstAdvice.adviceId)
    }
    check(
      "首次回测输出 STOCK 建议与数量区间 30~40",
      first.status === 200 && first.body?.code === 0 && firstAdvice?.adviceType === "STOCK" &&
        dec(firstAdvice?.qtyMin) === 30 && dec(firstAdvice?.qtyMax) === 40 && dec(firstAdvice?.reorderPoint) === 26,
      `type=${firstAdvice?.adviceType} qty=${firstAdvice?.qtyMin}~${firstAdvice?.qtyMax} reorder=${firstAdvice?.reorderPoint}`
    )
    const firstSignalsHash = firstAdvice?.signalsSnapshot?.signalsHash ?? null
    check("建议包含 signalsHash 与关键假设", Boolean(firstSignalsHash) && Array.isArray(firstAdvice?.assumptions) && firstAdvice.assumptions.length > 0, `signalsHash=${firstSignalsHash}`)

    const second = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(computeBody),
    })
    const secondAdvice = second.body?.data?.advice?.[0]
    const replaySame =
      second.status === 200 && second.body?.code === 0 &&
      second.body?.data?.replayedCount === 1 &&
      secondAdvice?.adviceId === firstAdvice?.adviceId &&
      secondAdvice?.adviceKey === firstAdvice?.adviceKey &&
      secondAdvice?.signalsSnapshot?.signalsHash === firstSignalsHash &&
      secondAdvice?.adviceType === firstAdvice?.adviceType &&
      sameNullable(secondAdvice?.qtyMin, firstAdvice?.qtyMin) &&
      sameNullable(secondAdvice?.qtyMax, firstAdvice?.qtyMax)
    check(
      "回测可重放：两次 adviceKey/signalsHash/adviceType/qtyMin/qtyMax 完全一致",
      replaySame,
      `adviceKey=${firstAdvice?.adviceKey}/${secondAdvice?.adviceKey} signalsHash=${firstSignalsHash}/${secondAdvice?.signalsSnapshot?.signalsHash} replayed=${second.body?.data?.replayedCount}`
    )

    // 6. 缺数据统计：缺数仓无参数、缺数商品无费率/销量
    const missing = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/compute`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ warehouseId: warehouse2Id, productId: missingProductId, asOfDate: AS_OF_DATE, ruleVersionId }),
    })
    const missingAdvice = missing.body?.data?.advice?.[0]
    if (missingAdvice?.adviceId) {
      adviceIds.push(missingAdvice.adviceId)
      auditTargetIds.push(missingAdvice.adviceId)
    }
    const missingGaps = Array.isArray(missingAdvice?.gaps) ? missingAdvice.gaps : []
    const gapByReason = {}
    for (const gap of missingGaps) {
      const reason = gap.reason || "UNKNOWN"
      gapByReason[reason] = (gapByReason[reason] || 0) + 1
    }
    check(
      "缺数据输出 INSUFFICIENT_DATA 与缺口清单",
      missing.status === 200 && missing.body?.code === 0 && missingAdvice?.adviceType === "INSUFFICIENT_DATA" &&
        missingAdvice?.qtyMin == null && missingAdvice?.qtyMax == null && missingGaps.length > 0,
      `type=${missingAdvice?.adviceType} gaps=${missingGaps.length}`
    )
    console.log(`缺数据统计: ${JSON.stringify({ counts: missing.body?.data?.counts ?? {}, gapCount: missingGaps.length, gapByReason })}`)

    // 回测命中统计：asOfDate 之后 14 天实际销量 vs 建议区间
    const hitEnd = new Date(baseTime + hitWindowDays * 86400000).toISOString().slice(0, 19).replace("T", " ")
    const actualRows = await db.query(
      `SELECT COALESCE(SUM(oi.quantity), 0)::float AS units
         FROM order_item oi JOIN order_header oh ON oh.order_id = oi.order_id
        WHERE oi.product_id = $1 AND oh.order_type_id = 'SALES_ORDER'
          AND oh.order_date > $2 AND oh.order_date <= $3`,
      [productId, `${AS_OF_DATE} 23:59:59`, hitEnd]
    )
    const actualUnitsSold = Number(actualRows.rows[0].units)
    const hitStats = {
      asOfDate: AS_OF_DATE,
      hitWindowDays,
      actualUnitsSold,
      qtyMin: dec(firstAdvice?.qtyMin),
      qtyMax: dec(firstAdvice?.qtyMax),
      withinRange: actualUnitsSold >= dec(firstAdvice?.qtyMin) && actualUnitsSold <= dec(firstAdvice?.qtyMax),
    }
    console.log(`回测命中统计: ${JSON.stringify(hitStats)}`)
    check("回测命中统计：后续 14 天实际销量落在建议区间", hitStats.withinRange, `actual=${actualUnitsSold} range=${hitStats.qtyMin}~${hitStats.qtyMax}`)

    // 7. 人工确认与只读边界：只写确认表+审计，不建采购单/不写库存
    const countBoundary = async () => ({
      purchaseOrders: Number((await db.query("SELECT count(*)::int AS n FROM order_header WHERE order_type_id='PURCHASE_ORDER'")).rows[0].n),
      inventoryItems: Number((await db.query("SELECT count(*)::int AS n FROM inventory_item WHERE product_id = $1", [productId])).rows[0].n),
      inventoryTransfers: Number((await db.query("SELECT count(*)::int AS n FROM inventory_transfer")).rows[0].n),
      carpaiTransfers: Number((await db.query("SELECT count(*)::int AS n FROM carpai_inventory_transfer")).rows[0].n),
      salesDeductions: Number((await db.query("SELECT count(*)::int AS n FROM carpai_sales_deduction")).rows[0].n),
    })
    const beforeCounts = await countBoundary()
    const confirm = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/${encodeURIComponent(firstAdvice.adviceId)}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "ADOPTED", note: `backtest ${runId}` }),
    })
    const confirmation = confirm.body?.data?.confirmation
    check(
      "人工确认 ADOPTED 采纳建议区间",
      confirm.status === 201 && confirm.body?.code === 0 && confirmation?.decision === "ADOPTED" &&
        dec(confirmation?.confirmedQtyMin) === 30 && dec(confirmation?.confirmedQtyMax) === 40,
      `HTTP ${confirm.status} id=${confirmation?.confirmationId}`
    )
    const confirmReplay = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/${encodeURIComponent(firstAdvice.adviceId)}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "ADOPTED", note: `backtest ${runId}` }),
    })
    check("确认幂等重放", confirmReplay.status === 200 && confirmReplay.body?.data?.replayed === true, `HTTP ${confirmReplay.status}`)
    const confirmConflict = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/${encodeURIComponent(firstAdvice.adviceId)}/confirm`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ decision: "REJECTED" }),
    })
    check("同建议冲突决策返回 409/40911", confirmConflict.status === 409 && confirmConflict.body?.code === 40911, `HTTP ${confirmConflict.status} code=${confirmConflict.body?.code}`)
    const confirmations = await jfetch(`${OFBIZ_REST}/carpai/stocking/advice/${encodeURIComponent(firstAdvice.adviceId)}/confirmations`, { headers: auth })
    check(
      "确认记录可查",
      confirmations.status === 200 && confirmations.body?.data?.count === 1 &&
        confirmations.body?.data?.confirmations?.[0]?.confirmationId === confirmation?.confirmationId,
      `count=${confirmations.body?.data?.count}`
    )

    const afterCounts = await countBoundary()
    const auditRows = await db.query(
      "SELECT count(*)::int AS n FROM carpai_seller_data_audit WHERE domain='STOCKING' AND event_type='ADVICE_CONFIRMED' AND target_id=$1",
      [firstAdvice.adviceId]
    )
    const boundaryUnchanged = Object.keys(beforeCounts).every((key) => beforeCounts[key] === afterCounts[key])
    check(
      "只读边界：确认不创建采购单/不写库存/不产生调拨或扣减，仅写确认表与审计",
      boundaryUnchanged && Number(auditRows.rows[0].n) >= 1,
      `${JSON.stringify(beforeCounts)} -> ${JSON.stringify(afterCounts)} audit=${auditRows.rows[0].n}`
    )

    // 8. carpai_ro 只读视图与基表拒绝访问
    await db.query("BEGIN")
    await db.query("SET LOCAL ROLE carpai_ro")
    const latestView = await db.query(
      "SELECT advice_id, advice_type, qty_min, qty_max FROM analytics.v_seller_stocking_advice_latest WHERE product_id=$1",
      [productId]
    )
    const confirmView = await db.query(
      "SELECT confirmation_id, decision FROM analytics.v_seller_stocking_confirmation WHERE advice_id=$1",
      [firstAdvice.adviceId]
    )
    await db.query("ROLLBACK")
    check(
      "carpai_ro 只读视图 v_seller_stocking_advice_latest / v_seller_stocking_confirmation 可查",
      latestView.rows.length === 1 && latestView.rows[0].advice_type === "STOCK" &&
        confirmView.rows.length === 1 && confirmView.rows[0].decision === "ADOPTED",
      `latest=${latestView.rows.length} confirmations=${confirmView.rows.length}`
    )
    for (const table of ["carpai_stocking_advice", "carpai_stocking_confirmation", "carpai_overseas_warehouse"]) {
      let deniedCode = null
      try {
        await db.query("BEGIN")
        await db.query("SET LOCAL ROLE carpai_ro")
        await db.query(`SELECT 1 FROM public.${table} LIMIT 1`)
        await db.query("ROLLBACK")
      } catch (error) {
        deniedCode = error.code || "ERROR"
        await db.query("ROLLBACK")
      }
      check(`carpai_ro 拒绝访问基表 ${table}`, deniedCode === "42501", `code=${deniedCode}`)
    }
  } catch (error) {
    check("回测执行未抛异常", false, error instanceof Error ? error.message : String(error))
  } finally {
    try {
      // 恢复原有 ACTIVE 规则（若存在），避免改变环境状态
      if (previousActiveRule && previousActiveRule !== ruleVersionId) {
        await jfetch(`${OFBIZ_REST}/carpai/stocking/rules/${encodeURIComponent(previousActiveRule)}/activate`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({}),
        })
      }
      if (adviceIds.length > 0) {
        await db.query("DELETE FROM carpai_stocking_confirmation WHERE advice_id = ANY($1::varchar[])", [adviceIds])
        await db.query("DELETE FROM carpai_stocking_advice WHERE advice_id = ANY($1::varchar[])", [adviceIds])
      }
      if (warehouseIds.length > 0) {
        await db.query("DELETE FROM carpai_stocking_inbound WHERE warehouse_id = ANY($1::varchar[])", [warehouseIds])
        await db.query("DELETE FROM carpai_stocking_param WHERE warehouse_id = ANY($1::varchar[])", [warehouseIds])
      }
      await db.query("DELETE FROM carpai_stocking_rule WHERE rule_version_id = $1", [ruleVersionId])
      if (warehouseIds.length > 0) {
        await db.query("DELETE FROM carpai_overseas_warehouse WHERE warehouse_id = ANY($1::varchar[])", [warehouseIds])
      }
      if (auditTargetIds.length > 0) {
        await db.query("DELETE FROM carpai_seller_data_audit WHERE target_id = ANY($1::varchar[])", [auditTargetIds])
      }
      for (const rateId of rateIds) {
        await db.query("DELETE FROM carpai_seller_data_audit WHERE target_id = $1", [rateId])
        await db.query("DELETE FROM carpai_cost_rate WHERE rate_id = $1", [rateId])
      }
      await db.query("DELETE FROM facility WHERE facility_id IN ($1,$2)", [facilityId, facility2Id])
      if (orderIds.length > 0) {
        await db.query("DELETE FROM order_item WHERE order_id = ANY($1::varchar[])", [orderIds])
        await db.query("DELETE FROM order_header WHERE order_id = ANY($1::varchar[])", [orderIds])
      }
      await db.query("DELETE FROM product_price WHERE product_id IN ($1,$2)", [productId, missingProductId])
      await db.query("DELETE FROM product_attribute WHERE product_id IN ($1,$2)", [productId, missingProductId])
      await db.query("DELETE FROM product WHERE product_id IN ($1,$2)", [productId, missingProductId])
      console.log("cleanup: 隔离回测数据已清理")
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
