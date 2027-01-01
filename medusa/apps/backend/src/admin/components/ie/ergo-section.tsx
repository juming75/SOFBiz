/**
 * IE 人机工效 Tab（IE-COST-4）：
 * ① 风险分级汇总卡（LOW/MODERATE/HIGH/CRITICAL 计数 + 占比 + 开放数）；
 * ② 评估列表（筛选：车间/风险分级/状态/近 30 天窗口开关）；
 * ③ 登记表单（创建，或填评估 ID 做更新闭环：改分重推导分级 / 置 CLOSED + 改善措施）。
 * 数据源 OFBiz /carpai/ie/v1/ergo-assessments（riskLevel 服务端统一 4 档推导）。
 */

import { useCallback, useState } from "react"
import { ArrowPath, Plus } from "@medusajs/icons"
import { Badge, Button, Container, Table, Text } from "@medusajs/ui"
import {
  ERGO_ASSESS_STATUS_LABEL,
  ERGO_METHOD_LABEL,
  ERGO_RISK_LABEL,
  formatDateTime,
  formatQty,
  inputClass,
  listIeErgoAssessments,
  recentWindow,
  saveIeErgoAssessment,
  type IeErgoAssessmentList,
} from "./shared"
import { SectionError, StatCell } from "./ui"

const PAGE_SIZE = 20

const RISK_CARD_ORDER = [
  "ERGO_RISK_LOW",
  "ERGO_RISK_MODERATE",
  "ERGO_RISK_HIGH",
  "ERGO_RISK_CRITICAL",
] as const

const RISK_TONE: Record<string, "positive" | "warning" | "error"> = {
  ERGO_RISK_LOW: "positive",
  ERGO_RISK_MODERATE: "warning",
  ERGO_RISK_HIGH: "error",
  ERGO_RISK_CRITICAL: "error",
}

const RISK_BADGE_COLOR: Record<string, "green" | "yellow" | "orange" | "red"> = {
  ERGO_RISK_LOW: "green",
  ERGO_RISK_MODERATE: "yellow",
  ERGO_RISK_HIGH: "orange",
  ERGO_RISK_CRITICAL: "red",
}

const EMPTY_FORM = {
  assessmentId: "",
  facilityId: "",
  lineId: "",
  method: "RULA",
  score: "",
  bodyRegions: "",
  statusId: "ERGO_ASSESS_OPEN",
  correctiveAction: "",
  assessmentDate: "",
}

export const ErgoSection = () => {
  const [facilityId, setFacilityId] = useState("")
  const [riskLevel, setRiskLevel] = useState("")
  const [statusId, setStatusId] = useState("")
  const [last30d, setLast30d] = useState(true)
  const [list, setList] = useState<IeErgoAssessmentList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formMsg, setFormMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const query: Record<string, string | number> = { pageSize: PAGE_SIZE }
      if (facilityId.trim()) query.facilityId = facilityId.trim()
      if (riskLevel) query.riskLevel = riskLevel
      if (statusId) query.statusId = statusId
      if (last30d) {
        const w = recentWindow(30)
        query.windowFrom = w.windowFrom
        query.windowThru = w.windowThru
      }
      setList(await listIeErgoAssessments(query))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [facilityId, riskLevel, statusId, last30d])

  const submit = useCallback(async () => {
    setFormMsg(null)
    try {
      const payload: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(form)) {
        if (value.trim()) payload[key] = value.trim()
      }
      if (!form.assessmentId && !form.facilityId) {
        setFormMsg("facilityId 必填（工位/设备）")
        return
      }
      if (!form.assessmentId && !form.score.trim()) {
        setFormMsg("score 必填（评估得分 0-10）")
        return
      }
      if (!form.assessmentId && !form.assessmentDate.trim()) {
        setFormMsg("assessmentDate 必填（yyyy-MM-dd 或 ISO）")
        return
      }
      const result = (await saveIeErgoAssessment(payload)) as {
        data?: { created?: boolean; assessment?: { assessmentId?: string; riskLevel?: string } }
      }
      const row = result.data?.assessment
      setFormMsg(
        form.assessmentId
          ? `已更新 ${row?.assessmentId ?? ""}（风险分级 ${ERGO_RISK_LABEL[row?.riskLevel ?? ""] ?? row?.riskLevel}）`
          : `已登记 ${row?.assessmentId ?? ""}（风险分级 ${ERGO_RISK_LABEL[row?.riskLevel ?? ""] ?? row?.riskLevel}，得分自动推导）`
      )
      setForm(EMPTY_FORM)
      await load()
    } catch (e) {
      setFormMsg(e instanceof Error ? e.message : String(e))
    }
  }, [form, load])

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        {list && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {RISK_CARD_ORDER.map((lv) => {
              const cell = list.riskSummary?.[lv]
              return (
                <StatCell
                  key={lv}
                  label={ERGO_RISK_LABEL[lv]}
                  value={cell ? `${cell.count}（${formatQty(cell.pct)}%）` : "0"}
                  tone={cell?.count ? RISK_TONE[lv] : "default"}
                />
              )
            })}
            <StatCell
              label="开放中（OPEN）"
              value={String(list.openCount)}
              tone={list.openCount > 0 ? "warning" : "positive"}
            />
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
            风险分级
            <select className={`${inputClass} w-36`} value={riskLevel} onChange={(e) => setRiskLevel(e.target.value)}>
              <option value="">全部</option>
              {RISK_CARD_ORDER.map((lv) => (
                <option key={lv} value={lv}>
                  {ERGO_RISK_LABEL[lv]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            状态
            <select className={`${inputClass} w-28`} value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              <option value="">全部</option>
              <option value="ERGO_ASSESS_OPEN">开放</option>
              <option value="ERGO_ASSESS_CLOSED">已闭环</option>
            </select>
          </label>
          <label className="flex items-center gap-1 pb-2 text-xs">
            <input type="checkbox" checked={last30d} onChange={(e) => setLast30d(e.target.checked)} />
            近 30 天窗口
          </label>
          <Button variant="secondary" size="small" onClick={() => void load()}>
            <ArrowPath />
            刷新
          </Button>
        </div>

        {list && (
          <div className="space-y-2">
            <Text size="base" className="font-medium">
              人机工效评估台账（{list.count} 条）
            </Text>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>评估 ID</Table.HeaderCell>
                  <Table.HeaderCell>车间</Table.HeaderCell>
                  <Table.HeaderCell>产线</Table.HeaderCell>
                  <Table.HeaderCell>方法</Table.HeaderCell>
                  <Table.HeaderCell>得分</Table.HeaderCell>
                  <Table.HeaderCell>风险分级</Table.HeaderCell>
                  <Table.HeaderCell>受影响部位</Table.HeaderCell>
                  <Table.HeaderCell>状态</Table.HeaderCell>
                  <Table.HeaderCell>改善措施</Table.HeaderCell>
                  <Table.HeaderCell>评估日期</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {list.items.map((item) => (
                  <Table.Row key={item.assessmentId}>
                    <Table.Cell className="font-mono text-xs">{item.assessmentId}</Table.Cell>
                    <Table.Cell className="font-mono text-xs">{item.facilityId}</Table.Cell>
                    <Table.Cell className="font-mono text-xs">{item.lineId ?? "-"}</Table.Cell>
                    <Table.Cell>{ERGO_METHOD_LABEL[item.method] ?? item.method}</Table.Cell>
                    <Table.Cell>{formatQty(item.score)}</Table.Cell>
                    <Table.Cell>
                      <Badge size="2xsmall" color={RISK_BADGE_COLOR[item.riskLevel] ?? "gray"}>
                        {ERGO_RISK_LABEL[item.riskLevel] ?? item.riskLevel}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell className="text-xs">{item.bodyRegions ?? "-"}</Table.Cell>
                    <Table.Cell>
                      {item.statusId === "ERGO_ASSESS_CLOSED" ? (
                        <Badge size="2xsmall" color="gray">
                          {ERGO_ASSESS_STATUS_LABEL[item.statusId]}
                        </Badge>
                      ) : (
                        <Badge size="2xsmall" color="orange">
                          {ERGO_ASSESS_STATUS_LABEL[item.statusId] ?? item.statusId}
                        </Badge>
                      )}
                    </Table.Cell>
                    <Table.Cell className="max-w-48 truncate text-xs" title={item.correctiveAction ?? ""}>
                      {item.correctiveAction ?? "-"}
                    </Table.Cell>
                    <Table.Cell className="text-xs">{formatDateTime(item.assessmentDate)}</Table.Cell>
                  </Table.Row>
                ))}
                {list.items.length === 0 && (
                  <Table.Row>
                    <td colSpan={10} className="px-4 py-3 text-sm text-ui-fg-subtle">
                      暂无人机工效评估记录
                    </td>
                  </Table.Row>
                )}
              </Table.Body>
            </Table>
          </div>
        )}

        <div className="space-y-2">
          <Text size="base" className="font-medium">
            登记 / 更新评估（填评估 ID = 更新闭环）
          </Text>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              评估 ID（更新时填）
              <input
                className={`${inputClass} w-40`}
                value={form.assessmentId}
                placeholder="留空=新建"
                onChange={(e) => setForm({ ...form, assessmentId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              车间 facilityId
              <input
                className={`${inputClass} w-36`}
                value={form.facilityId}
                onChange={(e) => setForm({ ...form, facilityId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              产线 lineId
              <input
                className={`${inputClass} w-32`}
                value={form.lineId}
                placeholder="可空"
                onChange={(e) => setForm({ ...form, lineId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              方法
              <select
                className={`${inputClass} w-28`}
                value={form.method}
                onChange={(e) => setForm({ ...form, method: e.target.value })}
              >
                <option value="RULA">RULA</option>
                <option value="REBA">REBA</option>
                <option value="NIOSH">NIOSH</option>
                <option value="CUSTOM">CUSTOM</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              得分（0-10）
              <input
                className={`${inputClass} w-20`}
                value={form.score}
                placeholder="如 7"
                onChange={(e) => setForm({ ...form, score: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              受影响部位
              <input
                className={`${inputClass} w-32`}
                value={form.bodyRegions}
                placeholder="分号分隔"
                onChange={(e) => setForm({ ...form, bodyRegions: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              状态
              <select
                className={`${inputClass} w-24`}
                value={form.statusId}
                onChange={(e) => setForm({ ...form, statusId: e.target.value })}
              >
                <option value="ERGO_ASSESS_OPEN">开放</option>
                <option value="ERGO_ASSESS_CLOSED">已闭环</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              评估日期
              <input
                className={`${inputClass} w-32`}
                value={form.assessmentDate}
                placeholder="yyyy-MM-dd"
                onChange={(e) => setForm({ ...form, assessmentDate: e.target.value })}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              改善措施（闭环建议填写）
              <input
                className={`${inputClass} w-96`}
                value={form.correctiveAction}
                placeholder="如 降低工件重量 / 增设抬升装置"
                onChange={(e) => setForm({ ...form, correctiveAction: e.target.value })}
              />
            </label>
            <Button size="small" onClick={() => void submit()}>
              <Plus />
              {form.assessmentId ? "更新" : "登记"}
            </Button>
            {formMsg && (
              <Text size="small" className="text-ui-fg-subtle">
                {formMsg}
              </Text>
            )}
          </div>
          <Text size="small" className="text-ui-fg-subtle">
            风险分级由 OFBiz 按统一 4 档规则自动推导：得分 &lt;3 低 / 3-6 中 / 6-8 高 / ≥8 严重（服务 carpaiIec4SaveErgoAssessment）。
          </Text>
        </div>
      </div>
    </Container>
  )
}
