import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../../../modules/erp-integration"
import { pushAfterSalesCase } from "../../../../../../lib/erp-after-sales-sync"
import { pathParam } from "../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"

interface AfterSalesServiceLike {
  retrieveErpAfterSalesCase(id: string): Promise<{ id: string; sync_status: string }>
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = pathParam(req, "id")
  if (!id) {
    await recordErpAdminAudit(req, {
      action: "after_sale.retry",
      targetType: "erp_after_sales_case",
      result: "failure",
      statusCode: 400,
      detail: { reason: "missing_id" },
    })
    res.status(400).json({ code: 40001, message: "缺少售后单 ID" })
    return
  }

  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as AfterSalesServiceLike
  const record = await service.retrieveErpAfterSalesCase(id)
  if (!record) {
    await recordErpAdminAudit(req, {
      action: "after_sale.retry",
      targetType: "erp_after_sales_case",
      targetId: id,
      result: "failure",
      statusCode: 404,
    })
    res.status(404).json({ code: 40409, message: "售后单不存在" })
    return
  }

  try {
    const result = await pushAfterSalesCase(req.scope, id)
    await recordErpAdminAudit(req, {
      action: "after_sale.retry",
      targetType: "erp_after_sales_case",
      targetId: id,
      result: "success",
      statusCode: 200,
      detail: {
        syncStatus: (result as { syncStatus?: string })?.syncStatus ?? record.sync_status,
        reused: (result as { reused?: boolean })?.reused ?? null,
      },
    })
    res.json({ ok: true, ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "after_sale.retry",
      targetType: "erp_after_sales_case",
      targetId: id,
      result: "failure",
      statusCode: 502,
      detail: { error: message.slice(0, 500) },
    })
    res.status(502).json({
      code: 50202,
      message,
    })
  }
}
