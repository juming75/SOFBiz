/**
 * 原型阶段的"直播袋"本地存储。
 * 真实实现（计划 T17）会改为复用 Medusa/OF Biz 购物车并透传直播归因，
 * 此模块仅用于 MOCK 原型跑通"加购→结算→归因"演示闭环。
 */

export interface LiveBagItem {
  liveProductId: string
  productId: string
  name: string
  price: number
  image?: string | null
  qty: number
}

const BAG_KEY = "sofbiz_live_bag"

export function loadBag(): LiveBagItem[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(BAG_KEY)
    return raw ? (JSON.parse(raw) as LiveBagItem[]) : []
  } catch {
    return []
  }
}

export function saveBag(items: LiveBagItem[]): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(BAG_KEY, JSON.stringify(items))
  window.dispatchEvent(new CustomEvent("live-bag-changed"))
}

export function bagCount(items: LiveBagItem[]): number {
  return items.reduce((sum, i) => sum + i.qty, 0)
}

export function bagTotal(items: LiveBagItem[]): number {
  return items.reduce((sum, i) => sum + i.qty * i.price, 0)
}
