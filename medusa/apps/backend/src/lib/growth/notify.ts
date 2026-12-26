import { maskEmail, maskPhone } from "./validation"
import type { GrowthRfqRecord } from "./types"

/**
 * 可选 RFQ 线索通知 webhook（env 注入 GROWTH_RFQ_NOTIFY_WEBHOOK）。
 * 失败隔离：任何异常只记录简短日志，不影响线索落库与响应。
 * 通知体不含完整联系方式（脱敏后发送），不内置任何密钥。
 */
export async function notifyRfqWebhook(rfq: GrowthRfqRecord): Promise<boolean> {
  const url = process.env.GROWTH_RFQ_NOTIFY_WEBHOOK?.trim()
  if (!url || !/^https?:\/\//i.test(url)) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    const payload = {
      event: "growth.rfq.created",
      reference: rfq.reference,
      source: rfq.source,
      status: rfq.status,
      created_at: rfq.created_at,
      contact: {
        name: rfq.name,
        phone: rfq.phone ? maskPhone(rfq.phone) : null,
        email: rfq.email ? maskEmail(rfq.email) : null,
        company: rfq.company,
      },
      item_count: Array.isArray(rfq.items) ? rfq.items.length : 0,
    }
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!res.ok) {
      console.warn(`[growth] rfq webhook non-2xx: ${res.status} ref=${rfq.reference}`)
      return false
    }
    return true
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown"
    console.warn(`[growth] rfq webhook failed: ${reason} ref=${rfq.reference}`)
    return false
  } finally {
    clearTimeout(timer)
  }
}
