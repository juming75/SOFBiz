/**
 * QC 质量分析 - 管理台页（Medusa Admin 文件路由 /app/qc）。
 * tabs：控制图（XBAR_R/XBAR_S/I_MR/P/C/U + 判异）/ 过程能力（Cp/Cpk/Pp/Ppk）/
 *       批次判定（AQL 加严放宽转移 + 判定记录回放）/ AQL 查表。
 * 数据来自 /admin/qc/{control-chart,capability,juge-lot,juge-lots,aql-lookup} 代理路由，
 * OFBiz /carpai/qc/v1/analysis/* 为权威数据源。菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏。
 */

import { useCallback, useState, useEffect } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ChartBar } from "@medusajs/icons"
import { Alert, Button, Container, Heading, Skeleton, Switch, Table, Text } from "@medusajs/ui"
import {
  AQL_SEVERITY_LABEL,
  AQL_VALUES,
  INSPECTION_TYPE_LABEL,
  formatDateTime,
  formatQty,
  inputClass,
  lookupQcAql,
  type QcAqlLookupResult,
} from "../../components/mes/shared"
import {
  QC_CHART_TYPE_LABEL,
  QC_VIOLATION_RULE_LABEL,
  getQcCapability,
  getQcControlChart,
  jugeQcLot,
  listQcLotJudgements,
  activateQcPlan,
  cancelQcOrder,
  createQcDisposition,
  createQcOrder,
  decideQcDisposition,
  disableQcPlan,
  executeQcDisposition,
  getQcCheckSheet,
  getQcHistogram,
  getQcOrder,
  getQcPareto,
  getQcPlan,
  getQcStratify,
  listQcDispositions,
  listQcOrders,
  listQcPlans,
  listQcPlanRevisions,
  publishQcPlanRevision,
  getQcPlanRevision,
  saveQcPlan,
  startQcOrder,
  submitQcOrderResult,
  type QcCapabilityData,
  type QcControlChartData,
  type QcLotJudgeResult,
  type QcLotJudgesResult,
} from "../../components/qc/shared"
import type {
  QcCheckSheetResult,
  QcDispositionView,
  QcHistogramResult,
  QcDispositionList,
  QcOrderDetail,
  QcOrderList,
  QcOrderRecordInput,
  QcParetoResult,
  QcPlanDetail,
  QcPlanItemInput,
  QcPlanList,
  QcPlanRevisionDetail,
  QcPlanRevisionList,
  QcStratifResult,
} from "../../../modules/ofbiz-adapter/types"

type TabKey = "charts" | "capability" | "judge" | "aql" | "plens" | "orders" | "disps" | "stats"

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "charts", label: "控制图" },
  { key: "capability", label: "过程能力" },
  { key: "judge", label: "批次判定" },
  { key: "aql", label: "AQL 查表" },
  { key: "plens", label: "方案库" },
  { key: "orders", label: "检验单" },
  { key: "disps", label: "处置单" },
  { key: "stats", label: "统计 4 图" },
]

const INSPECTION_TYPES = ["IQC", "IPQC", "OQC", "FCT"]

const QC_DISP_STATUS_LABEL: Record<string, string> = {
  QC_DISP_PROPOSED: "待决策",
  QC_DISP_APPROVED: "已批准",
  QC_DISP_REJECTED: "已驳回",
  QC_DISP_EXECUTED: "已执行",
}

const QC_DISP_TYPE_LABEL: Record<string, string> = {
  CONCESSION: "让步接收",
  REWORK: "返工",
  RETURN_SUPPLIER: "退供应商",
  SCRAP: "报废",
  SORT_REINSPECT: "挑选重检",
}

function dispoStatusToneClass(statusId: string): string {
  if (statusId === "QC_DISP_APPROVED") return "text-ui-fg-success"
  if (statusId === "QC_DISP_REJECTED") return "text-ui-fg-error"
  if (statusId === "QC_DISP_EXECUTED") return "text-ui-fg-interactive"
  return "text-ui-fg-warning"
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <Text size="small" className="text-ui-fg-subtle">
        {label}
      </Text>
      <Text size="large" className="font-semibold">
        {value}
      </Text>
    </div>
  )
}

function formatMetric(value?: number | null): string {
  if (value === undefined || value === null) {
    return "-"
  }
  return Number(value).toFixed(4)
}

function parseOrderRecords(text: string): QcOrderRecordInput[] {
  const out: QcOrderRecordInput[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split("|")
    const itemName = (parts[0] ?? "").trim()
    if (!itemName) continue
    out.push({
      itemName,
      verdict: (parts[1] ?? "PASS").trim() || "PASS",
      defectQty: (parts[2] ?? "").trim() || undefined,
      measuredValue: (parts[3] ?? "").trim() || undefined,
      defectCode: (parts[4] ?? "").trim() || undefined,
      remark: (parts[5] ?? "").trim() || undefined,
    })
  }
  return out
}

const QcPage = () => {
  const [tab, setTab] = useState<TabKey>("charts")
  const [error, setError] = useState<string | null>(null)

  // 控制图状态
  const [chartType, setChartType] = useState("XBAR_R")
  const [chartInspectionType, setChartInspectionType] = useState("")
  const [chartFacility, setChartFacility] = useState("")
  const [chartItemName, setChartItemName] = useState("")
  const [chartDateFrom, setChartDateFrom] = useState("")
  const [chartDateTo, setChartDateTo] = useState("")
  const [chartSubgroup, setChartSubgroup] = useState("5")
  const [chartData, setChartData] = useState<QcControlChartData | null>(null)
  const [chartLoading, setChartLoading] = useState(false)

  // 过程能力状态
  const [capUsl, setCapUsl] = useState("")
  const [capLsl, setCapLsl] = useState("")
  const [capItemName, setCapItemName] = useState("")
  const [capSubgroup, setCapSubgroup] = useState("5")
  const [capData, setCapData] = useState<QcCapabilityData | null>(null)
  const [capLoading, setCapLoading] = useState(false)

  // 批次判定状态
  const [jdInspectionType, setJdInspectionType] = useState("IQC")
  const [jdProduct, setJdProduct] = useState("")
  const [jdFacility, setJdFacility] = useState("")
  const [jdAql, setJdAql] = useState("1.0")
  const [jdLotSize, setJdLotSize] = useState("500")
  const [jdDefectQty, setJdDefectQty] = useState("0")
  const [jdAproveReduced, setJdAproveReduced] = useState(false)
  const [jdRestart, setJdRestart] = useState(false)
  const [jdRemarks, setJdRemarks] = useState("")
  const [jdResult, setJdResult] = useState<QcLotJudgeResult | null>(null)
  const [jdList, setJdList] = useState<QcLotJudgesResult | null>(null)
  const [jdLoading, setJdLoading] = useState(false)

  // AQL 查表状态
  const [aqlLotSize, setAqlLotSize] = useState("500")
  const [aqlValue, setAqlValue] = useState("1.0")
  const [aqlSeverity, setAqlSeverity] = useState("NORMAL")
  const [aqlData, setAqlData] = useState<QcAqlLookupResult | null>(null)
  const [aqlLoading, setAqlLoading] = useState(false)

  // 方案库状态
  const [plFilterType, setPlFilterType] = useState("")
  const [plFilterStatus, setPlFilterStatus] = useState("")
  const [plFilterName, setPlFilterName] = useState("")
  const [plList, setPlList] = useState<QcPlanList | null>(null)
  const [plLoading, setPlLoading] = useState(false)
  const [plDetail, setPlDetail] = useState<QcPlanDetail | null>(null)
  const [plRevPlanId, setPlRevPlanId] = useState("")
  const [plRevisions, setPlRevisions] = useState<QcPlanRevisionList | null>(null)
  const [plRevDetail, setPlRevDetail] = useState<QcPlanRevisionDetail | null>(null)
  const [plRevRemarks, setPlRevRemarks] = useState("")
  const [plRevLoading, setPlRevLoading] = useState(false)
  const [plForm, setPlForm] = useState({
    type: "IQC",
    name: "",
    sampl: "FULL",
    qty: "5",
    version: "1",
    productId: "",
    facId: "",
    aql: "",
    remarks: "",
  })
  const [plItems, setPlItems] = useState<Array<Record<string, string>>>([
    {
      itemName: "",
      itemType: "",
      standardDesc: "",
      targetValue: "",
      upperTolerance: "",
      lowerTolerance: "",
      unit: "",
      criticalFlag: "N",
    },
  ])

  // 检验单状态
  const [orStatusId, setOrStatusId] = useState("")
  const [orInspectionType, setOrInspectionType] = useState("")
  const [orFacility, setOrFacility] = useState("")
  const [orProduct, setOrProduct] = useState("")
  const [orList, setOrList] = useState<QcOrderList | null>(null)
  const [orLoading, setOrLoading] = useState(false)
  const [orDetail, setOrDetail] = useState<QcOrderDetail | null>(null)
  const [orDetailId, setOrDetailId] = useState("")
  const [orCreate, setOrCreate] = useState({
    type: "IQC",
    productId: "",
    sourceQty: "1",
    planId: "",
    facId: "",
    lotId: "",
    plannedDate: "",
    remarks: "",
  })
  const [orResultText, setOrResultText] = useState("")
  const [orCompleted, setOrCompleted] = useState(false)
  const [orResultRemarks, setOrResultRemarks] = useState("")
  const [orCancelRemarks, setOrCancelRemarks] = useState("")

  // 处置单状态
  const [dpFilterStatus, setDpFilterStatus] = useState("")
  const [dpFilterType, setDpFilterType] = useState("")
  const [dpFilterInspection, setDpFilterInspection] = useState("")
  const [dpFilterDateFrom, setDpFilterDateFrom] = useState("")
  const [dpFilterDateTo, setDpFilterDateTo] = useState("")
  const [dpFilterLimit, setDpFilterLimit] = useState("50")
  const [dpList, setDpList] = useState<QcDispositionList | null>(null)
  const [dpSelected, setDpSelected] = useState<QcDispositionView | null>(null)
  const [dpInspectionId, setDpInspectionId] = useState("")
  const [dpDetail, setDpDetail] = useState<QcOrderDetail | null>(null)
  const [dpLoading, setDpLoading] = useState(false)
  const [dpDecideRemarks, setDpDecideRemarks] = useState("")
  const [dpRework, setDpRework] = useState("")
  const [dpForm, setDpForm] = useState({
    dispositionType: "REWORK",
    qtyConceded: "",
    qtyToRework: "",
    qtyToReturn: "",
    qtyScrapped: "",
    reason: "",
    remarks: "",
  })

  // 统计 4 图状态
  const [stView, setStView] = useState("check-sheet")
  const [stInspectionType, setStInspectionType] = useState("")
  const [stFacility, setStFacility] = useState("")
  const [stDateFrom, setStDateFrom] = useState("")
  const [stDateTo, setStDateTo] = useState("")
  const [stStrataBy, setStStrataBy] = useState("DEFECT_CODE")
  const [stTopN, setStTopN] = useState("10")
  const [stItemName, setStItemName] = useState("")
  const [stLoading, setStLoading] = useState(false)
  const [stCheck, setStCheck] = useState<QcCheckSheetResult | null>(null)
  const [stPareto, setStPareto] = useState<QcParetoResult | null>(null)
  const [stStratify, setStStratify] = useState<QcStratifResult | null>(null)
  const [stHistogram, setStHistogram] = useState<QcHistogramResult | null>(null)

  const loadChart = useCallback(async () => {
    setChartLoading(true)
    setError(null)
    try {
      const result = await getQcControlChart({
        chartType,
        inspectionType: chartInspectionType || undefined,
        facilityId: chartFacility.trim() || undefined,
        itemName: chartItemName.trim() || undefined,
        dateFrom: chartDateFrom || undefined,
        dateTo: chartDateTo || undefined,
        subgroupSize: Number.parseInt(chartSubgroup, 10) || undefined,
      })
      setChartData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setChartLoading(false)
    }
  }, [chartType, chartInspectionType, chartFacility, chartItemName, chartDateFrom, chartDateTo, chartSubgroup])

  const loadCap = useCallback(async () => {
    setCapLoading(true)
    setError(null)
    try {
      const result = await getQcCapability({
        usl: capUsl.trim() || undefined,
        lsl: capLsl.trim() || undefined,
        itemName: capItemName.trim() || undefined,
        subgroupSize: Number.parseInt(capSubgroup, 10) || undefined,
      })
      setCapData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCapLoading(false)
    }
  }, [capUsl, capLsl, capItemName, capSubgroup])

  const loadJudge = useCallback(async () => {
    if (!jdProduct.trim()) {
      setError("产品 ID（productId）必填")
      return
    }
    setJdLoading(true)
    setError(null)
    try {
      const result = await jugeQcLot({
        inspectionType: jdInspectionType,
        productId: jdProduct.trim(),
        facilityId: jdFacility.trim() || undefined,
        aql: jdAql,
        lotSize: Number.parseInt(jdLotSize, 10) || 0,
        defectQty: Number.parseInt(jdDefectQty, 10) || 0,
        aproveReduced: jdAproveReduced ? "Y" : undefined,
        restart: jdRestart ? "Y" : undefined,
        remarks: jdRemarks.trim() || undefined,
      })
      setJdResult(result)
      const listResult = await listQcLotJudgements({
        productId: jdProduct.trim(),
        aql: jdAql,
        inspectionType: jdInspectionType,
        facilityId: jdFacility.trim() || undefined,
        limit: 100,
      })
      setJdList(listResult)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setJdLoading(false)
    }
  }, [jdInspectionType, jdProduct, jdFacility, jdAql, jdLotSize, jdDefectQty, jdAproveReduced, jdRestart, jdRemarks])

  const loadJudgeList = useCallback(async () => {
    if (!jdProduct.trim()) {
      setError("产品 ID（productId）必填")
      return
    }
    setJdLoading(true)
    setError(null)
    try {
      const listResult = await listQcLotJudgements({
        productId: jdProduct.trim(),
        aql: jdAql,
        inspectionType: jdInspectionType,
        facilityId: jdFacility.trim() || undefined,
        limit: 100,
      })
      setJdList(listResult)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setJdLoading(false)
    }
  }, [jdInspectionType, jdProduct, jdFacility, jdAql])

  const loadAql = useCallback(async () => {
    setAqlLoading(true)
    setError(null)
    try {
      const result = await lookupQcAql({
        lotSize: Number.parseInt(aqlLotSize, 10) || 0,
        aql: aqlValue,
        severity: aqlSeverity,
      })
      setAqlData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setAqlLoading(false)
    }
  }, [aqlLotSize, aqlValue, aqlSeverity])


  const loadPlans = useCallback(async () => {
    setPlLoading(true)
    setError(null)
    try {
      setPlList(await listQcPlans({
        inspectionType: plFilterType || undefined,
        statusId: plFilterStatus || undefined,
        planName: plFilterName.trim() || undefined,
        limit: 100,
      }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlLoading(false)
    }
  }, [plFilterType, plFilterStatus, plFilterName])

  const loadRevisions = useCallback(async (planId: string | number) => {
    setPlRevPlanId(String(planId))
    setPlRevDetail(null)
    setPlRevLoading(true)
    setError(null)
    try {
      setPlRevisions(await listQcPlanRevisions(planId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlRevLoading(false)
    }
  }, [])

  const openRevision = useCallback(async (revisionId: string | number) => {
    setPlRevLoading(true)
    setError(null)
    try {
      setPlRevDetail(await getQcPlanRevision(revisionId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlRevLoading(false)
    }
  }, [])

  const publishRevision = useCallback(async () => {
    if (!plRevPlanId.trim()) {
      setError("请先选择方案再发布版本")
      return
    }
    setPlRevLoading(true)
    setError(null)
    try {
      await publishQcPlanRevision(plRevPlanId.trim(), plRevRemarks.trim() || undefined)
      setPlRevRemarks("")
      setPlRevisions(await listQcPlanRevisions(plRevPlanId.trim()))
      if (plDetail && String(plDetail.plan.planId) === plRevPlanId.trim()) {
        setPlDetail(await getQcPlan(plRevPlanId.trim()))
      }
      setPlList(null)
      await loadPlans()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlRevLoading(false)
    }
  }, [plRevPlanId, plRevRemarks, plDetail, loadPlans])

  const openPlan = useCallback(async (planId: string | number) => {
    setPlLoading(true)
    setError(null)
    try {
      setPlDetail(await getQcPlan(planId))
      void loadRevisions(planId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlLoading(false)
    }
  }, [loadRevisions])

  const submitPlan = useCallback(async () => {
    if (!plForm.name.trim()) {
      setError("方案名称 planName 必填")
      return
    }
    const items: QcPlanItemInput[] = []
    let rowNo = 0
    for (const row of plItems) {
      rowNo += 1
      const itemName = (row.itemName ?? "").trim()
      const target = (row.targetValue ?? "").trim()
      const upper = (row.upperTolerance ?? "").trim()
      const lower = (row.lowerTolerance ?? "").trim()
      if (!itemName) {
        const hasAny = `${row.itemName ?? ""}${row.itemType ?? ""}${row.standardDesc ?? ""}${target}${upper}${lower}${row.unit ?? ""}`.trim().length > 0
        if (hasAny) {
          setError(`第 ${rowNo} 行检验项名称 itemName 必填`)
          return
        }
        continue
      }
      if (target && !Number.isFinite(Number(target))) {
        setError(`检验项「${itemName}」目标值必须为数字`)
        return
      }
      if (upper && !Number.isFinite(Number(upper))) {
        setError(`检验项「${itemName}」上公差必须为数字`)
        return
      }
      if (lower && !Number.isFinite(Number(lower))) {
        setError(`检验项「${itemName}」下公差必须为数字`)
        return
      }
      items.push({
        itemName,
        itemType: (row.itemType ?? "").trim() || undefined,
        standardDesc: (row.standardDesc ?? "").trim() || undefined,
        targetValue: target || undefined,
        upperTolerance: upper || undefined,
        lowerTolerance: lower || undefined,
        unit: (row.unit ?? "").trim() || undefined,
        criticalFlag: (row.criticalFlag ?? "N") || undefined,
      })
    }
    if (items.length === 0) {
      setError("至少填写一条检验项（itemName 必填）")
      return
    }
    setPlLoading(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        inspectionType: plForm.type,
        planName: plForm.name.trim(),
        samplingType: plForm.sampl.trim() || undefined,
        sampleQty: plForm.qty.trim() || undefined,
        planVersion: plForm.version.trim() || undefined,
        productId: plForm.productId.trim() || undefined,
        facilityId: plForm.facId.trim() || undefined,
        aqlCode: plForm.aql.trim() || undefined,
        remarks: plForm.remarks.trim() || undefined,
        items,
      }
      await saveQcPlan(payload as never)
      setPlDetail(null)
      setPlList(null)
      await loadPlans()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlLoading(false)
    }
  }, [plForm, plItems, loadPlans])

  const changePlanStatus = useCallback(async (planId: string | number, action: string) => {
    setPlLoading(true)
    setError(null)
    try {
      if (action === "activate") {
        await activateQcPlan(planId)
      } else {
        await disableQcPlan(planId)
      }
      setPlList(null)
      await loadPlans()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlLoading(false)
    }
  }, [loadPlans])

  const addPlItem = useCallback(() => {
    setPlItems([
      ...plItems,
      {
        itemName: "",
        itemType: "",
        standardDesc: "",
        targetValue: "",
        upperTolerance: "",
        lowerTolerance: "",
        unit: "",
        criticalFlag: "N",
      },
    ])
  }, [plItems])

  const updatePlItem = useCallback((index: number, field: string, value: string) => {
    setPlItems(plItems.map((row, i) => (i === index ? { ...row, [field]: value } : row)))
  }, [plItems])

  const removePlItem = useCallback((index: number) => {
    setPlItems(plItems.filter((row, i) => i !== index))
  }, [plItems])

  const movePlItem = useCallback((index: number, offset: number) => {
    const target = index + offset
    if (target < 0 || target >= plItems.length) return
    const next = [...plItems]
    const swap = next[index]
    next[index] = next[target]
    next[target] = swap
    setPlItems(next)
  }, [plItems])

  const loadOrders = useCallback(async () => {
    setOrLoading(true)
    setError(null)
    try {
      setOrList(await listQcOrders({
        statusId: orStatusId || undefined,
        inspectionType: orInspectionType || undefined,
        facilityId: orFacility.trim() || undefined,
        productId: orProduct.trim() || undefined,
        limit: 100,
      }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [orStatusId, orInspectionType, orFacility, orProduct])

  const openOrder = useCallback(async (inspectionId: string | number) => {
    setOrLoading(true)
    setError(null)
    try {
      setOrDetailId(String(inspectionId))
      setOrDetail(await getQcOrder(inspectionId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [])

  const submitOrderCreate = useCallback(async () => {
    if (!orCreate.productId.trim()) {
      setError("产品 ID（productId）必填")
      return
    }
    setOrLoading(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        inspectionType: orCreate.type,
        productId: orCreate.productId.trim(),
        sourceQty: orCreate.sourceQty.trim() || undefined,
        planId: orCreate.planId.trim() || undefined,
        facilityId: orCreate.facId.trim() || undefined,
        lotId: orCreate.lotId.trim() || undefined,
        plannedDate: orCreate.plannedDate.trim() || undefined,
        remarks: orCreate.remarks.trim() || undefined,
      }
      await createQcOrder(payload as never)
      setOrList(null)
      await loadOrders()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [orCreate, loadOrders])

  const startOrder = useCallback(async (inspectionId: string | number) => {
    setOrLoading(true)
    setError(null)
    try {
      await startQcOrder(inspectionId)
      setOrDetail(await getQcOrder(inspectionId))
      setOrList(null)
      await loadOrders()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [loadOrders])

  const cancelOrder = useCallback(async (inspectionId: string | number) => {
    setOrLoading(true)
    setError(null)
    try {
      await cancelQcOrder(inspectionId, orCancelRemarks.trim() || undefined)
      setOrDetail(await getQcOrder(inspectionId))
      setOrList(null)
      await loadOrders()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [orCancelRemarks, loadOrders])

  const submitOrderResult = useCallback(async (inspectionId: string | number) => {
    const records = parseOrderRecords(orResultText)
    if (records.length === 0) {
      setError("请填写至少一行检验记录（名称|判定|不合格数|实测值|缺陷代码|备注）")
      return
    }
    setOrLoading(true)
    setError(null)
    try {
      await submitQcOrderResult(inspectionId, {
        records,
        completed: orCompleted,
        remarks: orResultRemarks.trim() || undefined,
      })
      setOrDetail(await getQcOrder(inspectionId))
      setOrList(null)
      await loadOrders()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOrLoading(false)
    }
  }, [orResultText, orCompleted, orResultRemarks, loadOrders])

  const loadDpList = useCallback(async (overrides?: {
    statusId?: string
    dispositionType?: string
    inspectionId?: string
    dateFrom?: string
    dateTo?: string
    limit?: string
  }) => {
    const statusId = overrides?.statusId ?? dpFilterStatus
    const dispositionType = overrides?.dispositionType ?? dpFilterType
    const inspectionId = overrides?.inspectionId ?? dpFilterInspection
    const dateFrom = overrides?.dateFrom ?? dpFilterDateFrom
    const dateTo = overrides?.dateTo ?? dpFilterDateTo
    const limit = overrides?.limit ?? dpFilterLimit
    setDpLoading(true)
    setError(null)
    try {
      setDpList(
        await listQcDispositions({
          statusId: statusId || undefined,
          dispositionType: dispositionType || undefined,
          inspectionId: inspectionId.trim() || undefined,
          dateFrom: dateFrom.trim() || undefined,
          dateTo: dateTo.trim() || undefined,
          limit: Number.parseInt(limit, 10) || undefined,
        })
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDpLoading(false)
    }
  }, [dpFilterStatus, dpFilterType, dpFilterInspection, dpFilterDateFrom, dpFilterDateTo, dpFilterLimit])

  const loadDpDetail = useCallback(async (inspectionId: string | number) => {
    setDpLoading(true)
    setError(null)
    try {
      setDpDetail(await getQcOrder(inspectionId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDpLoading(false)
    }
  }, [])

  const createDisp = useCallback(async (inspectionId: string | number) => {
    setDpLoading(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        dispositionType: dpForm.dispositionType,
        qtyConceded: dpForm.qtyConceded.trim() || undefined,
        qtyToRework: dpForm.qtyToRework.trim() || undefined,
        qtyToReturn: dpForm.qtyToReturn.trim() || undefined,
        qtyScrapped: dpForm.qtyScrapped.trim() || undefined,
        reason: dpForm.reason.trim() || undefined,
        remarks: dpForm.remarks.trim() || undefined,
      }
      await createQcDisposition(inspectionId, payload as never)
      setDpDetail(await getQcOrder(inspectionId))
      await loadDpList()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDpLoading(false)
    }
  }, [dpForm, loadDpList])

  const decideDisp = useCallback(async (dispositionId: string | number, decision: string) => {
    setDpLoading(true)
    setError(null)
    try {
      await decideQcDisposition(dispositionId, decision, dpDecideRemarks.trim() || undefined)
      await loadDpList()
      if (dpInspectionId.trim()) {
        setDpDetail(await getQcOrder(dpInspectionId.trim()))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDpLoading(false)
    }
  }, [dpInspectionId, dpDecideRemarks, loadDpList])

  const executeDisp = useCallback(async (dispositionId: string | number) => {
    setDpLoading(true)
    setError(null)
    try {
      await executeQcDisposition(dispositionId, dpRework.trim() || undefined)
      await loadDpList()
      if (dpInspectionId.trim()) {
        setDpDetail(await getQcOrder(dpInspectionId.trim()))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDpLoading(false)
    }
  }, [dpInspectionId, dpRework, loadDpList])

  const loadStats = useCallback(async () => {
    setStLoading(true)
    setError(null)
    try {
      if (stView === "all") {
        setStCheck(await getQcCheckSheet({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
        }))
        setStPareto(await getQcPareto({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          strataBy: stStrataBy.trim() || undefined,
          topN: Number.parseInt(stTopN, 10) || undefined,
        }))
        setStStratify(await getQcStratify({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          strataBy: stStrataBy.trim() || undefined,
        }))
        setStHistogram(await getQcHistogram({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          itemName: stItemName.trim() || undefined,
        }))
      } else if (stView === "check-sheet") {
        setStCheck(await getQcCheckSheet({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
        }))
      } else if (stView === "pareto") {
        setStPareto(await getQcPareto({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          strataBy: stStrataBy.trim() || undefined,
          topN: Number.parseInt(stTopN, 10) || undefined,
        }))
      } else if (stView === "stratify") {
        setStStratify(await getQcStratify({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          strataBy: stStrataBy.trim() || undefined,
        }))
      } else {
        setStHistogram(await getQcHistogram({
          inspectionType: stInspectionType || undefined,
          facilityId: stFacility.trim() || undefined,
          dateFrom: stDateFrom || undefined,
          dateTo: stDateTo || undefined,
          itemName: stItemName.trim() || undefined,
        }))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setStLoading(false)
    }
  }, [stView, stInspectionType, stFacility, stDateFrom, stDateTo, stStrataBy, stTopN, stItemName])

  useEffect(() => {
    if (tab === "charts" && chartData === null && !chartLoading) {
      void loadChart()
    }
  }, [tab, chartData, chartLoading, loadChart])

  useEffect(() => {
    if (tab === "capability" && capData === null && !capLoading) {
      void loadCap()
    }
  }, [tab, capData, capLoading, loadCap])

  useEffect(() => {
    if (tab === "aql" && aqlData === null && !aqlLoading) {
      void loadAql()
    }
  }, [tab, aqlData, aqlLoading, loadAql])

  useEffect(() => {
    if (tab === "plens" && plList === null && !plLoading) {
      void loadPlans()
    }
    if (tab === "orders" && orList === null && !orLoading) {
      void loadOrders()
    }
    if (tab === "disps" && dpList === null && !dpLoading) {
      void loadDpList()
    }
  }, [tab, plList, plLoading, orList, orLoading, dpList, dpLoading, loadPlans, loadOrders, loadDpList])

  return (
    <div className="space-y-4">
      <Container className="divide-y divide-ui-border-base p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <Heading level="h2">QC 质量分析</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              SPC 控制图 / 过程能力 Cp Cpk / AQL 批次判定与严格度转移
            </Text>
          </div>
        </div>

        <div className="flex gap-1 px-6 pt-3">
          {TABS.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`rounded-md px-3 py-1.5 text-sm ${
                tab === item.key
                  ? "bg-ui-bg-interactive text-ui-fg-on-color"
                  : "text-ui-fg-subtle hover:bg-ui-bg-subtle"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="px-6 py-3">
            <Alert variant="error" dismissible>
              {error}
            </Alert>
          </div>
        )}
      </Container>

      {tab === "charts" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                图表类型
                <select
                  className={`${inputClass} w-64`}
                  value={chartType}
                  onChange={(e) => {
                    setChartType(e.target.value)
                    setChartData(null)
                  }}
                >
                  {Object.entries(QC_CHART_TYPE_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select
                  className={`${inputClass} w-32`}
                  value={chartInspectionType}
                  onChange={(e) => {
                    setChartInspectionType(e.target.value)
                    setChartData(null)
                  }}
                >
                  <option value="">全部</option>
                  {INSPECTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {INSPECTION_TYPE_LABEL[type] ?? type}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂/车间（facilityId）
                <input
                  className={`${inputClass} w-40`}
                  value={chartFacility}
                  placeholder="留空=全部"
                  onChange={(e) => setChartFacility(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验项（itemName）
                <input
                  className={`${inputClass} w-32`}
                  value={chartItemName}
                  placeholder="如 Size"
                  onChange={(e) => setChartItemName(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                起始日
                <input
                  className={`${inputClass} w-32`}
                  value={chartDateFrom}
                  placeholder="yyyy-MM-dd"
                  onChange={(e) => setChartDateFrom(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                截止日
                <input
                  className={`${inputClass} w-32`}
                  value={chartDateTo}
                  placeholder="yyyy-MM-dd"
                  onChange={(e) => setChartDateTo(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                子组容量 n
                <select
                  className={`${inputClass} w-24`}
                  value={chartSubgroup}
                  onChange={(e) => {
                    setChartSubgroup(e.target.value)
                    setChartData(null)
                  }}
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  setChartData(null)
                  void loadChart()
                }}
              >
                计算
              </Button>
            </div>

            {chartLoading && !chartData && <Skeleton className="h-24 w-full" />}
            {chartData && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="图表" value={chartData.chartType} />
                  <StatCell label="子组/批次组数" value={String(chartData.groupCount)} />
                  <StatCell label="中心线 CL" value={formatMetric(chartData.center)} />
                  <StatCell label="UCL" value={formatMetric(chartData.ucl)} />
                  <StatCell label="LCL" value={formatMetric(chartData.lcl)} />
                  <StatCell
                    label="判异点数"
                    value={String((chartData.violations ?? []).length)}
                  />
                  {chartData.sigmaEstimate !== undefined && chartData.sigmaEstimate !== null && (
                    <StatCell
                      label={`σ 估计（${chartData.sigmaEstimateSource ?? "-"}）`}
                      value={formatMetric(chartData.sigmaEstimate)}
                    />
                  )}
                  {chartData.sigma !== undefined && chartData.sigma !== null && (
                    <StatCell label="σ" value={formatMetric(chartData.sigma)} />
                  )}
                  {chartData.nBar !== undefined && chartData.nBar !== null && (
                    <StatCell label="平均批量 n̄" value={formatMetric(chartData.nBar)} />
                  )}
                  {chartData.ranges && chartData.rCenter !== undefined && (
                    <StatCell
                      label={`极差/标准差图 中心=${formatMetric(chartData.rCenter)} UCL=${formatMetric(chartData.rUcl)} LCL=${formatMetric(chartData.rLcl)}`}
                      value={`${(chartData.ranges ?? []).length} 点`}
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    主控制图（超限点标红；x 轴为子组/批次序号）
                  </Text>
                  <div className="overflow-x-auto">
                    <div className="flex items-end gap-1" style={{ minHeight: "120px" }}>
                      {(chartData.points ?? []).map((value, index) => {
                        const span = chartData.ucl - chartData.lcl || 1
                        const heightPct = ((value - chartData.lcl) / span) * 100
                        const outOf = value > chartData.ucl || value < chartData.lcl
                        const vio = (chartData.violations ?? []).filter(
                          (v) => v.index === index || v.index === index + 1
                        )
                        const bad = outOf || vio.length > 0
                        return (
                          <div
                            key={index}
                            className="flex w-10 shrink-0 flex-col items-center justify-end"
                            title={`#${index + 1} 值=${formatMetric(value)}${vio.length > 0 ? ` 规则=${vio.map((v) => v.rules.join(",")).join(";")}` : ""}`}
                          >
                            <div
                              className={`w-6 rounded-t ${bad ? "bg-ui-bg-error" : "bg-ui-bg-success"}`}
                              style={{ height: `${Math.max(2, heightPct)}px` }}
                            />
                            <span className="mt-1 text-[10px] text-ui-fg-subtle">
                              {index + 1}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <Text size="small" className="text-ui-fg-subtle">
                    UCL={formatMetric(chartData.ucl)} / CL={formatMetric(chartData.center)} /
                    LCL={formatMetric(chartData.lcl)}
                    {chartData.sampleCount !== undefined && chartData.sampleCount !== null
                      ? `；样本数=${chartData.sampleCount}`
                      : ""}
                    {chartData.subgroupSize !== undefined && chartData.subgroupSize !== null
                      ? `；子组容量=${chartData.subgroupSize}`
                      : ""}
                    {chartData.totalFailQty !== undefined && chartData.totalFailQty !== null
                      ? `；累计不合格数=${chartData.totalFailQty}`
                      : ""}
                    {chartData.totalInspectedQty !== undefined && chartData.totalInspectedQty !== null
                      ? `；累计检验数=${chartData.totalInspectedQty}`
                      : ""}
                  </Text>
                </div>

                {chartData.ranges && chartData.ranges.length > 0 && (
                  <div className="space-y-2">
                    <Text size="base" className="font-medium">
                      R / S 图（子组极差 / 子组标准差；中心={formatMetric(chartData.rCenter)}，
                      UCL={formatMetric(chartData.rUcl)}，LCL={formatMetric(chartData.rLcl)}）
                    </Text>
                    <div className="overflow-x-auto">
                      <div className="flex items-end gap-1" style={{ minHeight: "100px" }}>
                        {chartData.ranges.map((value, index) => {
                          const rUcl = chartData.rUcl ?? 1
                          const rLcl = chartData.rLcl ?? 0
                          const span = rUcl - rLcl || 1
                          const heightPct = ((value - rLcl) / span) * 100
                          const outOf = value > rUcl || value < rLcl
                          return (
                            <div
                              key={index}
                              className="flex w-10 shrink-0 flex-col items-center justify-end"
                              title={`#${index + 1} 值=${formatMetric(value)}`}
                            >
                              <div
                                className={`w-6 rounded-t ${outOf ? "bg-ui-bg-error" : "bg-ui-bg-success"}`}
                                style={{ height: `${Math.max(2, heightPct)}px` }}
                              />
                              <span className="mt-1 text-[10px] text-ui-fg-subtle">
                                {index + 1}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {(chartData.violations ?? []).length > 0 && (
                  <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                    <Text size="base" className="font-medium">
                      判异结果（SPC 判异规则 1/2/3/5）
                    </Text>
                    <div className="flex flex-wrap gap-2">
                      {(chartData.violations ?? []).map((v) => (
                        <span
                          key={v.index}
                          className="inline-flex items-center gap-1.5 rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-1 text-xs"
                        >
                          <span className="font-semibold">#{v.index}</span>
                          <span className="text-ui-fg-error">
                            {(v.rules ?? [])
                              .map((rule) => QC_VIOLATION_RULE_LABEL[rule] ?? rule)
                              .join("；")}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    判异规则说明
                  </Text>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(QC_VIOLATION_RULE_LABEL).map(([key, label]) => (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1.5 rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-1 text-xs"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    控制图数据点
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>序号</Table.HeaderCell>
                        <Table.HeaderCell>主图点值</Table.HeaderCell>
                        <Table.HeaderCell>R / S 图值</Table.HeaderCell>
                        <Table.HeaderCell>判异规则</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {(chartData.points ?? []).map((value, index) => {
                        const vio = (chartData.violations ?? []).filter(
                          (v) => v.index === index || v.index === index + 1
                        )
                        const rValue =
                          chartData.ranges && chartData.ranges.length > index
                            ? formatMetric(chartData.ranges[index])
                            : "-"
                        return (
                          <Table.Row key={index}>
                            <Table.Cell>{index + 1}</Table.Cell>
                            <Table.Cell>{formatMetric(value)}</Table.Cell>
                            <Table.Cell>{rValue}</Table.Cell>
                            <Table.Cell className="text-xs text-ui-fg-error">
                              {vio.length > 0
                                ? vio.map((v) => v.rules.join(",")).join(";")
                                : "-"}
                            </Table.Cell>
                          </Table.Row>
                        )
                      })}
                    </Table.Body>
                  </Table>
                </div>
              </div>
            )}
            {!chartLoading && !chartData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「计算」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "capability" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                规格上限 USL
                <input
                  className={`${inputClass} w-32`}
                  value={capUsl}
                  placeholder="如 15"
                  onChange={(e) => setCapUsl(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                规格下限 LSL
                <input
                  className={`${inputClass} w-32`}
                  value={capLsl}
                  placeholder="如 5"
                  onChange={(e) => setCapLsl(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验项（itemName）
                <input
                  className={`${inputClass} w-32`}
                  value={capItemName}
                  placeholder="如 Size"
                  onChange={(e) => setCapItemName(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                子组容量 n
                <select
                  className={`${inputClass} w-24`}
                  value={capSubgroup}
                  onChange={(e) => {
                    setCapSubgroup(e.target.value)
                    setCapData(null)
                  }}
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  setCapData(null)
                  void loadCap()
                }}
              >
                计算
              </Button>
            </div>

            {capLoading && !capData && <Skeleton className="h-24 w-full" />}
            {capData && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="样本数 n" value={String(capData.n)} />
                  <StatCell label="总均值" value={formatMetric(capData.mean)} />
                  <StatCell label="平均极差 R̄" value={formatMetric(capData.rBar)} />
                  <StatCell label="组内 σ（WITHIN）" value={formatMetric(capData.sigmaWithin)} />
                  <StatCell label="总 σ（OVERALL）" value={formatMetric(capData.sigmaOverall)} />
                  <StatCell label="选用 σ" value={capData.sigmaUsedForCap ?? "-"} />
                  <StatCell label="超出规格数" value={formatQty(capData.outOfSpecCount)} />
                  <StatCell label="超出规格占比" value={formatQty(capData.outOfSpecPercents)} />
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    短期过程能力（组内 σ）与长期过程性能（总 σ）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>指标</Table.HeaderCell>
                        <Table.HeaderCell>值</Table.HeaderCell>
                        <Table.HeaderCell>含义</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      <Table.Row>
                        <Table.Cell>Cp</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cp)}</Table.Cell>
                        <Table.Cell>组内 σ 规格跨度能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpk</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpk)}</Table.Cell>
                        <Table.Cell>组内 σ 偏向能力（min(Cpu,Cpl)）</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpu</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpu)}</Table.Cell>
                        <Table.Cell>上限能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpl</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpl)}</Table.Cell>
                        <Table.Cell>下限能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Pp</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Pp)}</Table.Cell>
                        <Table.Cell>总 σ 规格跨度性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppk</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppk)}</Table.Cell>
                        <Table.Cell>总 σ 偏向性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppu</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppu)}</Table.Cell>
                        <Table.Cell>上限性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppl</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppl)}</Table.Cell>
                        <Table.Cell>下限性能</Table.Cell>
                      </Table.Row>
                    </Table.Body>
                  </Table>
                </div>

                <Text size="small" className="text-ui-fg-subtle">
                  USL={formatMetric(capData.usl)} / LSL={formatMetric(capData.lsl)}；检验项=
                  {capData.itemName ?? "-"}；标准={capData.standard ?? "-"}；子组数=
                  {capData.groupCount ?? "-"}；子组容量={capData.subgroupSize ?? "-"}
                </Text>
              </div>
            )}
            {!capLoading && !capData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「计算」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "judge" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select
                  className={`${inputClass} w-32`}
                  value={jdInspectionType}
                  onChange={(e) => setJdInspectionType(e.target.value)}
                >
                  {INSPECTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {INSPECTION_TYPE_LABEL[type] ?? type}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                产品 ID（必填）
                <input
                  className={`${inputClass} w-40`}
                  value={jdProduct}
                  placeholder="productId"
                  onChange={(e) => setJdProduct(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂/车间（facilityId）
                <input
                  className={`${inputClass} w-32`}
                  value={jdFacility}
                  placeholder="可空"
                  onChange={(e) => setJdFacility(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                AQL
                <select
                  className={`${inputClass} w-24`}
                  value={jdAql}
                  onChange={(e) => setJdAql(e.target.value)}
                >
                  {AQL_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                批量 lotSize
                <input
                  className={`${inputClass} w-28`}
                  value={jdLotSize}
                  onChange={(e) => setJdLotSize(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                不合格数 defectQty
                <input
                  className={`${inputClass} w-28`}
                  value={jdDefectQty}
                  onChange={(e) => setJdDefectQty(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                批次号 lotId（可选）
                <input
                  className={`${inputClass} w-32`}
                  value={jdRemarks}
                  placeholder="备注/批次"
                  onChange={(e) => setJdRemarks(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                <Switch
                  size="small"
                  checked={jdAproveReduced}
                  onCheckedChange={(checked: boolean) => setJdAproveReduced(checked)}
                />
                负责部门批准转放宽
              </label>
              <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                <Switch
                  size="small"
                  checked={jdRestart}
                  onCheckedChange={(checked: boolean) => setJdRestart(checked)}
                />
                暂停检验后从加严重启
              </label>
              <Button variant="secondary" size="small" onClick={loadJudge}>
                执行判定
              </Button>
              <Button variant="secondary" size="small" onClick={loadJudgeList}>
                查判定记录
              </Button>
            </div>

            {jdLoading && <Skeleton className="h-24 w-full" />}

            {jdResult && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading level="h3">批次判定结果</Heading>
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-1 text-xs ${
                      jdResult.accepted
                        ? "bg-ui-bg-success text-ui-fg-on-color"
                        : "bg-ui-bg-error text-ui-fg-on-color"
                    }`}
                  >
                    {jdResult.accepted ? "接收批（ACCEPT）" : "不接收批（REJECT）"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="样品量字码" value={jdResult.judgement?.sampleSizeCode ?? "-"} />
                  <StatCell label="样本量 sampleQty" value={formatQty(jdResult.judgement?.sampleQty)} />
                  <StatCell label="Ac" value={formatQty(jdResult.judgement?.ac)} />
                  <StatCell label="Re" value={formatQty(jdResult.judgement?.re)} />
                  <StatCell label="判定等级 severity" value={jdResult.judgement?.severity ?? "-"} />
                  <StatCell label="下一严格度" value={jdResult.judgement?.nextSeverity ?? "-"} />
                  <StatCell label="转移得分" value={formatQty(jdResult.judgement?.tronsferScore)} />
                  <StatCell
                    label="当前严格度（状态回放）"
                    value={jdResult.state?.severity ?? "-"}
                  />
                  <StatCell
                    label="状态转移得分"
                    value={formatQty(jdResult.state?.tronsferScore)}
                  />
                  <StatCell
                    label="5 批窗口不接收"
                    value={`${jdResult.state?.rejectsInWindow5 ?? "-"} / ${jdResult.state?.window5Size ?? "-"}`}
                  />
                  <StatCell
                    label="加严连续接收/不接收"
                    value={`${jdResult.state?.tightAccepts ?? "-"} / ${jdResult.state?.tightRejects ?? "-"}`}
                  />
                  <StatCell
                    label="可转放宽"
                    value={
                      jdResult.state?.redusedReady !== undefined
                        ? jdResult.state.redusedReady
                          ? "是"
                          : "否"
                        : "-"
                    }
                  />
                </div>

                <div className="space-y-1 rounded-md border border-ui-border-base px-4 py-3">
                  <Text size="small" className="text-ui-fg-subtle">
                    转移/判定原因
                  </Text>
                  <Text size="base">{jdResult.reason ?? "-"}</Text>
                  <Text size="small" className="text-ui-fg-subtle">
                    判定单号 {jdResult.judgement?.judgeNo ?? jdResult.judgement?.judgeId ?? "-"}
                    {" "}判定时间 {formatDateTime(jdResult.judgement?.judgedTs)} 判定人{" "}
                    {jdResult.judgement?.judgedBy ?? "-"} 严格度窗口批数{" "}
                    {jdResult.state?.judgedLots ?? "-"}
                  </Text>
                </div>
              </div>
            )}

            {jdList && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Text size="base" className="font-medium">
                    判定记录回放（{jdList.productId} / AQL {jdList.aql} / {jdList.inspectionType}）
                  </Text>
                  <span className="text-xs text-ui-fg-subtle">
                    共 {jdList.total} 批；当前严格度={jdList.state?.severity ?? "-"}；转移得分=
                    {formatQty(jdList.state?.tronsferScore)}
                  </span>
                </div>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>判定单号</Table.HeaderCell>
                      <Table.HeaderCell>批量</Table.HeaderCell>
                      <Table.HeaderCell>样本量</Table.HeaderCell>
                      <Table.HeaderCell>Ac/Re</Table.HeaderCell>
                      <Table.HeaderCell>不合格数</Table.HeaderCell>
                      <Table.HeaderCell>判定</Table.HeaderCell>
                      <Table.HeaderCell>严格度</Table.HeaderCell>
                      <Table.HeaderCell>下一严格度</Table.HeaderCell>
                      <Table.HeaderCell>转移得分</Table.HeaderCell>
                      <Table.HeaderCell>原因</Table.HeaderCell>
                      <Table.HeaderCell>判定时间</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {(jdList.judments ?? []).map((row) => (
                      <Table.Row key={row.judgeId}>
                        <Table.Cell className="font-mono text-xs">
                          {row.judgeNo ?? row.judgeId}
                        </Table.Cell>
                        <Table.Cell>{formatQty(row.lotSize)}</Table.Cell>
                        <Table.Cell>
                          {row.sampleSizeCode ?? "-"}/{formatQty(row.sampleQty)}
                        </Table.Cell>
                        <Table.Cell>
                          {formatQty(row.ac)}/{formatQty(row.re)}
                        </Table.Cell>
                        <Table.Cell>{formatQty(row.defectQty)}</Table.Cell>
                        <Table.Cell>
                          {row.verdict === "ACCEPT" ? "接收" : row.verdict === "REJECT" ? "不接收" : row.verdict ?? "-"}
                        </Table.Cell>
                        <Table.Cell>{row.severity ?? "-"}</Table.Cell>
                        <Table.Cell>{row.nextSeverity ?? "-"}</Table.Cell>
                        <Table.Cell>{formatQty(row.tronsferScore)}</Table.Cell>
                        <Table.Cell className="max-w-64 truncate text-xs" title={row.reason ?? ""}>
                          {row.reason ?? "-"}
                        </Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(row.judgedTs)}</Table.Cell>
                      </Table.Row>
                    ))}
                    {(jdList.judments ?? []).length === 0 && (
                      <Table.Row>
                        <td colSpan={11} className="px-4 py-3 text-sm text-ui-fg-subtle">
                          暂无判定记录
                        </td>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table>
              </div>
            )}
            {!jdLoading && !jdResult && !jdList && (
              <Text size="small" className="text-ui-fg-subtle">
                填产品 ID + AQL + 批量 + 不合格数后点击「执行判定」（应用 AQL 加严/放宽转移规则）。
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "aql" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                批量 lotSize
                <input
                  className={`${inputClass} w-32`}
                  value={aqlLotSize}
                  onChange={(e) => setAqlLotSize(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                AQL
                <select
                  className={`${inputClass} w-24`}
                  value={aqlValue}
                  onChange={(e) => setAqlValue(e.target.value)}
                >
                  {AQL_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验严格度
                <select
                  className={`${inputClass} w-32`}
                  value={aqlSeverity}
                  onChange={(e) => setAqlSeverity(e.target.value)}
                >
                  {Object.entries(AQL_SEVERITY_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  setAqlData(null)
                  void loadAql()
                }}
              >
                查表
              </Button>
            </div>

            {aqlLoading && !aqlData && <Skeleton className="h-24 w-full" />}
            {aqlData && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="批量" value={formatQty(aqlData.lotSize)} />
                  <StatCell label="AQL" value={String(aqlData.aql)} />
                  <StatCell label="严格度" value={aqlData.severity ?? "-"} />
                  <StatCell label="样品量字码" value={aqlData.plan?.sampleSizeCode ?? "-"} />
                  <StatCell label="样本量" value={formatQty(aqlData.plan?.sampleQty)} />
                  <StatCell
                    label="Ac / Re"
                    value={`${aqlData.plan?.ac ?? "-"} / ${aqlData.plan?.re ?? "-"}`}
                  />
                </div>
                <Text size="small" className="text-ui-fg-subtle">
                  标准={aqlData.standard ?? "-"}；批量区间上限={formatQty(aqlData.plan?.lotMax)}
                </Text>
              </div>
            )}
            {!aqlLoading && !aqlData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「查表」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "plens" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select className={`${inputClass} w-32`} value={plFilterType} onChange={(e) => setPlFilterType(e.target.value)}>
                  <option value="">全部</option>
                  {INSPECTION_TYPES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                状态
                <select className={`${inputClass} w-36`} value={plFilterStatus} onChange={(e) => setPlFilterStatus(e.target.value)}>
                  <option value="">全部</option>
                  <option value="QC_PLAN_DRAFT">草稿 DRAFT</option>
                  <option value="QC_PLAN_ACTIVE">启用 ACTIVE</option>
                  <option value="QC_PLAN_DISABLED">停用 DISABLED</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                方案名称
                <input className={`${inputClass} w-48`} value={plFilterName} onChange={(e) => setPlFilterName(e.target.value)} />
              </label>
              <Button variant="secondary" size="small" onClick={() => { setPlList(null); void loadPlans() }}>查方案库</Button>
            </div>

            {plLoading && <Skeleton className="h-24 w-full" />}
            {plList && (
              <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <table className="w-full text-left text-sm">
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">ID</th>
                      <th className="px-3 py-2">名称</th>
                      <th className="px-3 py-2">类型</th>
                      <th className="px-3 py-2">产品</th>
                      <th className="px-3 py-2">抽样 / 样本量</th>
                      <th className="px-3 py-2">版本</th>
                      <th className="px-3 py-2">状态</th>
                      <th className="px-3 py-2">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plList.items.map((plan) => (
                      <tr key={String(plan.planId)} className="border-t border-ui-border-base">
                        <td className="px-3 py-2 font-mono text-xs">{plan.planId}</td>
                        <td className="px-3 py-2">{plan.planName}</td>
                        <td className="px-3 py-2">{plan.inspectionType}</td>
                        <td className="px-3 py-2 text-xs">{plan.productId ?? "-"}</td>
                        <td className="px-3 py-2 text-xs">{plan.samplingType} / {formatQty(plan.sampleQty)}</td>
                        <td className="px-3 py-2">{plan.planVersion}</td>
                        <td className="px-3 py-2 text-xs">{plan.statusId}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void openPlan(plan.planId)}>详情</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void loadRevisions(plan.planId)}>版本</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void changePlanStatus(plan.planId, "activate")}>启用</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void changePlanStatus(plan.planId, "disable")}>停用</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {plList.items.length === 0 && (
                      <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={8}>暂无方案</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <Heading level="h3">新建方案</Heading>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select className={`${inputClass} w-28`} value={plForm.type} onChange={(e) => setPlForm({ ...plForm, type: e.target.value })}>
                  {INSPECTION_TYPES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                方案名称 planName
                <input className={`${inputClass} w-48`} value={plForm.name} onChange={(e) => setPlForm({ ...plForm, name: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                抽样方式 samlingType
                <select className={`${inputClass} w-32`} value={plForm.sampl} onChange={(e) => setPlForm({ ...plForm, sampl: e.target.value })}>
                  <option value="FULL">FULL 全检</option>
                  <option value="FIXED">FIXED 固定样本</option>
                  <option value="GB2828_II">GB2828_II 抽检</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                样本量 sampleQty
                <input className={`${inputClass} w-20`} value={plForm.qty} onChange={(e) => setPlForm({ ...plForm, qty: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                版本 planVersion
                <input className={`${inputClass} w-20`} value={plForm.version} onChange={(e) => setPlForm({ ...plForm, version: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                产品 productId
                <input className={`${inputClass} w-32`} value={plForm.productId} onChange={(e) => setPlForm({ ...plForm, productId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂 facilityId
                <input className={`${inputClass} w-32`} value={plForm.facId} onChange={(e) => setPlForm({ ...plForm, facId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                AQL 代码
                <input className={`${inputClass} w-24`} value={plForm.aql} onChange={(e) => setPlForm({ ...plForm, aql: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                备注
                <input className={`${inputClass} w-48`} value={plForm.remarks} onChange={(e) => setPlForm({ ...plForm, remarks: e.target.value })} />
              </label>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Text size="base" className="font-medium">检验项（逐行编辑，名称必填；数字项校验）</Text>
                <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void addPlItem()}>+ 添加检验项</button>
                <Text size="small" className="text-ui-fg-subtle">
                  已填 {plItems.filter((row) => (row.itemName ?? "").trim().length > 0).length} / 共 {plItems.length} 行；关键项 {plItems.filter((row) => row.criticalFlag === "Y").length} 项；含公差 {plItems.filter((row) => `${(row.upperTolerance ?? "").trim()}${(row.lowerTolerance ?? "").trim()}`.length > 0).length} 项
                </Text>
              </div>
              {plItems.map((row, index) => {
                const hasAny = `${row.itemName ?? ""}${row.itemType ?? ""}${row.standardDesc ?? ""}${row.targetValue ?? ""}${row.upperTolerance ?? ""}${row.lowerTolerance ?? ""}${row.unit ?? ""}`.trim().length > 0
                const missingName = !(row.itemName ?? "").trim()
                const invalidRow = missingName && hasAny
                const allBlank = missingName && !hasAny
                return (
                  <div
                    key={index}
                    className={`rounded-md border px-2 py-2 space-y-1 ${invalidRow ? "border-ui-border-error" : allBlank ? "border-ui-border-faint" : "border-ui-border-base"}`}
                  >
                    <div className="flex flex-wrap items-end gap-1">
                      <span className="inline-block w-6 shrink-0 pb-1 text-xs font-mono text-ui-fg-subtle">#{index + 1}</span>
                      {row.criticalFlag === "Y" && (
                        <span className="inline-block shrink-0 rounded bg-ui-bg-error px-1 text-xs text-ui-fg-on-color">关键</span>
                      )}
                      <input className={`${inputClass} w-36`} placeholder="检验项名称*" value={row.itemName} onChange={(e) => void updatePlItem(index, "itemName", e.target.value)} />
                      <input className={`${inputClass} w-20`} placeholder="类型" value={row.itemType} onChange={(e) => void updatePlItem(index, "itemType", e.target.value)} />
                      <input className={`${inputClass} w-36`} placeholder="标准描述" value={row.standardDesc} onChange={(e) => void updatePlItem(index, "standardDesc", e.target.value)} />
                      <input className={`${inputClass} w-16`} placeholder="目标值" inputMode="decimal" value={row.targetValue} onChange={(e) => void updatePlItem(index, "targetValue", e.target.value)} />
                      <input className={`${inputClass} w-16`} placeholder="上公差" inputMode="decimal" value={row.upperTolerance} onChange={(e) => void updatePlItem(index, "upperTolerance", e.target.value)} />
                      <input className={`${inputClass} w-16`} placeholder="下公差" inputMode="decimal" value={row.lowerTolerance} onChange={(e) => void updatePlItem(index, "lowerTolerance", e.target.value)} />
                      <input className={`${inputClass} w-14`} placeholder="单位" value={row.unit} onChange={(e) => void updatePlItem(index, "unit", e.target.value)} />
                      <select className={`${inputClass} w-20`} value={row.criticalFlag} onChange={(e) => void updatePlItem(index, "criticalFlag", e.target.value)}>
                        <option value="N">一般 N</option>
                        <option value="Y">关键 Y</option>
                      </select>
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" disabled={index === 0} onClick={() => void movePlItem(index, -1)}>上移</button>
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" disabled={index === plItems.length - 1} onClick={() => void movePlItem(index, 1)}>下移</button>
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void removePlItem(index)}>删除</button>
                    </div>
                    {invalidRow && (
                      <Text size="small" className="text-ui-fg-error">第 {index + 1} 行已填写内容，检验项名称必填</Text>
                    )}
                    {allBlank && (
                      <Text size="small" className="text-ui-fg-subtle">空行（保存时自动忽略）</Text>
                    )}
                  </div>
                )
              })}
              {plItems.length === 0 && (
                <Text size="small" className="text-ui-fg-subtle">暂无检验项，点击「+ 添加检验项」</Text>
              )}
            </div>
            <div>
              <Button variant="secondary" size="small" onClick={() => void submitPlan()}>保存方案（新建 DRAFT）</Button>
            </div>

            {plRevPlanId && (
              <div className="space-y-2">
                <Heading level="h3">方案版本历史 #{plRevPlanId}</Heading>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs">
                    变更说明 changeRemarks
                    <input className={`${inputClass} w-64`} value={plRevRemarks} onChange={(e) => setPlRevRemarks(e.target.value)} />
                  </label>
                  <Button variant="secondary" size="small" onClick={() => void publishRevision()}>发布版本快照</Button>
                  <Button variant="secondary" size="small" onClick={() => void loadRevisions(plRevPlanId)}>刷新版本</Button>
                </div>
                {plRevLoading && <Skeleton className="h-20 w-full" />}
                {plRevisions && (
                  <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                        <tr>
                          <th className="px-3 py-2">版本号</th>
                          <th className="px-3 py-2">方案版本</th>
                          <th className="px-3 py-2">方案名称</th>
                          <th className="px-3 py-2">类型</th>
                          <th className="px-3 py-2">状态快照</th>
                          <th className="px-3 py-2">检验项数</th>
                          <th className="px-3 py-2">变更说明</th>
                          <th className="px-3 py-2">发布人 / 时间</th>
                          <th className="px-3 py-2">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {plRevisions.revisions.map((rev) => (
                          <tr key={String(rev.revisionId)} className="border-t border-ui-border-base">
                            <td className="px-3 py-2 font-mono text-xs">{rev.revisionNo}</td>
                            <td className="px-3 py-2 text-xs">{rev.planVersion ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.planName ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.inspectionType ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.planStatusAtSnapshot ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.itemCount ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.changeRemarks ?? "-"}</td>
                            <td className="px-3 py-2 text-xs">{rev.publishedBy ?? "-"}<br />{formatDateTime(rev.publishedTs)}</td>
                            <td className="px-3 py-2">
                              <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void openRevision(rev.revisionId)}>查看快照</button>
                            </td>
                          </tr>
                        ))}
                        {plRevisions.revisions.length === 0 && (
                          <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={9}>暂无版本历史，可填写变更说明后发布版本快照</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {plRevDetail && (
                  <div className="space-y-2">
                    <Text size="small" className="text-ui-fg-subtle">
                      版本快照 #{plRevDetail.revision.revisionNo}（方案版本 {plRevDetail.revision.planVersion ?? "-"}，共 {plRevDetail.revision.items.length} 项）
                    </Text>
                    <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                          <tr>
                            <th className="px-3 py-2">序号</th>
                            <th className="px-3 py-2">检验项</th>
                            <th className="px-3 py-2">规格要求</th>
                            <th className="px-3 py-2">下公差</th>
                            <th className="px-3 py-2">上公差</th>
                            <th className="px-3 py-2">单位</th>
                            <th className="px-3 py-2">关键</th>
                            <th className="px-3 py-2">强制</th>
                            <th className="px-3 py-2">备注</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plRevDetail.revision.items.map((item) => (
                            <tr key={String(item.seqId)} className="border-t border-ui-border-base">
                              <td className="px-3 py-2 font-mono text-xs">{item.seqId}</td>
                              <td className="px-3 py-2">{item.itemName ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.specRequirement ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.lowerTolerance ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.upperTolerance ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.unit ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.criticalFlag ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.mandatoryFlag ?? "-"}</td>
                              <td className="px-3 py-2 text-xs">{item.remarks ?? "-"}</td>
                            </tr>
                          ))}
                          {plRevDetail.revision.items.length === 0 && (
                            <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={9}>该版本快照无检验项</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {plDetail && (
              <div className="space-y-2">
                <Text size="small" className="text-ui-fg-subtle">
                  方案 #{plDetail.plan.planId} {plDetail.plan.planName}（{plDetail.plan.inspectionType} / {plDetail.plan.statusId}）
                </Text>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">序号</th>
                        <th className="px-3 py-2">检验项</th>
                        <th className="px-3 py-2">类型</th>
                        <th className="px-3 py-2">目标值</th>
                        <th className="px-3 py-2">上公差</th>
                        <th className="px-3 py-2">下公差</th>
                        <th className="px-3 py-2">单位</th>
                        <th className="px-3 py-2">关键</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plDetail.items.map((item) => (
                        <tr key={String(item.planItemId)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{item.seqId}</td>
                          <td className="px-3 py-2">{item.itemName}</td>
                          <td className="px-3 py-2 text-xs">{item.itemType ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{item.targetValue ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{item.upperTolerance ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{item.lowerTolerance ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{item.unit ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{item.criticalFlag ?? "-"}</td>
                        </tr>
                      ))}
                      {plDetail.items.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={8}>方案暂无检验项</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Container>
      )}

      {tab === "orders" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select className={`${inputClass} w-28`} value={orInspectionType} onChange={(e) => setOrInspectionType(e.target.value)}>
                  <option value="">全部</option>
                  {INSPECTION_TYPES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                状态
                <select className={`${inputClass} w-40`} value={orStatusId} onChange={(e) => setOrStatusId(e.target.value)}>
                  <option value="">全部</option>
                  <option value="QC_CREATED">已创建</option>
                  <option value="QC_IN_PROGRESS">检验中</option>
                  <option value="QC_PASSED">合格通过</option>
                  <option value="QC_FAILED">不合格</option>
                  <option value="QC_DISPOSITIONED">已处置</option>
                  <option value="QC_CANCELLED">已取消</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂 facilityId
                <input className={`${inputClass} w-32`} value={orFacility} onChange={(e) => setOrFacility(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                产品 productId
                <input className={`${inputClass} w-32`} value={orProduct} onChange={(e) => setOrProduct(e.target.value)} />
              </label>
              <Button variant="secondary" size="small" onClick={() => { setOrList(null); void loadOrders() }}>查检验单</Button>
            </div>

            {orLoading && <Skeleton className="h-24 w-full" />}
            {orList && (
              <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <table className="w-full text-left text-sm">
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">检验单号</th>
                      <th className="px-3 py-2">类型</th>
                      <th className="px-3 py-2">产品</th>
                      <th className="px-3 py-2">样本</th>
                      <th className="px-3 py-2">状态</th>
                      <th className="px-3 py-2">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orList.items.map((order) => (
                      <tr key={String(order.inspectionId)} className="border-t border-ui-border-base">
                        <td className="px-3 py-2 font-mono text-xs">{order.inspectionNo}</td>
                        <td className="px-3 py-2">{order.inspectionType}</td>
                        <td className="px-3 py-2 text-xs">{order.productId}</td>
                        <td className="px-3 py-2 text-xs">{formatQty(order.sampleQty)}</td>
                        <td className="px-3 py-2 text-xs">{order.statusId}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void openOrder(order.inspectionId)}>详情</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void startOrder(order.inspectionId)}>开工</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void openOrder(order.inspectionId)}>处置/结果</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {orList.items.length === 0 && (
                      <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={6}>暂无检验单</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <Heading level="h3">新建检验单</Heading>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select className={`${inputClass} w-28`} value={orCreate.type} onChange={(e) => setOrCreate({ ...orCreate, type: e.target.value })}>
                  {INSPECTION_TYPES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                产品 productId
                <input className={`${inputClass} w-32`} value={orCreate.productId} onChange={(e) => setOrCreate({ ...orCreate, productId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                来源批量 sourceQty
                <input className={`${inputClass} w-20`} value={orCreate.sourceQty} onChange={(e) => setOrCreate({ ...orCreate, sourceQty: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                方案 planId
                <input className={`${inputClass} w-24`} value={orCreate.planId} onChange={(e) => setOrCreate({ ...orCreate, planId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂 facilityId
                <input className={`${inputClass} w-32`} value={orCreate.facId} onChange={(e) => setOrCreate({ ...orCreate, facId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                批次 lotId
                <input className={`${inputClass} w-32`} value={orCreate.lotId} onChange={(e) => setOrCreate({ ...orCreate, lotId: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                计划日期 plannedDate
                <input className={`${inputClass} w-40`} value={orCreate.plannedDate} onChange={(e) => setOrCreate({ ...orCreate, plannedDate: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                备注
                <input className={`${inputClass} w-40`} value={orCreate.remarks} onChange={(e) => setOrCreate({ ...orCreate, remarks: e.target.value })} />
              </label>
              <Button variant="secondary" size="small" onClick={() => void submitOrderCreate()}>建检验单</Button>
            </div>

            {orDetail && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading level="h3">检验单 {orDetail.order.inspectionNo}</Heading>
                  <a
                    className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
                    href={`/admin/qc/orders/${orDetail.order.inspectionId}/report?format=html`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    打印检验报告
                  </a>
                  <a
                    className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
                    href={`/admin/qc/orders/${orDetail.order.inspectionId}/report?format=csv&download=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    导出 CSV 报告
                  </a>
                  <a
                    className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
                    href={`/admin/qc/orders/${orDetail.order.inspectionId}/report?format=html&download=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    下载 HTML 报告
                  </a>
                  <a
                    className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
                    href={`/admin/qc/orders/${orDetail.order.inspectionId}/report?format=json&download=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    导出 JSON 报告
                  </a>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <StatCell label="类型" value={orDetail.order.inspectionType} />
                  <StatCell label="状态" value={orDetail.order.statusId} />
                  <StatCell label="样本量" value={formatQty(orDetail.order.sampleQty ?? orDetail.order.sourceQty)} />
                  <StatCell label="已检 / 合格 / 不合格" value={`${formatQty(orDetail.order.inspectedQty)} / ${formatQty(orDetail.order.passQty)} / ${formatQty(orDetail.order.failQty)}`} />
                </div>

                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">检验项</th>
                        <th className="px-3 py-2">判定</th>
                        <th className="px-3 py-2">不合格数</th>
                        <th className="px-3 py-2">实测值</th>
                        <th className="px-3 py-2">缺陷代码</th>
                        <th className="px-3 py-2">备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orDetail.records.map((record) => (
                        <tr key={String(record.qcRecordId)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2">{record.itemName}</td>
                          <td className="px-3 py-2">{record.verdict}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(record.defectQty)}</td>
                          <td className="px-3 py-2 text-xs">{record.measuredValue ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{record.defectCode ?? "-"}</td>
                          <td className="px-3 py-2 text-xs">{record.remark ?? "-"}</td>
                        </tr>
                      ))}
                      {orDetail.records.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={6}>暂无检验记录</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <Button variant="secondary" size="small" onClick={() => void startOrder(orDetail.order.inspectionId)}>开工</Button>
                  <label className="flex flex-col gap-1 text-xs">
                    取消备注
                    <input className={`${inputClass} w-40`} value={orCancelRemarks} onChange={(e) => setOrCancelRemarks(e.target.value)} />
                  </label>
                  <Button variant="secondary" size="small" onClick={() => void cancelOrder(orDetail.order.inspectionId)}>取消检验单</Button>
                </div>

                <Heading level="h3">提交检验结果</Heading>
                <div className="flex flex-col gap-1 text-xs">
                  记录（每行：检验项|判定 PASS/FAIL/NA|不合格数|实测值|缺陷代码|备注；FAIL 须填缺陷代码）
                  <textarea
                    className={`${inputClass} h-28 font-mono`}
                    value={orResultText}
                    onChange={(e) => setOrResultText(e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex flex-col gap-1 text-xs">
                    结果备注
                    <input className={`${inputClass} w-48`} value={orResultRemarks} onChange={(e) => setOrResultRemarks(e.target.value)} />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                    <Switch size="small" checked={orCompleted} onCheckedChange={(checked: boolean) => setOrCompleted(checked)} />
                    完成定稿（completed）
                  </label>
                  <Button variant="secondary" size="small" onClick={() => void submitOrderResult(orDetail.order.inspectionId)}>提交结果</Button>
                </div>

                <Heading level="h3">处置单（{orDetail.dispositions.length}）</Heading>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">处置单号</th>
                        <th className="px-3 py-2">类型</th>
                        <th className="px-3 py-2">状态</th>
                        <th className="px-3 py-2">让步 / 返工 / 退货 / 报废</th>
                        <th className="px-3 py-2">原因</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orDetail.dispositions.map((disp) => (
                        <tr key={String(disp.dispositionId)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{disp.dispositionNo}</td>
                          <td className="px-3 py-2 text-xs">{disp.dispositionType}</td>
                          <td className="px-3 py-2 text-xs">{disp.statusId}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(disp.qtyConceded)} / {formatQty(disp.qtyToRework)} / {formatQty(disp.qtyToReturn)} / {formatQty(disp.qtyScrapped)}</td>
                          <td className="px-3 py-2 text-xs">{disp.reason ?? "-"}</td>
                        </tr>
                      ))}
                      {orDetail.dispositions.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={5}>暂无处置单，请在「处置单」页提出</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Container>
      )}

      {tab === "disps" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <Heading level="h3">处置单列表</Heading>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                状态 statusId
                <select className={`${inputClass} w-44`} value={dpFilterStatus} onChange={(e) => { const value = e.target.value; setDpFilterStatus(value); void loadDpList({ statusId: value, dispositionType: dpFilterType, inspectionId: dpFilterInspection }) }}>
                  <option value="">全部</option>
                  <option value="QC_DISP_PROPOSED">QC_DISP_PROPOSED 待决策</option>
                  <option value="QC_DISP_APPROVED">QC_DISP_APPROVED 已批准</option>
                  <option value="QC_DISP_REJECTED">QC_DISP_REJECTED 已驳回</option>
                  <option value="QC_DISP_EXECUTED">QC_DISP_EXECUTED 已执行</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                类型 dispositionType
                <select className={`${inputClass} w-48`} value={dpFilterType} onChange={(e) => { const value = e.target.value; setDpFilterType(value); void loadDpList({ statusId: dpFilterStatus, dispositionType: value, inspectionId: dpFilterInspection }) }}>
                  <option value="">全部</option>
                  <option value="CONCESSION">CONCESSION 让步接收</option>
                  <option value="REWORK">REWORK 返工</option>
                  <option value="RETURN_SUPPLIER">RETURN_SUPPLIER 退供应商</option>
                  <option value="SCRAP">SCRAP 报废</option>
                  <option value="SORT_REINSPECT">SORT_REINSPECT 挑选重检</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验单 ID inspectionId
                <input className={`${inputClass} w-32`} value={dpFilterInspection} onChange={(e) => setDpFilterInspection(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                提出起始日期 dateFrom
                <input className={`${inputClass} w-32`} value={dpFilterDateFrom} placeholder="2026-01-01" onChange={(e) => setDpFilterDateFrom(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                提出截止日期 dateTo
                <input className={`${inputClass} w-32`} value={dpFilterDateTo} placeholder="2026-12-31" onChange={(e) => setDpFilterDateTo(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                返回条数 limit
                <select className={`${inputClass} w-20`} value={dpFilterLimit} onChange={(e) => { const value = e.target.value; setDpFilterLimit(value); void loadDpList({ statusId: dpFilterStatus, dispositionType: dpFilterType, inspectionId: dpFilterInspection, dateFrom: dpFilterDateFrom, dateTo: dpFilterDateTo, limit: value }) }}>
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                  <option value="200">200</option>
                </select>
              </label>
              <Button variant="secondary" size="small" onClick={() => void loadDpList()}>刷新列表</Button>
            </div>

            {dpList && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <StatCell label="当前列表处置单" value={String(dpList.count ?? dpList.items.length)} />
                <StatCell label="待决策" value={String(dpList.items.filter((d) => d.statusId === "QC_DISP_PROPOSED").length)} />
                <StatCell label="已批准" value={String(dpList.items.filter((d) => d.statusId === "QC_DISP_APPROVED").length)} />
                <StatCell label="已执行" value={String(dpList.items.filter((d) => d.statusId === "QC_DISP_EXECUTED").length)} />
                <StatCell label="已驳回" value={String(dpList.items.filter((d) => d.statusId === "QC_DISP_REJECTED").length)} />
              </div>
            )}

            {dpList && (
              <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <table className="w-full text-left text-sm">
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">处置单号</th>
                      <th className="px-3 py-2">检验单ID</th>
                      <th className="px-3 py-2">类型</th>
                      <th className="px-3 py-2">状态</th>
                      <th className="px-3 py-2">数量（让步/返工/退货/报废）</th>
                      <th className="px-3 py-2">原因</th>
                      <th className="px-3 py-2">提出人 / 时间</th>
                      <th className="px-3 py-2">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dpList.items.map((disp) => (
                      <tr key={String(disp.dispositionId)} className="border-t border-ui-border-base">
                        <td className="px-3 py-2 font-mono text-xs">{disp.dispositionNo}</td>
                        <td className="px-3 py-2 font-mono text-xs">{String(disp.inspectionId)}</td>
                        <td className="px-3 py-2 text-xs" title={disp.dispositionType}>{QC_DISP_TYPE_LABEL[disp.dispositionType] ?? disp.dispositionType}</td>
                        <td className={`px-3 py-2 text-xs ${dispoStatusToneClass(disp.statusId)}`} title={disp.statusId}>{QC_DISP_STATUS_LABEL[disp.statusId] ?? disp.statusId}</td>
                        <td className="px-3 py-2 text-xs">{formatQty(disp.qtyConceded)} / {formatQty(disp.qtyToRework)} / {formatQty(disp.qtyToReturn)} / {formatQty(disp.qtyScrapped)}</td>
                        <td className="px-3 py-2 text-xs">{disp.reason ?? "-"}</td>
                        <td className="px-3 py-2 text-xs">{disp.proposedBy ?? "-"}<br />{formatDateTime(disp.proposedTs)}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => setDpSelected(disp)}>详情</button>
                            <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => { setDpInspectionId(String(disp.inspectionId)); void loadDpDetail(disp.inspectionId) }}>载入检验单</button>
                            {disp.statusId === "QC_DISP_PROPOSED" && (
                              <>
                                <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void decideDisp(disp.dispositionId, "APPROVED")}>批准</button>
                                <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void decideDisp(disp.dispositionId, "REJECTED")}>驳回</button>
                              </>
                            )}
                            {disp.statusId === "QC_DISP_APPROVED" && (
                              <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void executeDisp(disp.dispositionId)}>执行</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {dpList.items.length === 0 && (
                      <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={8}>暂无处置单</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {dpSelected && (
              <div className="rounded-lg border border-ui-border-interactive bg-ui-bg-subtle/10 p-4">
                <div className="flex items-center gap-2">
                  <Heading level="h3">处置单详情 {dpSelected.dispositionNo}</Heading>
                  <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => setDpSelected(null)}>关闭详情</button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <StatCell label="处置类型" value={QC_DISP_TYPE_LABEL[dpSelected.dispositionType] ?? dpSelected.dispositionType} />
                  <StatCell label="状态" value={QC_DISP_STATUS_LABEL[dpSelected.statusId] ?? dpSelected.statusId} />
                  <StatCell label="检验单 ID" value={String(dpSelected.inspectionId)} />
                  <StatCell label="不合格数" value={formatQty(dpSelected.failQty)} />
                  <StatCell label="让步接收" value={formatQty(dpSelected.qtyConceded)} />
                  <StatCell label="返工" value={formatQty(dpSelected.qtyToRework)} />
                  <StatCell label="退货" value={formatQty(dpSelected.qtyToReturn)} />
                  <StatCell label="报废" value={formatQty(dpSelected.qtyScrapped)} />
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                  <div><Text size="small" className="text-ui-fg-subtle">原因 reason</Text><br />{dpSelected.reason || "-"}</div>
                  <div><Text size="small" className="text-ui-fg-subtle">备注 remarks</Text><br />{dpSelected.remarks || "-"}</div>
                  <div><Text size="small" className="text-ui-fg-subtle">返工工单 reworkWorkEffortId</Text><br />{dpSelected.reworkWorkEffortId || "-"}</div>
                  <div><Text size="small" className="text-ui-fg-subtle">提出</Text><br />{dpSelected.proposedBy || "-"} / {formatDateTime(dpSelected.proposedTs)}</div>
                  <div><Text size="small" className="text-ui-fg-subtle">决策</Text><br />{dpSelected.decidedBy || "-"} / {formatDateTime(dpSelected.decidedTs)}</div>
                  <div><Text size="small" className="text-ui-fg-subtle">执行</Text><br />{formatDateTime(dpSelected.executedTs)}</div>
                </div>
              </div>
            )}
            {!dpList && dpLoading && <Skeleton className="h-24 w-full" />}
            {!dpList && !dpLoading && (
              <Text size="small" className="text-ui-fg-subtle">暂无列表数据，点「刷新列表」重试。</Text>
            )}

            <Heading level="h3">处置单操作</Heading>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验单 ID / 单号 inspectionId
                <input className={`${inputClass} w-40`} value={dpInspectionId} onChange={(e) => setDpInspectionId(e.target.value)} />
              </label>
              <Button variant="secondary" size="small" onClick={() => { if (dpInspectionId.trim()) void loadDpDetail(dpInspectionId.trim()) }}>载入检验单</Button>
            </div>

            <Heading level="h3">提出处置单</Heading>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                处置类型 dispositionType
                <select className={`${inputClass} w-44`} value={dpForm.dispositionType} onChange={(e) => setDpForm({ ...dpForm, dispositionType: e.target.value })}>
                  <option value="CONCESSION">CONCESSION 让步接收</option>
                  <option value="REWORK">REWORK 返工</option>
                  <option value="RETURN_SUPPLIER">RETURN_SUPPLIER 退供应商</option>
                  <option value="SCRAP">SCRAP 报废</option>
                  <option value="SORT_REINSPECT">SORT_REINSPECT 挑选重检</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                让步数 qtyConceded
                <input className={`${inputClass} w-20`} value={dpForm.qtyConceded} onChange={(e) => setDpForm({ ...dpForm, qtyConceded: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                返工数 qtyToRework
                <input className={`${inputClass} w-20`} value={dpForm.qtyToRework} onChange={(e) => setDpForm({ ...dpForm, qtyToRework: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                退货数 qtyToReturn
                <input className={`${inputClass} w-20`} value={dpForm.qtyToReturn} onChange={(e) => setDpForm({ ...dpForm, qtyToReturn: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                报废数 qtyScrapped
                <input className={`${inputClass} w-20`} value={dpForm.qtyScrapped} onChange={(e) => setDpForm({ ...dpForm, qtyScrapped: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                原因
                <input className={`${inputClass} w-48`} value={dpForm.reason} onChange={(e) => setDpForm({ ...dpForm, reason: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                备注
                <input className={`${inputClass} w-40`} value={dpForm.remarks} onChange={(e) => setDpForm({ ...dpForm, remarks: e.target.value })} />
              </label>
              <Button variant="secondary" size="small" onClick={() => { if (dpInspectionId.trim()) void createDisp(dpInspectionId.trim()) }}>提出处置单</Button>
            </div>

            {dpLoading && <Skeleton className="h-24 w-full" />}

            {dpDetail && (
              <div className="space-y-3">
                <Text size="small" className="text-ui-fg-subtle">
                  检验单 {dpDetail.order.inspectionNo}（{dpDetail.order.statusId}），不合格数 {formatQty(dpDetail.order.failQty)}
                </Text>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs">
                    决策备注（批准/驳回共用）
                    <input className={`${inputClass} w-48`} value={dpDecideRemarks} onChange={(e) => setDpDecideRemarks(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    返工工单 reworkWorkEffortId（执行返工时用）
                    <input className={`${inputClass} w-48`} value={dpRework} onChange={(e) => setDpRework(e.target.value)} />
                  </label>
                </div>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">处置单号</th>
                        <th className="px-3 py-2">类型</th>
                        <th className="px-3 py-2">状态</th>
                        <th className="px-3 py-2">数量（让步/返工/退货/报废）</th>
                        <th className="px-3 py-2">原因</th>
                        <th className="px-3 py-2">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dpDetail.dispositions.map((disp) => (
                        <tr key={String(disp.dispositionId)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{disp.dispositionNo}</td>
                          <td className="px-3 py-2 text-xs">{disp.dispositionType}</td>
                          <td className="px-3 py-2 text-xs">{disp.statusId}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(disp.qtyConceded)} / {formatQty(disp.qtyToRework)} / {formatQty(disp.qtyToReturn)} / {formatQty(disp.qtyScrapped)}</td>
                          <td className="px-3 py-2 text-xs">{disp.reason ?? "-"}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void decideDisp(disp.dispositionId, "APPROVED")}>批准</button>
                              <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void decideDisp(disp.dispositionId, "REJECTED")}>驳回</button>
                              <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void executeDisp(disp.dispositionId)}>执行</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {dpDetail.dispositions.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={6}>该检验单暂无处置单</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!dpDetail && !dpLoading && (
              <Text size="small" className="text-ui-fg-subtle">
                输入检验单 ID 后点「载入检验单」，可对其提出处置单、批准/驳回、执行。
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "stats" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                统计视图
                <select className={`${inputClass} w-44`} value={stView} onChange={(e) => setStView(e.target.value)}>
                  <option value="all">四图总览 all</option>
                  <option value="check-sheet">检验汇总检查表 check-sheet</option>
                  <option value="pareto">不良帕累托图 pareto</option>
                  <option value="stratify">层别分析 stratify</option>
                  <option value="histogram">直方图 histogram</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select className={`${inputClass} w-28`} value={stInspectionType} onChange={(e) => setStInspectionType(e.target.value)}>
                  <option value="">全部</option>
                  {INSPECTION_TYPES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂 facilityId
                <input className={`${inputClass} w-32`} value={stFacility} onChange={(e) => setStFacility(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                起始日期 dateFrom
                <input className={`${inputClass} w-32`} value={stDateFrom} placeholder="2026-01-01" onChange={(e) => setStDateFrom(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                截止日期 dateTo
                <input className={`${inputClass} w-32`} value={stDateTo} placeholder="2026-12-31" onChange={(e) => setStDateTo(e.target.value)} />
              </label>
              {(stView === "pareto" || stView === "stratify" || stView === "all") && (
                <label className="flex flex-col gap-1 text-xs">
                  层别字段 strataBy
                  <select className={`${inputClass} w-40`} value={stStrataBy} onChange={(e) => setStStrataBy(e.target.value)}>
                    <option value="DEFECT_CODE">DEFECT_CODE 缺陷代码</option>
                    <option value="ITEM_NAME">ITEM_NAME 检验项</option>
                    <option value="WORK_EFFORT_ID">WORK_EFFORT_ID 工序</option>
                  </select>
                </label>
              )}
              {(stView === "pareto" || stView === "all") && (
                <label className="flex flex-col gap-1 text-xs">
                  前 N 项 topN
                  <input className={`${inputClass} w-20`} value={stTopN} onChange={(e) => setStTopN(e.target.value)} />
                </label>
              )}
              {(stView === "histogram" || stView === "all") && (
                <label className="flex flex-col gap-1 text-xs">
                  检验项 itemName
                  <input className={`${inputClass} w-32`} value={stItemName} onChange={(e) => setStItemName(e.target.value)} />
                </label>
              )}
              <Button variant="secondary" size="small" onClick={() => void loadStats()}>加载统计</Button>
            </div>

            {stLoading && <Skeleton className="h-24 w-full" />}
            {stView === "all" && (
              <Text size="small" className="text-ui-fg-subtle">四图总览：一次加载检查表、帕累托、层别、直方图四个统计图。</Text>
            )}

            {(stView === "check-sheet" || stView === "all") && stCheck && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <StatCell label="检验单数" value={formatQty(stCheck.totals.orders)} />
                  <StatCell label="已检数量" value={formatQty(stCheck.totals.inspectedQty)} />
                  <StatCell label="不合格数" value={formatQty(stCheck.totals.failQty)} />
                  <StatCell label="状态种类" value={String(Object.entries(stCheck.statusCounts).length)} />
                </div>
                <Text size="small" className="text-ui-fg-subtle">
                  状态分布：{Object.entries(stCheck.statusCounts).map(([key, count]) => `${key}=${count}`).join("；") || "-"}
                </Text>

                <div className="space-y-1">
                  <Text size="base" className="font-medium">状态分布柱状图（含占比）</Text>
                  {Object.entries(stCheck.statusCounts).length === 0 && (
                    <Text size="small" className="text-ui-fg-subtle">暂无状态计数</Text>
                  )}
                  {Object.entries(stCheck.statusCounts).map(([key, count]) => {
                    const counts = Object.entries(stCheck.statusCounts).map(([k, v]) => Number(v))
                    const maxCount = Math.max(1, ...counts)
                    const sumCount = Math.max(1, counts.reduce((acc, value) => acc + value, 0))
                    const pct = (Number(count) / maxCount) * 100
                    const share = (Number(count) / sumCount) * 100
                    const tone = key.includes("FAIL") || key.includes("REJECT")
                      ? "bg-ui-bg-error"
                      : key.includes("PASS") || key.includes("COMPLEAT") || key.includes("ACTIVE")
                        ? "bg-ui-bg-success"
                        : "bg-ui-bg-interactive"
                    return (
                      <div key={key} className="flex items-center gap-2 text-xs">
                        <span className="w-36 shrink-0 font-mono" title={key}>{key}</span>
                        <div className="flex-1 rounded bg-ui-bg-subtle" style={{ height: "16px" }}>
                          <div className={`rounded ${tone}`} style={{ width: `${Math.max(1, Math.round(pct))}%`, height: "16px" }} />
                        </div>
                        <span className="w-20 shrink-0 text-right font-mono text-ui-fg-subtle">{count}（{share.toFixed(1)}%）</span>
                      </div>
                    )
                  })}
                </div>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">检验单号</th>
                        <th className="px-3 py-2">类型</th>
                        <th className="px-3 py-2">产品</th>
                        <th className="px-3 py-2">状态</th>
                        <th className="px-3 py-2">已检</th>
                        <th className="px-3 py-2">合格</th>
                        <th className="px-3 py-2">不合格</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stCheck.rows.map((row) => (
                        <tr key={String(row.inspectionId)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{row.inspectionNo}</td>
                          <td className="px-3 py-2 text-xs">{row.inspectionType}</td>
                          <td className="px-3 py-2 text-xs">{row.productId}</td>
                          <td className="px-3 py-2 text-xs">{row.statusId}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(row.inspectedQty)}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(row.passQty)}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(row.failQty)}</td>
                        </tr>
                      ))}
                      {stCheck.rows.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={7}>暂无数据</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(stView === "pareto" || stView === "all") && stPareto && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <StatCell label="缺陷总数" value={formatQty(stPareto.totalDefects)} />
                  <StatCell label="层别数" value={String(stPareto.items.length)} />
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <Text size="base" className="font-medium">帕累托图（柱=不合格计数，线=累计占比%，红线=80%）</Text>
                    <div className="flex items-center gap-3 text-xs text-ui-fg-subtle">
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#0284c7" }} />
                        一般
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#e11d48" }} />
                        关键少数
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#8b5cf6" }} />
                        累计%
                      </span>
                    </div>
                  </div>
                  {stPareto.items.length === 0 ? (
                    <Text size="small" className="text-ui-fg-subtle">暂无帕累托数据</Text>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-ui-border-base p-2">
                      <svg
                        viewBox={`0 0 ${Math.max(620, 56 + stPareto.items.length * 56 + 48)} 226`}
                        className="h-56 w-full"
                      >
                        {(() => {
                          const chartW = Math.max(620, 56 + stPareto.items.length * 56 + 48)
                          const plotLeft = 56
                          const plotTop = 16
                          const plotH = 170
                          const baseline = plotTop + plotH
                          const slot = (chartW - plotLeft - 48) / Math.max(1, stPareto.items.length)
                          const maxCount = Math.max(1, ...stPareto.items.map((it) => Number(it.count)))
                          const tickMax = Math.round(maxCount)
                          const tickMid = Math.round(maxCount / 2)
                          return (
                            <>
                              <line x1={plotLeft} y1={baseline} x2={chartW - 48} y2={baseline} stroke="#94a1b4" strokeWidth={1} />
                              <line x1={plotLeft} y1={plotTop} x2={plotLeft} y2={baseline} stroke="#c8ced6" strokeWidth={1} />
                              <text x={plotLeft - 6} y={baseline} textAnchor="end" fontSize={9} fill="#64748b">0</text>
                              <text x={plotLeft - 6} y={plotTop + plotH / 2 + 3} textAnchor="end" fontSize={9} fill="#64748b">{tickMid}</text>
                              <text x={plotLeft - 6} y={plotTop + 4} textAnchor="end" fontSize={9} fill="#64748b">{tickMax}</text>
                              <line x1={plotLeft} y1={plotTop + plotH * 0.2} x2={chartW - 48} y2={plotTop + plotH * 0.2} stroke="#e11d48" strokeWidth={1} strokeOpacity={0.5} />
                              <text x={chartW - 48} y={plotTop + plotH * 0.2 - 3} textAnchor="end" fontSize={9} fill="#e11d48">80%</text>
                              {stPareto.items.map((item, index) => {
                                const cx = plotLeft + slot * (index + 0.5)
                                const barW = Math.max(8, Math.min(34, slot * 0.58))
                                const yBar = baseline - (Number(item.count) / maxCount) * plotH
                                const label = String(item.key).length > 8 ? `${String(item.key).slice(0, 8)}…` : String(item.key)
                                return (
                                  <g key={item.key}>
                                    <rect
                                      x={cx - barW / 2}
                                      y={yBar}
                                      width={barW}
                                      height={Math.max(1, baseline - yBar)}
                                      fill={item.vitalFew ? "#e11d48" : "#0284c7"}
                                      opacity={0.82}
                                    />
                                    <text x={cx} y={Math.max(plotTop + 8, yBar - 4)} textAnchor="middle" fontSize={9} fill="#0f172a">{item.count}</text>
                                    <text x={cx} y={baseline + 14} textAnchor="middle" fontSize={10} fill="#64748b">{label}</text>
                                    <text x={cx} y={baseline + 26} textAnchor="middle" fontSize={9} fill="#94a1b4">{formatMetric(item.percent)}%</text>
                                  </g>
                                )
                              })}
                              {stPareto.items.map((item, index) => {
                                const cx = plotLeft + slot * (index + 0.5)
                                const cy = baseline - (Number(item.cumulativePercent) / 100) * plotH
                                const prevCx = plotLeft + slot * (index - 0.5)
                                const prevCy = index > 0
                                  ? baseline - (Number(stPareto.items[index - 1].cumulativePercent) / 100) * plotH
                                  : cy
                                return (
                                  <g key={`cum-${item.key}`}>
                                    {index > 0 && (
                                      <line x1={prevCx} y1={prevCy} x2={cx} y2={cy} stroke="#8b5cf6" strokeWidth={1.8} />
                                    )}
                                    <circle cx={cx} cy={cy} r={3} fill="#8b5cf6" />
                                    <text x={cx} y={cy - 7} textAnchor="middle" fontSize={9} fill="#8b5cf6">{formatMetric(item.cumulativePercent)}%</text>
                                  </g>
                                )
                              })}
                            </>
                          )
                        })()}
                      </svg>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">缺陷键</th>
                        <th className="px-3 py-2">计数</th>
                        <th className="px-3 py-2">占比 %</th>
                        <th className="px-3 py-2">累计 %</th>
                        <th className="px-3 py-2">关键少数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stPareto.items.map((item) => (
                        <tr key={item.key} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{item.key}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(item.count)}</td>
                          <td className="px-3 py-2 text-xs">{formatMetric(item.percent)}</td>
                          <td className="px-3 py-2 text-xs">{formatMetric(item.cumulativePercent)}</td>
                          <td className="px-3 py-2 text-xs">{item.vitalFew ? "是" : "否"}</td>
                        </tr>
                      ))}
                      {stPareto.items.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={5}>暂无数据</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(stView === "stratify" || stView === "all") && stStratify && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <Text size="base" className="font-medium">层别对比图（红=不合格数，蓝=不良率）</Text>
                    <div className="flex items-center gap-3 text-xs text-ui-fg-subtle">
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#e11d48" }} />
                        不合格数
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#0284c7" }} />
                        不良率
                      </span>
                    </div>
                  </div>
                  {stStratify.rows.length === 0 && (
                    <Text size="small" className="text-ui-fg-subtle">暂无层别数据</Text>
                  )}
                  {stStratify.rows.map((row) => {
                    const maxQty = Math.max(1, ...stStratify.rows.map((r) => Number(r.failQty)))
                    const maxRate = Math.max(0.000001, ...stStratify.rows.map((r) => Number(r.defectRate)))
                    const qtyPct = (Number(row.failQty) / maxQty) * 100
                    const ratePct = (Number(row.defectRate) / maxRate) * 100
                    return (
                      <div key={row.stratum} className="rounded border border-ui-border-base px-3 py-2 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono" title={row.stratum}>{row.stratum}</span>
                          <span className="text-ui-fg-subtle">
                            不合格 {formatQty(row.failQty)} / 已检 {formatQty(row.inspectedQty)} / 不良率 {formatMetric(row.defectRate)}%
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="w-16 shrink-0 text-ui-fg-subtle">不合格数</span>
                          <div className="flex-1 rounded bg-ui-bg-subtle" style={{ height: "12px" }}>
                            <div className="rounded bg-ui-bg-error" style={{ width: `${Math.max(1, Math.round(qtyPct))}%`, height: "12px" }} />
                          </div>
                          <span className="w-16 shrink-0 text-right font-mono">{formatQty(row.failQty)}</span>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="w-16 shrink-0 text-ui-fg-subtle">不良率</span>
                          <div className="flex-1 rounded bg-ui-bg-subtle" style={{ height: "12px" }}>
                            <div className="rounded bg-ui-bg-interactive" style={{ width: `${Math.max(1, Math.round(ratePct))}%`, height: "12px" }} />
                          </div>
                          <span className="w-16 shrink-0 text-right font-mono">{formatMetric(row.defectRate)}%</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <table className="w-full text-left text-sm">
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">层别</th>
                      <th className="px-3 py-2">不合格记录数</th>
                      <th className="px-3 py-2">已检数量</th>
                      <th className="px-3 py-2">不合格数</th>
                      <th className="px-3 py-2">不良率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stStratify.rows.map((row) => (
                      <tr key={row.stratum} className="border-t border-ui-border-base">
                        <td className="px-3 py-2 font-mono text-xs">{row.stratum}</td>
                        <td className="px-3 py-2 text-xs">{formatQty(row.failRecords)}</td>
                        <td className="px-3 py-2 text-xs">{formatQty(row.inspectedQty)}</td>
                        <td className="px-3 py-2 text-xs">{formatQty(row.failQty)}</td>
                        <td className="px-3 py-2 text-xs">{formatMetric(row.defectRate)}</td>
                      </tr>
                    ))}
                    {stStratify.rows.length === 0 && (
                      <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={5}>暂无数据</td></tr>
                    )}
                  </tbody>
                </table>
                </div>
              </div>
            )}

            {(stView === "histogram" || stView === "all") && stHistogram && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="样本数 n" value={formatQty(stHistogram.n)} />
                  <StatCell label="检验项" value={stHistogram.itemName ?? "-"} />
                  <StatCell label="均值" value={formatMetric(stHistogram.mean)} />
                  <StatCell label="标准差" value={formatMetric(stHistogram.stdDev)} />
                  <StatCell label="最小值" value={formatMetric(stHistogram.min)} />
                  <StatCell label="最大值" value={formatMetric(stHistogram.max)} />
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <Text size="base" className="font-medium">直方图（柱=频数，紫线=正态拟合曲线，红线=均值）</Text>
                    <div className="flex items-center gap-3 text-xs text-ui-fg-subtle">
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#0284c7" }} />
                        频数
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#8b5cf6" }} />
                        正态拟合
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block rounded" style={{ width: "10px", height: "10px", background: "#e11d48" }} />
                        均值
                      </span>
                    </div>
                  </div>
                  {stHistogram.bins.length === 0 ? (
                    <Text size="small" className="text-ui-fg-subtle">暂无直方图分箱数据</Text>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-ui-border-base p-2">
                      <svg
                        viewBox={`0 0 ${Math.max(600, 48 + stHistogram.bins.length * 44 + 16)} 224`}
                        className="h-56 w-full"
                      >
                        {(() => {
                          const chartW = Math.max(600, 48 + stHistogram.bins.length * 44 + 16)
                          const plotLeft = 48
                          const plotRight = 16
                          const plotTop = 14
                          const plotH = 170
                          const baseline = plotTop + plotH
                          const plotW = chartW - plotLeft - plotRight
                          const slot = plotW / Math.max(1, stHistogram.bins.length)
                          const maxCount = Math.max(1, ...stHistogram.bins.map((b) => Number(b.count)))
                          const tickMid = Math.round(maxCount / 2)
                          const rangeMin = Number(stHistogram.min ?? stHistogram.bins[0]?.from ?? 0)
                          const rangeMax = Number(stHistogram.max ?? stHistogram.bins[stHistogram.bins.length - 1]?.to ?? rangeMin)
                          const mean = Number(stHistogram.mean ?? rangeMin)
                          const std = Number(stHistogram.stdDev ?? 0)
                          const curvePath = std > 0 && rangeMax > rangeMin
                            ? Array.from({ length: 41 })
                                .map((_, index) => {
                                  const value = rangeMin + ((rangeMax - rangeMin) * index) / 40
                                  const z = (value - mean) / std
                                  const density = Math.exp(-0.5 * z * z)
                                  const x = plotLeft + ((value - rangeMin) / (rangeMax - rangeMin)) * plotW
                                  const y = baseline - density * maxCount * 0.9 * (plotH / maxCount)
                                  return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`
                                })
                                .join(" ")
                            : ""
                          const meanX = rangeMax > rangeMin && mean >= rangeMin && mean <= rangeMax
                            ? plotLeft + ((mean - rangeMin) / (rangeMax - rangeMin)) * plotW
                            : -1
                          return (
                            <>
                              <line x1={plotLeft} y1={baseline} x2={chartW - plotRight} y2={baseline} stroke="#94a1b4" strokeWidth={1} />
                              <line x1={plotLeft} y1={plotTop} x2={plotLeft} y2={baseline} stroke="#c8ced6" strokeWidth={1} />
                              <text x={plotLeft - 6} y={baseline} textAnchor="end" fontSize={9} fill="#64748b">0</text>
                              <text x={plotLeft - 6} y={plotTop + plotH / 2 + 3} textAnchor="end" fontSize={9} fill="#64748b">{tickMid}</text>
                              <text x={plotLeft - 6} y={plotTop + 4} textAnchor="end" fontSize={9} fill="#64748b">{Math.round(maxCount)}</text>
                              {stHistogram.bins.map((bin, index) => {
                                const cx = plotLeft + slot * (index + 0.5)
                                const barW = Math.max(6, slot * 0.78)
                                const barH = (Number(bin.count) / maxCount) * plotH
                                return (
                                  <g key={String(bin.binIndex)}>
                                    <rect
                                      x={cx - barW / 2}
                                      y={baseline - barH}
                                      width={barW}
                                      height={Math.max(1, barH)}
                                      fill="#0284c7"
                                      opacity={0.78}
                                    />
                                    <text x={cx} y={Math.max(plotTop + 8, baseline - barH - 4)} textAnchor="middle" fontSize={9} fill="#0f172a">{bin.count}</text>
                                    <text x={cx} y={baseline + 14} textAnchor="middle" fontSize={9} fill="#64748b">{formatMetric(bin.from)}</text>
                                    <text x={cx} y={baseline + 25} textAnchor="middle" fontSize={9} fill="#94a1b4">{formatMetric(bin.to)}</text>
                                  </g>
                                )
                              })}
                              {curvePath && <path d={curvePath} fill="none" stroke="#8b5cf6" strokeWidth={1.8} />}
                              {meanX >= 0 && (
                                <g>
                                  <line x1={meanX} y1={plotTop} x2={meanX} y2={baseline} stroke="#e11d48" strokeWidth={1.2} opacity={0.8} />
                                  <text x={meanX} y={plotTop + 10} textAnchor="middle" fontSize={9} fill="#e11d48">μ {formatMetric(mean)}</text>
                                </g>
                              )}
                            </>
                          )
                        })()}
                      </svg>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-3 py-2">组号</th>
                        <th className="px-3 py-2">区间下界</th>
                        <th className="px-3 py-2">区间上界</th>
                        <th className="px-3 py-2">频数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stHistogram.bins.map((bin) => (
                        <tr key={String(bin.binIndex)} className="border-t border-ui-border-base">
                          <td className="px-3 py-2 font-mono text-xs">{bin.binIndex}</td>
                          <td className="px-3 py-2 text-xs">{formatMetric(bin.from)}</td>
                          <td className="px-3 py-2 text-xs">{formatMetric(bin.to)}</td>
                          <td className="px-3 py-2 text-xs">{formatQty(bin.count)}</td>
                        </tr>
                      ))}
                      {stHistogram.bins.length === 0 && (
                        <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={4}>暂无数据</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!stLoading && !stCheck && !stPareto && !stStratify && !stHistogram && (
              <Text size="small" className="text-ui-fg-subtle">
                选择视图与过滤条件后点击「加载统计」。
              </Text>
            )}
          </div>
        </Container>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "QC 质量分析",
  icon: ChartBar,
})

export default QcPage
