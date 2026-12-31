/**
 * IE TPM 点检 / 停机 Tab：
 * ① 点检计划列表 + 缺检预警（dueWithinDays 过滤，nextInspectionDate 已到/未检高亮）；
 * ② 停机台账（IE-COST-1：/admin/ie/downtime）。
 */

import { useCallback, useState } from "react"
import { ArrowPath } from "@medusajs/icons"
import { Badge, Button, Container, Table, Text } from "@medusajs/ui"
import {
  formatDateTime,
  INSPECT_PERIOD_LABEL,
  INSPECT_RESULT_LABEL,
  inputClass,
  listIeDowntime,
  listIeInspections,
  type IeDowntimeList,
  type IeInspectionList,
} from "./shared"
import { SectionError, StatCell } from "./ui"

const PAGE_SIZE = 20

export const TpmSection = () => {
  const [dueWithinDays, setDueWithinDays] = useState("")
  const [facilityId, setFacilityId] = useState("")
  const [inspections, setInspections] = useState<IeInspectionList | null>(null)
  const [downtime, setDowntime] = useState<IeDowntimeList | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const common: Record<string, string | number> = { pageSize: PAGE_SIZE }
      if (facilityId.trim()) {
        common.facilityId = facilityId.trim()
      }
      const [insp, dt] = await Promise.all([
        listIeInspections({ ...common, ...(dueWithinDays.trim() ? { dueWithinDays: Number(dueWithinDays) } : {}) }),
        listIeDowntime(common).catch(() => null),
      ])
      setInspections(insp)
      setDowntime(dt)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [dueWithinDays, facilityId])

  const overdueOrDue = inspections?.items.filter((i) => {
    if (!i.nextInspectionDate) return false
    return new Date(i.nextInspectionDate).getTime() <= Date.now() + (dueWithinDays ? Number(dueWithinDays) : 3) * 86400000
  })

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        {inspections && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCell label="点检计划数" value={String(inspections.count)} />
            <StatCell
              label="临期/逾期未检"
              value={String(overdueOrDue?.length ?? 0)}
              tone={(overdueOrDue?.length ?? 0) > 0 ? "error" : "positive"}
            />
            <StatCell label="停机区间数" value={String(downtime?.count ?? "-")} />
            <StatCell label="停机合计（分钟）" value={String(downtime?.totalMinutes ?? "-")} />
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            车间 facilityId
            <input
              className={`${inputClass} w-44`}
              value={facilityId}
              placeholder="留空=全部"
              onChange={(e) => setFacilityId(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            缺检预警（N 天内到期）
            <input
              className={`${inputClass} w-28`}
              value={dueWithinDays}
              placeholder="如 7"
              onChange={(e) => setDueWithinDays(e.target.value)}
            />
          </label>
          <Button
            variant="secondary"
            size="small"
            onClick={() => void load()}
          >
            <ArrowPath />
            刷新
          </Button>
          <Text size="small" className="text-ui-fg-subtle">
            点检执行留痕见 OFBiz 服务 carpaiIec2RecordInspection（REST POST /ie/v1/inspections）
          </Text>
        </div>

        {inspections && (
          <>
            <div className="space-y-2">
              <Text size="base" className="font-medium">
                TPM 点检计划
              </Text>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>点检 ID</Table.HeaderCell>
                    <Table.HeaderCell>设施</Table.HeaderCell>
                    <Table.HeaderCell>资产</Table.HeaderCell>
                    <Table.HeaderCell>周期</Table.HeaderCell>
                    <Table.HeaderCell>点检项</Table.HeaderCell>
                    <Table.HeaderCell>上次点检</Table.HeaderCell>
                    <Table.HeaderCell>下次应检</Table.HeaderCell>
                    <Table.HeaderCell>最近结果</Table.HeaderCell>
                    <Table.HeaderCell>预警</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {inspections.items.map((item) => {
                    const nextTime = item.nextInspectionDate ? new Date(item.nextInspectionDate).getTime() : null
                    const windowDays = dueWithinDays.trim() ? Number(dueWithinDays) : 3
                    const isOverdue = nextTime != null && nextTime <= Date.now()
                    const isDueSoon = !isOverdue && nextTime != null && nextTime <= Date.now() + windowDays * 86400000
                    return (
                      <Table.Row key={item.inspectionId} className={isOverdue ? "bg-ui-bg-error/5" : undefined}>
                        <Table.Cell className="font-mono text-xs">{item.inspectionId}</Table.Cell>
                        <Table.Cell className="font-mono text-xs">{item.facilityId ?? "-"}</Table.Cell>
                        <Table.Cell className="font-mono text-xs">{item.assetId ?? "-"}</Table.Cell>
                        <Table.Cell>{INSPECT_PERIOD_LABEL[item.periodType ?? ""] ?? item.periodType}</Table.Cell>
                        <Table.Cell>{item.checkItemName ?? "-"}</Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(item.lastInspectionDate)}</Table.Cell>
                        <Table.Cell
                          className={`text-xs ${isOverdue ? "text-ui-fg-error" : isDueSoon ? "text-ui-fg-warning" : ""}`}
                        >
                          {formatDateTime(item.nextInspectionDate)}
                        </Table.Cell>
                        <Table.Cell>
                          {item.result ? (
                            <Badge
                              size="2xsmall"
                              color={
                                item.result === "INSPECT_RESULT_OK"
                                  ? "green"
                                  : item.result === "INSPECT_RESULT_ABNORMAL"
                                    ? "orange"
                                    : "red"
                              }
                            >
                              {INSPECT_RESULT_LABEL[item.result] ?? item.result}
                            </Badge>
                          ) : (
                            <Text size="small" className="text-ui-fg-subtle">
                              未检
                            </Text>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          {isOverdue ? (
                            <Badge size="2xsmall" color="red">
                              已逾期
                            </Badge>
                          ) : isDueSoon ? (
                            <Badge size="2xsmall" color="orange">
                              临期
                            </Badge>
                          ) : (
                            <Text size="small" className="text-ui-fg-subtle">
                              -
                            </Text>
                          )}
                        </Table.Cell>
                      </Table.Row>
                    )
                  })}
                  {inspections.items.length === 0 && (
                    <Table.Row>
                      <td colSpan={9} className="px-4 py-3 text-sm text-ui-fg-subtle">
                        暂无点检计划{dueWithinDays.trim() ? "（当前缺检预警窗口内无到期项）" : ""}
                      </td>
                    </Table.Row>
                  )}
                </Table.Body>
              </Table>
            </div>

            {downtime && (
              <div className="space-y-2">
                <Text size="base" className="font-medium">
                  停机台账（IE-COST-1）
                </Text>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>停机 ID</Table.HeaderCell>
                      <Table.HeaderCell>设施</Table.HeaderCell>
                      <Table.HeaderCell>原因</Table.HeaderCell>
                      <Table.HeaderCell>开始</Table.HeaderCell>
                      <Table.HeaderCell>结束</Table.HeaderCell>
                      <Table.HeaderCell>数量</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {downtime.items.map((item) => (
                      <Table.Row key={item.downtimeId}>
                        <Table.Cell className="font-mono text-xs">{item.downtimeId}</Table.Cell>
                        <Table.Cell className="font-mono text-xs">{item.facilityId ?? "-"}</Table.Cell>
                        <Table.Cell className="font-mono text-xs">{item.downtimeReasonTypeId ?? "-"}</Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(item.fromDate)}</Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(item.thruDate)}</Table.Cell>
                        <Table.Cell>{item.quantity ?? "-"}</Table.Cell>
                      </Table.Row>
                    ))}
                    {downtime.items.length === 0 && (
                      <Table.Row>
                        <td colSpan={6} className="px-4 py-3 text-sm text-ui-fg-subtle">
                          暂无停机记录
                        </td>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table>
              </div>
            )}
          </>
        )}
      </div>
    </Container>
  )
}
