import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../../../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../../modules/ofbiz-adapter/client"
import { pathParam } from "../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import {
  ReturnReceiptError,
  assertReceivableCaseType,
  buildReturnReceiptRequest,
} from "../../../../../../lib/return-receipt"
import type { ReturnReceiptLineInput } from "../../../../../../lib/return-receipt"
import type { AfterSalesCaseRecord } from "../../../../../../lib/erp-after-sales-sync"
import type { ErpReturnReceiptRequest, ErpReturnReceiptResult } from "../../../../../../modules/ofbiz-adapter/types"

interface AfterSalesServiceLike {
  retrieveErpAfterSalesCase(id: string): Promise<AfterSalesCaseRecord>
  updateErpAfterSalesCases(input: Record<string, unknown>): Promise<unknown>
}

interface AdapterLike {
  receiveReturn(channelAfterSaleId: string, payload: ErpReturnReceiptRequest): Promise<ErpReturnReceiptResult>
}

/**
 * 售后退货收货：编排 Medusa 渠道售后单 → OFBiz 收货入库（商品仓 -N、售后仓 +N）。
 * 幂等键由售后单与明细推导，重复提交返回 OFBiz 首单结果且不重复扣减。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = pathParam(req, "id")
  if (!id) {
    await recordErpAdminAudit(req, {
      action: "after_sale.receive",
      targetType: "erp_after_sales_case",
      result: "failure",
      statusCode: 400,
      detail: { reason: "missing_id" },
    })
    res.status(400).json({ code: 40001, message: "缺少售后单 ID" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const integration = req.scope.resolve(ERP_INTEGRATION_MODULE) as AfterSalesServiceLike

  let record: AfterSalesCaseRecord | null = null
  try {
    record = await integration.retrieveErpAfterSalesCase(id)
  } catch {
    record = null
  }
  if (!record) {
    await recordErpAdminAudit(req, {
      action: "after_sale.receive",
      targetType: "erp_after_sales_case",
      targetId: id,
      result: "failure",
      statusCode: 404,
    })
    res.status(404).json({ code: 40409, message: "售后单不存在" })
    return
  }

  try {
    assertReceivableCaseType(record.type)
    if (!record.ofbiz_doc_id && record.sync_status !== "synced") {
      throw new ReturnReceiptError("售后单尚未同步到 OFBiz，请先推送/重试", "case_not_synced", 409)
    }
    const receiptRequest = buildReturnReceiptRequest({
      caseId: record.id,
      items: Array.isArray(body.items) ? (body.items as unknown as ReturnReceiptLineInput[]) : [],
      requestId: typeof body.requestId === "string" ? body.requestId : null,
      fromFacilityId: typeof body.fromFacilityId === "string" ? body.fromFacilityId : null,
      toFacilityId: typeof body.toFacilityId === "string" ? body.toFacilityId : null,
      note: typeof body.note === "string" ? body.note : null,
    })

    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as AdapterLike
    const receipt = await adapter.receiveReturn(record.id, receiptRequest)

    await integration.updateErpAfterSalesCases({
      id: record.id,
      status: "received",
      payload: {
        ...(record.payload ?? {}),
        lastReceipt: receipt,
      },
    })

    await recordErpAdminAudit(req, {
      action: "after_sale.receive",
      targetType: "erp_after_sales_case",
      targetId: record.id,
      result: "success",
      statusCode: 200,
      detail: {
        requestId: receiptRequest.requestId,
        receiptId: receipt.receiptId ?? null,
        idempotentReplay: receipt.idempotentReplay ?? false,
        totalQuantity: receipt.totalQuantity ?? null,
      },
    })

    res.status(200).json({ ok: true, receipt })
  } catch (error) {
    if (error instanceof ReturnReceiptError) {
      await recordErpAdminAudit(req, {
        action: "after_sale.receive",
        targetType: "erp_after_sales_case",
        targetId: record.id,
        result: "failure",
        statusCode: error.httpStatus,
        detail: { code: error.code, error: error.message },
      })
      res.status(error.httpStatus).json({ code: error.code, message: error.message })
      return
    }
    if (error instanceof OfbizApiError) {
      await recordErpAdminAudit(req, {
        action: "after_sale.receive",
        targetType: "erp_after_sales_case",
        targetId: record.id,
        result: "failure",
        statusCode: error.httpStatus,
        detail: { code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(error.httpStatus).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "after_sale.receive",
      targetType: "erp_after_sales_case",
      targetId: record.id,
      result: "failure",
      statusCode: 502,
      detail: { error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
