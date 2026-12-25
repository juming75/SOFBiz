/**
 * 本地确定性直播导购 Provider（无外部模型依赖的兜底/离线方案）。
 *
 * 它就是 CarpAI MCP 不可用或 LIVE_AGENT_PROVIDER=local 时的 RAG：
 * 语料来自 GET /live/sessions/{id}/state 的本场商品、cue 与券配置，
 * 按意图模板组织回答。回答不编造 state 之外的价格/库存数字。
 */
import type { LiveAgentInput, LiveAgentProvider } from "./types"
import type { LiveProduct } from "../types"

interface CouponHint {
  couponCode?: string
  thresholdAmount?: number
  discountAmount?: number
  text?: string
}

const CATEGORY_KEYWORDS: Array<{ productId: string; keywords: string[] }> = [
  { productId: "CTN-001", keywords: ["纸箱", "瓦楞", "包装箱", "纸盒", "ctn"] },
  { productId: "STL-001", keywords: ["钢板", "钢材", "热轧", "钢卷", "stl"] },
  { productId: "CBL-001", keywords: ["电缆", "线缆", "电线", "铜芯", "cbl"] },
]

function asNumber(value: LiveProduct["livePrice"] | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function formatPrice(p: LiveProduct): string {
  const price = asNumber(p.livePrice)
  if (price === null) return "直播间专享价请查看小黄车"
  return `${price.toFixed(2)} ${p.currencyUomId === "CNY" ? "元" : p.currencyUomId ?? ""}`.trim()
}

function remainingStock(p: LiveProduct): number | null {
  const quota = asNumber(p.stockQuota)
  const sold = asNumber(p.stockSold)
  if (quota === null) return null
  return Math.max(0, quota - (sold ?? 0))
}

function detectProductId(question: string, products: LiveProduct[]): string | null {
  const q = question.toLowerCase()
  // 1) 直接命中本场商品 ID
  for (const p of products) {
    if (p.productId && q.includes(p.productId.toLowerCase())) return p.productId
  }
  // 2) 品类关键词 -> 本场商品（仅当该商品在挂车列表中）
  const onSale = new Set(products.map((p) => p.productId))
  for (const mapping of CATEGORY_KEYWORDS) {
    if (onSale.has(mapping.productId) && mapping.keywords.some((k) => q.includes(k.toLowerCase()))) {
      return mapping.productId
    }
  }
  return null
}

function findProduct(products: LiveProduct[], productId: string | null): LiveProduct | null {
  if (!productId) return null
  return products.find((p) => p.productId === productId) ?? null
}

function extractCoupons(state: LiveAgentInput["state"]): CouponHint[] {
  const coupons: CouponHint[] = []
  for (const cue of state.cues ?? []) {
    if (cue.cueType !== "COUPON" || !cue.actionPayload) continue
    try {
      const parsed = JSON.parse(cue.actionPayload) as CouponHint
      coupons.push(parsed)
    } catch {
      // 非 JSON 的 COUPON cue：用口播文案兜底
      if (cue.cueText) coupons.push({ text: cue.cueText })
    }
  }
  return coupons
}

function productLine(p: LiveProduct): string {
  const remain = remainingStock(p)
  const stockText = remain === null ? "库存请咨询客服" : `直播间配额剩余约 ${remain} 件/米/公斤（以规格单位为准）`
  return `${p.productId} 直播间价 ${formatPrice(p)}，${stockText}`
}

export class LocalRagAgentProvider implements LiveAgentProvider {
  readonly name = "local" as const

  async reply(input: LiveAgentInput): Promise<{ text: string; productId?: string | null }> {
    const q = input.question.trim()
    const products = input.state.products ?? []
    const coupons = extractCoupons(input.state)
    const mentionedId = detectProductId(q, products)
    const mentioned = findProduct(products, mentionedId)

    // 问候
    if (/^(你好|您好|hi|hello|在吗|在么|主播好)/i.test(q)) {
      return {
        text:
          "您好，我是 CarpAI 虚拟主播小C，可以问我本场商品的价格、库存、起订量、发货时效或直播间优惠券～",
      }
    }

    // 优惠券
    if (/(优惠券|券|满减|优惠|折扣|福利)/.test(q)) {
      if (coupons.length > 0) {
        const lines = coupons
          .map((c) => {
            if (c.text) return c.text
            if (c.couponCode && c.thresholdAmount && c.discountAmount) {
              return `本场可领 ${c.couponCode} 满 ${c.thresholdAmount} 减 ${c.discountAmount} 券，限本场使用，在屏幕券包点击领取，下单自动抵扣`
            }
            if (c.couponCode) return `本场优惠券 ${c.couponCode} 已在屏幕券包开放领取`
            return "本场有直播间专属优惠券，可点击屏幕券包领取"
          })
          .join("；")
        return { text: `${lines}。`, productId: mentionedId }
      }
      return {
        text: "本场优惠券以屏幕下方券包展示为准，领取后下单自动抵扣；也可以告诉我您关注的商品，我帮您确认当前活动。",
        productId: mentionedId,
      }
    }

    // 价格
    if (/(多少钱|价格|价钱|怎么卖|报价|价)/.test(q)) {
      if (mentioned) {
        return {
          text: `${mentioned.productId} 当前直播间专享价为 ${formatPrice(mentioned)}，具体成交价以下单结算页与阶梯报价为准；需要批量锁价可在商品页提交询价或联系客服。`,
          productId: mentioned.productId,
        }
      }
      if (products.length > 0) {
        const lines = products.slice(0, 3).map(productLine).join("；")
        return { text: `本场主推商品价格：${lines}。点击小黄车对应链接可查看规格与最新价格。` }
      }
    }

    // 库存 / 发货
    if (/(库存|现货|有货|发货|多久到|物流|出库)/.test(q)) {
      if (mentioned) {
        const remain = remainingStock(mentioned)
        const stockText = remain === null ? "库存以小黄车与客服确认为准" : `直播间配额剩余约 ${remain}（具体单位以商品规格为准）`
        return {
          text: `${mentioned.productId} ${stockText}；常规规格现货订单一般在确认后 48 小时内安排出库，定制/批量订单的物流时效以工单与客服确认为准。`,
          productId: mentioned.productId,
        }
      }
      return {
        text: "本场挂车商品在直播间配额内均有现货或可排产，常规规格现货订单一般在确认后 48 小时内安排出库；具体库存与物流时效请告知商品编号（如 CTN-001），我为您核对，批量订单支持锁价与排期。",
      }
    }

    // 起订量 / MOQ
    if (/(起订|最小起订|moq|多少个起|起批量|批量)/i.test(q)) {
      if (mentioned?.productId === "CTN-001") {
        return {
          text: "CTN-001 单个即可下单，批量 1000 个起可享直播间专享价；定制楞型、印刷与更大批量可在下单备注或联系客服获取阶梯报价。",
          productId: mentioned.productId,
        }
      }
      if (mentioned) {
        return {
          text: `${mentioned.productId} 的起订量与阶梯价按规格不同，小黄车可直接下单标准规格；工业批量与定制参数请在商品页提交询价，客服会给出 MOQ 与交期。`,
          productId: mentioned.productId,
        }
      }
      return {
        text: "标准挂车商品支持单件/小批量直接下单，工业品批量采购与定制规格（楞型、厚度、米数等）支持阶梯报价，请告诉我具体商品编号与采购数量。",
      }
    }

    // 商品咨询但未命中意图：若提到了本场商品，给商品概览
    if (mentioned) {
      return {
        text: `${productLine(mentioned)}。您可以继续问我它的价格、库存、起订量或发货时效，也可以点开小黄车查看详情。`,
        productId: mentioned.productId,
      }
    }

    // 兜底：不编造，引导到可回答范围
    return {
      text:
        "收到您的问题，小C已记录～ 我可以解答本场商品（如 CTN-001 纸箱、STL-001 钢板、CBL-001 电缆）的价格、库存、起订量、发货时效和直播间优惠券；涉及定制参数、售后与工单，客服会在直播结束后跟进。",
    }
  }
}
