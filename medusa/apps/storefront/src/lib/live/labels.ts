/** LIVE 状态/角色的中文展示映射（与 OFBiz SeedData 枚举保持一致） */

export const SESSION_STATUS_LABEL: Record<string, string> = {
  LS_SCHEDULED: "预告中",
  LS_LIVE: "直播中",
  LS_ENDED: "已结束",
  LS_CANCELLED: "已取消",
}

export const ROOM_STATUS_LABEL: Record<string, string> = {
  LR_SETUP: "筹备中",
  LR_READY: "待开播",
  LR_LIVE: "直播中",
  LR_DISABLED: "已停用",
}

export const HOST_TYPE_LABEL: Record<string, string> = {
  ROBOT: "AI 虚拟主播",
  HUMAN: "真人主播",
  HYBRID: "人机协同",
}

export const MESSAGE_ROLE_LABEL: Record<string, string> = {
  VIEWER: "观众",
  ROBOT: "AI 主播",
  HOST: "主播",
  SYSTEM: "系统",
}

export function sessionStatusLabel(status?: string | null): string {
  return (status && SESSION_STATUS_LABEL[status]) || status || "未知状态"
}

export function roomStatusLabel(status?: string | null): string {
  return (status && ROOM_STATUS_LABEL[status]) || status || "未知状态"
}

export function hostTypeLabel(type?: string | null): string {
  return (type && HOST_TYPE_LABEL[type]) || type || "主播"
}

export function formatTime(value?: string | null): string {
  if (!value) return ""
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function formatDateTime(value?: string | null): string {
  if (!value) return ""
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatPrice(
  value?: number | string | null,
  currency = "CNY",
  emptyText = "询价"
): string {
  if (value === null || value === undefined || value === "") return emptyText
  const n = typeof value === "string" ? Number(value) : value
  if (!Number.isFinite(n)) return String(value)
  const symbol = currency === "CNY" ? "¥" : ""
  return `${symbol}${n.toFixed(2)}`
}
