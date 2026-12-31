/**
 * IE 防错检查点 Tab：检查点配置列表（线/工序/类型/失效动作/最近结果/累计失败），lineId 过滤。
 * 数据：/admin/ie/poka-yokes（GET 列表）。
 */

import { useCallback, useState } from "react"
import { ArrowPath } from "@medusajs/icons"
import { Badge, Button, Container, Table, Text } from "@medusajs/ui"
import {
  CHECK_RESULT_LABEL,
  CHECK_STATUS_LABEL,
  CHECK_TYPE_LABEL,
  FAILURE_ACTION_LABEL,
  formatDateTime,
  inputClass,
  listIePokaYokes,
  type IePokaYokeList,
} from "./shared"
import { SectionError, StatCell } from "./ui"

const PAGE_SIZE = 20

export const PokaYokesSection = () => {
  const [data, setData] = useState<IePokaYokeList | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [lineId, setLineId] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const query: Record<string, string | number> = { pageSize: PAGE_SIZE, pageIndex: page }
      if (lineId.trim()) {
        query.lineId = lineId.trim()
      }
      const result = await listIePokaYokes(query)
      setData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [page, lineId])

  const failCount = data?.items.filter((i) => (i.failCount ?? 0) > 0).length ?? 0

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        {data && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCell label="检查点总数" value={String(data.count)} />
            <StatCell label="有失败记录" value={String(failCount)} tone={failCount > 0 ? "warning" : "positive"} />
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            产线 lineId
            <input
              className={`${inputClass} w-44`}
              value={lineId}
              placeholder="留空=全部"
              onChange={(e) => setLineId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setPage(1)
                  void load()
                }
              }}
            />
          </label>
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              setPage(1)
              void load()
            }}
          >
            <ArrowPath />
            刷新
          </Button>
          <Text size="small" className="text-ui-fg-subtle">
            检查点新建/执行留痕见 OFBiz 服务 carpaiIec2SavePokaYoke（REST POST /ie/v1/poka-yokes）
          </Text>
        </div>

        {data && (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>检查点 ID</Table.HeaderCell>
                <Table.HeaderCell>产线</Table.HeaderCell>
                <Table.HeaderCell>工序</Table.HeaderCell>
                <Table.HeaderCell>类型</Table.HeaderCell>
                <Table.HeaderCell>检查项</Table.HeaderCell>
                <Table.HeaderCell>失效动作</Table.HeaderCell>
                <Table.HeaderCell>最近结果</Table.HeaderCell>
                <Table.HeaderCell>最近检查</Table.HeaderCell>
                <Table.HeaderCell>累计失败</Table.HeaderCell>
                <Table.HeaderCell>状态</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {data.items.map((item) => (
                <Table.Row key={item.checkpointId}>
                  <Table.Cell className="font-mono text-xs">{item.checkpointId}</Table.Cell>
                  <Table.Cell className="font-mono text-xs">{item.lineId ?? "-"}</Table.Cell>
                  <Table.Cell>#{item.opSeqId ?? "-"}</Table.Cell>
                  <Table.Cell>{CHECK_TYPE_LABEL[item.checkType ?? ""] ?? item.checkType}</Table.Cell>
                  <Table.Cell>{item.checkItemName ?? "-"}</Table.Cell>
                  <Table.Cell>
                    <Badge
                      size="2xsmall"
                      color={item.failureAction === "STOP_LINE" ? "red" : item.failureAction === "ALARM" ? "orange" : "grey"}
                    >
                      {FAILURE_ACTION_LABEL[item.failureAction ?? ""] ?? item.failureAction ?? "-"}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>
                    {item.lastCheckResult ? (
                      <Badge
                        size="2xsmall"
                        color={item.lastCheckResult === "CHECK_RESULT_PASS" ? "green" : "red"}
                      >
                        {CHECK_RESULT_LABEL[item.lastCheckResult] ?? item.lastCheckResult}
                      </Badge>
                    ) : (
                      <Text size="small" className="text-ui-fg-subtle">
                        未检
                      </Text>
                    )}
                  </Table.Cell>
                  <Table.Cell className="text-xs">{formatDateTime(item.lastCheckedDate)}</Table.Cell>
                  <Table.Cell className={(item.failCount ?? 0) > 0 ? "text-ui-fg-error" : ""}>
                    {item.failCount ?? 0}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      size="2xsmall"
                      color={item.statusId === "CHECK_STATUS_ACTIVE" ? "green" : "grey"}
                    >
                      {CHECK_STATUS_LABEL[item.statusId ?? ""] ?? item.statusId ?? "-"}
                    </Badge>
                  </Table.Cell>
                </Table.Row>
              ))}
              {data.items.length === 0 && (
                <Table.Row>
                  <td colSpan={10} className="px-4 py-3 text-sm text-ui-fg-subtle">
                    暂无防错检查点
                  </td>
                </Table.Row>
              )}
            </Table.Body>
          </Table>
        )}

        {data && data.count > 0 && (
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="small"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <Text size="small" className="text-ui-fg-subtle">
              第 {page} / {Math.max(1, Math.ceil(data.count / data.pageSize))} 页（共 {data.count} 条）
            </Text>
            <Button
              variant="secondary"
              size="small"
              disabled={page >= Math.max(1, Math.ceil(data.count / data.pageSize)) || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </div>
        )}
      </div>
    </Container>
  )
}
