import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { runReconciliation } from "../../../../lib/erp-reconciliation"
import { queryInt, queryString } from "../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../lib/erp-admin-audit"

interface ReportServiceLike {
  listErpReconciliationReports(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown[]>
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as ReportServiceLike
  const date = queryString(req.query.date)
  const status = queryString(req.query.status)
  const limit = queryInt(req.query.limit, 30, 1, 200)
  const filter: Record<string, unknown> = {}
  if (date) filter.report_date = date
  if (status) filter.status = status
  const items = await service.listErpReconciliationReports(filter, {
    order: { generated_at: "DESC" },
    take: limit,
  })
  res.json({ items, count: items.length })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const windowStart =
    typeof body.windowStart === "string"
      ? body.windowStart
      : typeof body.window_start === "string"
        ? body.window_start
        : undefined
  const windowEnd =
    typeof body.windowEnd === "string"
      ? body.windowEnd
      : typeof body.window_end === "string"
        ? body.window_end
        : undefined
  const persist = body.persist === false ? false : true

  try {
    const result = await runReconciliation(req.scope, {
      date: typeof body.date === "string" ? body.date : undefined,
      windowStart,
      windowEnd,
      persist,
    })
    const statusCode = result.status === "zero_diff" ? 200 : 409
    await recordErpAdminAudit(req, {
      action: "reconciliation.run",
      targetType: "erp_reconciliation_report",
      targetId: (result.report as { id?: string } | null)?.id ?? null,
      // 对账引擎成功产出报告（包括检出差异并返回 409）都属于操作成功；
      // 只有引擎异常才在 catch 中记录 failure。
      result: "success",
      statusCode,
      detail: {
        status: result.status,
        issueCount: result.issueCount,
        persist,
        windowStart: result.window.windowStart,
        windowEnd: result.window.windowEnd,
      },
    })
    res.status(statusCode).json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "reconciliation.run",
      targetType: "erp_reconciliation_report",
      result: "failure",
      statusCode: 502,
      detail: { windowStart: windowStart ?? null, windowEnd: windowEnd ?? null, persist, error: message.slice(0, 500) },
    })
    res.status(502).json({
      code: 50202,
      message,
    })
  }
}
