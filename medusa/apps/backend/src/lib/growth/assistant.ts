import { maskSensitiveText } from "./validation"

export const ASSISTANT_AI_LABEL = "本回答由 AI 生成，仅供参考"

export interface AssistantProduct {
  id: string
  title: string
  handle?: string | null
  description?: string | null
  price?: string | null
}

export interface AssistantInput {
  message: string
  conversationId: string
  context: Record<string, unknown> | null
  products: AssistantProduct[]
}

export interface AssistantAction {
  type: "rfq" | "product" | "live" | "content"
  href: string
  label: string
}

export interface AssistantAnswer {
  content: string
  provider: "local" | "mcp"
  model: string
  degraded: boolean
  suggestedActions: AssistantAction[]
}

export interface GrowthAssistantProvider {
  name: "local" | "mcp"
  answer(input: AssistantInput): Promise<AssistantAnswer>
}

function buildRfqHref(input: AssistantInput): string {
  const params = new URLSearchParams()
  params.set("source", "assistant")
  params.set("ref", input.conversationId)
  const productId = input.context?.product_id
  if (typeof productId === "string" && productId) params.set("product", productId)
  const summary = maskSensitiveText(input.message.slice(0, 120))
  if (summary) params.set("summary", summary)
  return `/quote?${params.toString()}`
}

function matchProducts(message: string, products: AssistantProduct[]): AssistantProduct[] {
  const normalized = message.toLowerCase()
  const tokens = normalized
    .split(/[\s,，。.?？!！、；;:：()（）]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
  const matched: AssistantProduct[] = []
  for (const product of products) {
    const haystack = `${product.title} ${product.handle ?? ""} ${product.description ?? ""}`.toLowerCase()
    const hit =
      tokens.some((token) => haystack.includes(token)) ||
      (product.title.length >= 2 && normalized.includes(product.title.toLowerCase()))
    if (hit) matched.push(product)
  }
  return matched.slice(0, 3)
}

/**
 * 本地规则/商品检索 provider（无真实 MCP 时的默认实现）。
 * 只引用可验证的商品字段；价格/库存/交期提示以询价或下单确认为准，不编造认证/参数。
 */
export function createLocalAssistantProvider(options?: { degraded?: boolean }): GrowthAssistantProvider {
  return {
    name: "local",
    async answer(input: AssistantInput): Promise<AssistantAnswer> {
      const message = input.message
      const lower = message.toLowerCase()
      const matched = matchProducts(message, input.products)
      const wantsRfq = /询价|报价|采购|下单|合同|批量|交期|定制/.test(message)
      const wantsPrice = /价格|多少钱|单价|报价|优惠|成本/.test(message)
      const wantsStock = /库存|现货|有货|缺货|发货|交期|货期/.test(message)
      const wantsOrder = /订单|物流|快递|发货状态/.test(message)

      const lines: string[] = []
      if (wantsOrder) {
        lines.push("订单与物流状态以「我的订单」页面和订单详情中的 OFBiz 履约状态为准；如需查询具体订单，请登录后进入订单详情查看。")
      }

      if (matched.length) {
        lines.push(`为您找到以下相关商品（来自站内商品目录）：`)
        for (const product of matched) {
          const handle = product.handle ? `（/products/${product.handle}）` : ""
          const price = product.price ? `，起订价 ${product.price}` : ""
          lines.push(`- ${product.title}${handle}${price}`)
        }
      }

      if (wantsPrice || wantsStock) {
        lines.push("具体价格、库存与交期以商品详情页展示为准，最终以询价/下单确认为准，本助手不替代正式报价。")
      }

      if (!lines.length) {
        lines.push("我可以帮您查找站内商品、说明下单流程，或协助您提交询价需求。请告诉我您需要的品类、规格或数量。")
      }

      if (wantsRfq || matched.length || wantsPrice || wantsStock) {
        lines.push("如需要正式报价或批量采购，可点击下方「转询价」提交需求，我们会安排销售跟进。")
      }

      const content = maskSensitiveText(`${lines.join("\n")}\n\n（${ASSISTANT_AI_LABEL}）`).slice(0, 2000)
      const actions: AssistantAction[] = [
        { type: "rfq", href: buildRfqHref(input), label: "转询价" },
      ]
      for (const product of matched) {
        if (product.handle) {
          actions.push({
            type: "product",
            href: `/products/${product.handle}`,
            label: `查看 ${product.title}`,
          })
        }
      }

      return {
        content,
        provider: "local",
        model: "local-rules-v1",
        degraded: Boolean(options?.degraded),
        suggestedActions: actions.slice(0, 5),
      }
    },
  }
}

/**
 * Provider 工厂：本期未接真实 MCP。
 * 若配置了 GROWTH_ASSISTANT_MCP_URL，仍回退 local 并标记 degraded=true（不伪造 provider=mcp）；
 * 未配置时返回 local、degraded=false。真实 MCP 接入后按同一接口替换。
 */
export function createGrowthAssistantProvider(env: Record<string, string | undefined> = process.env): GrowthAssistantProvider {
  const mcpRequested = Boolean(env.GROWTH_ASSISTANT_MCP_URL && env.GROWTH_ASSISTANT_MCP_URL.trim())
  return createLocalAssistantProvider({ degraded: mcpRequested })
}
