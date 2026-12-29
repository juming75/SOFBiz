export function formatPrice(
  amount: number | null | undefined,
  currencyCode: string | null | undefined
) {
  if (amount === null || amount === undefined) {
    return "待询价"
  }
  try {
    return new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: (currencyCode ?? "cny").toUpperCase(),
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${(currencyCode ?? "").toUpperCase()}`
  }
}

/**
 * 淘宝式紧凑人民币价格：固定 ¥ 前缀与两位小数（如 ¥4.80）。
 * 无有效金额返回 null，由调用方决定“待询价”等占位表达。
 */
export function formatCny(amount: number | null | undefined): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return null
  }
  return `¥${amount.toFixed(2)}`
}

export function formatDate(input: string | Date | null | undefined) {
  if (!input) {
    return "—"
  }
  const value = typeof input === "string" ? new Date(input) : input
  if (Number.isNaN(value.getTime())) {
    return "—"
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value)
}

export function orderStatusLabel(status: string | null | undefined) {
  const map: Record<string, string> = {
    pending: "待处理",
    completed: "已完成",
    draft: "草稿",
    canceled: "已取消",
    requires_action: "需人工处理",
  }
  return (status && map[status]) || status || "—"
}

export function paymentStatusLabel(status: string | null | undefined) {
  const map: Record<string, string> = {
    not_paid: "未支付",
    awaiting: "待支付",
    authorized: "已授权",
    partially_authorized: "部分授权",
    captured: "已收款",
    partially_captured: "部分收款",
    refunded: "已退款",
    partially_refunded: "部分退款",
    canceled: "已取消",
  }
  return (status && map[status]) || status || "—"
}
