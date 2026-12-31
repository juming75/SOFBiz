/**
 * BOM 可视化（追赶1）：Admin 侧类型与请求封装。
 * 数据来自 /admin/mes/bom/* 代理路由；OFBiz /carpai/mes/v1/bom/* 为权威数据源。
 * 前端用 nodes+edges 扁平结构自渲染 SVG 树图（无第三方图形库依赖）。
 */

export interface BomNode {
  productId: string
  productName?: string | null
  internalName?: string | null
  productTypeId?: string | null
  depth: number
  isProduction?: boolean
  cycle?: boolean
}

export interface BomEdge {
  fromProductId: string
  toProductId: string
  quantity?: number | null
  scrapFactor?: number | null
  sequenceNum?: number | null
  routingWorkEffortId?: string | null
}

export interface BomExplodeResult {
  productId: string
  productName?: string | null
  productAssocTypeId?: string
  maxDepth?: number
  truncated?: boolean
  nodes: BomNode[]
  edges: BomEdge[]
}

export interface BomWhereUsedResult {
  productId: string
  productName?: string | null
  productAssocTypeId?: string
  maxDepth?: number
  nodes: BomNode[]
  edges: BomEdge[]
}

export interface BomRoutingStep {
  sequenceNum?: number | null
  workEffortId: string
  workEffortName?: string | null
  statusId?: string | null
  workEffortTypeId?: string | null
}

export interface BomRoutingResult {
  routingWorkEffortId?: string | null
  routingName?: string | null
  workEffortTypeId?: string | null
  steps: BomRoutingStep[]
  reason?: string | null
}

export const BOM_MAX_DEPTH_OPTIONS = [3, 5, 10] as const

export async function getBomExplode(query: {
  productId: string
  maxDepth?: number
}): Promise<BomExplodeResult> {
  const search = new URLSearchParams()
  search.set("productId", query.productId)
  if (query.maxDepth !== undefined) {
    search.set("maxDepth", String(query.maxDepth))
  }
  const res = await fetch(`/admin/mes/bom/explode?${search.toString()}`, {
    credentials: "include",
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new Error(message)
  }
  return (body ?? {}) as BomExplodeResult
}

export async function getBomWhereUsed(query: {
  productId: string
  maxDepth?: number
}): Promise<BomWhereUsedResult> {
  const search = new URLSearchParams()
  search.set("productId", query.productId)
  if (query.maxDepth !== undefined) {
    search.set("maxDepth", String(query.maxDepth))
  }
  const res = await fetch(`/admin/mes/bom/where-used?${search.toString()}`, {
    credentials: "include",
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new Error(message)
  }
  return (body ?? {}) as BomWhereUsedResult
}

export async function getBomRouting(query: {
  routingWorkEffortId?: string
  productId?: string
}): Promise<BomRoutingResult> {
  const search = new URLSearchParams()
  if (query.routingWorkEffortId) {
    search.set("routingWorkEffortId", query.routingWorkEffortId)
  }
  if (query.productId) {
    search.set("productId", query.productId)
  }
  const res = await fetch(`/admin/mes/bom/routing?${search.toString()}`, {
    credentials: "include",
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new Error(message)
  }
  return (body ?? {}) as BomRoutingResult
}