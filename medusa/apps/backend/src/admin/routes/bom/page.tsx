/**
 * BOM 可视化页面（追赶1）：多层展开树图 + Where-used 反查 + 工艺路线步骤。
 * 数据来自 /admin/mes/bom/* 代理路由（OFBiz /carpai/mes/v1/bom/* 权威）。
 * 树图用 SVG 自绘（分层布局：depth 为列，同层纵向均布），不引第三方图形库。
 * 菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏。
 */
import { useMemo, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Input, Select, Text } from "@medusajs/ui"
import {
  BOM_MAX_DEPTH_OPTIONS,
  BomEdge,
  BomNode,
  getBomExplode,
  getBomRouting,
  getBomWhereUsed,
} from "../../components/bom/shared"

type Mode = "explode" | "whereUsed"

const NODE_W = 200
const NODE_H = 52
const GAP_Y = 16
const GAP_X = 90

interface LayoutNode extends BomNode {
  x: number
  y: number
}

/** 分层布局：按 depth 分列，同列纵向均布；边用折线连接。 */
function layoutTree(
  nodes: BomNode[],
  edges: BomEdge[],
  rootId: string
): { laid: LayoutNode[]; width: number; height: number } {
  const byDepth = new Map<number, BomNode[]>()
  for (const node of nodes) {
    const list = byDepth.get(node.depth) ?? []
    list.push(node)
    byDepth.set(node.depth, list)
  }
  const depths = [...byDepth.keys()].sort((a, b) => a - b)
  const maxCount = Math.max(1, ...depths.map((d) => byDepth.get(d)!.length))
  const laid: LayoutNode[] = []
  const posMap = new Map<string, LayoutNode>()
  for (const depth of depths) {
    const column = byDepth.get(depth)!
    const columnHeight = column.length * NODE_H + (column.length - 1) * GAP_Y
    const startY = (maxCount * (NODE_H + GAP_Y) - GAP_Y - columnHeight) / 2
    column.forEach((node, index) => {
      const laidNode: LayoutNode = {
        ...node,
        x: depth * (NODE_W + GAP_X),
        y: startY + index * (NODE_H + GAP_Y),
      }
      laid.push(laidNode)
      posMap.set(node.productId, laidNode)
    })
  }
  const maxDepth = Math.max(0, ...depths)
  return {
    laid,
    width: (maxDepth + 1) * (NODE_W + GAP_X) - GAP_X + 40,
    height: maxCount * (NODE_H + GAP_Y) - GAP_Y + 40,
  }
}

const BomPage = () => {
  const [mode, setMode] = useState<Mode>("explode")
  const [productId, setProductId] = useState("")
  const [maxDepth, setMaxDepth] = useState<number>(5)
  const [routingId, setRoutingId] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [explode, setExplode] = useState<Awaited<ReturnType<typeof getBomExplode>> | null>(null)
  const [whereUsed, setWhereUsed] = useState<Awaited<ReturnType<typeof getBomWhereUsed>> | null>(null)
  const [routing, setRouting] = useState<Awaited<ReturnType<typeof getBomRouting>> | null>(null)

  const run = async () => {
    const id = productId.trim()
    if (!id) {
      setError("请输入产品 productId")
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (mode === "explode") {
        setExplode(await getBomExplode({ productId: id, maxDepth }))
        setWhereUsed(null)
      } else {
        setWhereUsed(await getBomWhereUsed({ productId: id, maxDepth }))
        setExplode(null)
      }
      // 工艺路线随主产品联动查一次（无关联时后端返回空 steps，不报错）
      setRouting(await getBomRouting({ productId: id }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  const active = mode === "explode" ? explode : whereUsed
  const layout = useMemo(() => {
    if (!active || active.nodes.length === 0) {
      return null
    }
    return layoutTree(active.nodes, active.edges, active.productId)
  }, [active])
  const edgePath = (edge: BomEdge, posMap: Map<string, LayoutNode>): string | null => {
    const from = posMap.get(edge.fromProductId)
    const to = posMap.get(edge.toProductId)
    if (!from || !to) {
      return null
    }
    const x1 = from.x + NODE_W
    const y1 = from.y + NODE_H / 2
    const x2 = to.x
    const y2 = to.y + NODE_H / 2
    const midX = (x1 + x2) / 2
    return `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`
  }

  return (
    <Container className="py-6">
      <div className="flex items-center justify-between">
        <div>
          <Heading level="h1">BOM 可视化</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            多层展开 / Where-used 反查 / 工艺路线（OFBiz ProductAssoc MANUF_COMPONENT）
          </Text>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="flex gap-1">
          <Button
            size="small"
            variant={mode === "explode" ? "primary" : "secondary"}
            onClick={() => setMode("explode")}
          >
            多层展开
          </Button>
          <Button
            size="small"
            variant={mode === "whereUsed" ? "primary" : "secondary"}
            onClick={() => setMode("whereUsed")}
          >
            Where-used
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <Text size="small" className="text-ui-fg-subtle">
            产品 productId
          </Text>
          <Input
            className="w-56"
            value={productId}
            placeholder="如 CARPAI-…"
            onChange={(e) => setProductId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void run()
              }
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Text size="small" className="text-ui-fg-subtle">
            最大深度
          </Text>
          <Select
            value={String(maxDepth)}
            onValueChange={(value) => setMaxDepth(Number(value))}
          >
            {BOM_MAX_DEPTH_OPTIONS.map((depth) => (
              <Select.Item key={depth} value={String(depth)}>
                {depth} 层
              </Select.Item>
            ))}
          </Select>
        </div>
        <Button size="small" disabled={loading} onClick={() => void run()}>
          {loading ? "查询中…" : "查询"}
        </Button>
      </div>

      {error && (
        <div className="mt-3 rounded-md border border-ui-border-negative bg-ui-bg-basis-negative px-3 py-2 text-sm text-ui-fg-negative">
          {error}
        </div>
      )}

      {active && (
        <div className="mt-4">
          <Text size="small" className="text-ui-fg-subtle">
            {mode === "explode" ? "展开" : "反查"}：{active.productName ?? active.productId}
            （{active.nodes.length} 节点 / {active.edges.length} 边
            {"truncated" in active && (active as { truncated?: boolean }).truncated ? "，已截断" : ""}）
          </Text>
          {layout && (
            <div className="mt-2 overflow-auto rounded-md border border-ui-border-base p-2">
              <svg
                width={layout.width}
                height={layout.height}
                className="block"
                role="img"
                aria-label="BOM 树图"
              >
                {active.edges.map((edge, index) => {
                  const posMap = new Map(layout.laid.map((n) => [n.productId, n]))
                  const path = edgePath(edge, posMap)
                  if (!path) {
                    return null
                  }
                  return (
                    <path
                      key={`${edge.fromProductId}-${edge.toProductId}-${index}`}
                      d={path}
                      fill="none"
                      stroke="var(--border-interactive)"
                      strokeWidth={1.5}
                    />
                  )
                })}
                {layout.laid.map((node) => (
                  <g key={node.productId}>
                    <rect
                      x={node.x}
                      y={node.y}
                      width={NODE_W}
                      height={NODE_H}
                      rx={6}
                      fill={
                        node.cycle
                          ? "var(--bg-basis-negative)"
                          : node.productId === active.productId
                            ? "var(--bg-basis-accent-secondary)"
                            : "var(--bg-surface)"
                      }
                      stroke="var(--border-base)"
                    />
                    <text
                      x={node.x + 10}
                      y={node.y + 20}
                      fontSize={12}
                      fill="var(--fg-base)"
                    >
                      {node.productName ?? node.productId}
                    </text>
                    <text
                      x={node.x + 10}
                      y={node.y + 38}
                      fontSize={10}
                      fill="var(--fg-subtle)"
                    >
                      {node.productId}
                      {node.cycle ? " · 环路" : ""}
                    </text>
                  </g>
                ))}
                {active.edges.map((edge, index) => {
                  const posMap = new Map(layout.laid.map((n) => [n.productId, n]))
                  const to = posMap.get(edge.toProductId)
                  if (!to || edge.quantity === null || edge.quantity === undefined) {
                    return null
                  }
                  const from = posMap.get(edge.fromProductId)
                  if (!from) {
                    return null
                  }
                  return (
                    <text
                      key={`qty-${index}`}
                      x={(from.x + NODE_W + to.x) / 2}
                      y={(from.y + to.y) / 2 + NODE_H / 2 - 4}
                      fontSize={10}
                      fill="var(--fg-subtle)"
                      textAnchor="middle"
                    >
                      ×{edge.quantity}
                      {edge.scrapFactor ? ` (废${edge.scrapFactor})` : ""}
                    </text>
                  )
                })}
              </svg>
            </div>
          )}
        </div>
      )}

      {routing && routing.steps.length > 0 && (
        <div className="mt-6">
          <Heading level="h2" className="text-base">
            工艺路线：{routing.routingName ?? routing.routingWorkEffortId}
          </Heading>
          <ol className="mt-2 space-y-1">
            {routing.steps.map((step, index) => (
              <li
                key={step.workEffortId}
                className="flex items-center gap-2 rounded-md border border-ui-border-base px-3 py-1.5 text-sm"
              >
                <span className="text-ui-fg-subtle">{index + 1}.</span>
                <span className="font-medium">{step.workEffortName ?? step.workEffortId}</span>
                <span className="text-ui-fg-subtle">{step.workEffortId}</span>
                {step.statusId && (
                  <span className="ml-auto text-ui-fg-subtle">{step.statusId}</span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {routing && routing.steps.length === 0 && !error && (
        <Text size="small" className="mt-4 block text-ui-fg-subtle">
          {routing.reason ?? "该产品无工艺路线关联"}
        </Text>
      )}
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "BOM 可视化",
})

export default BomPage