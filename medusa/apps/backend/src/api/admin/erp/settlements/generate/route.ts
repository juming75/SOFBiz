import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { getErpAdminActor, recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { StoreSettlementError } from "../../../../../lib/store-settlement"
import {
  generateStoreSettlement,
  sendStoreSettlementError,
} from "../../../../../lib/store-settlements"

function bodyString(body: Record<string, unknown>, snake: string, camel: string): string | undefined {
  const value = body[snake] ?? body[camel]
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const regenerate = body.regenerate === true
  const action = regenerate ? "settlement.regenerate" : "settlement.generate"
  const actor = getErpAdminActor(req)

  const input = {
    storeCode: bodyString(body, "store_code", "storeCode") ?? "",
    periodStart: bodyString(body, "period_start", "periodStart") ?? "",
    periodEnd: bodyString(body, "period_end", "periodEnd") ?? "",
    currencyCode: bodyString(body, "currency_code", "currencyCode"),
    regenerate,
    actorId: actor.actorId,
  }

  try {
    const result = await generateStoreSettlement(req.scope, input)
    const snapshot = result.statement.snapshot as
      | { counts?: Record<string, number>; totals?: Record<string, string> }
      | null
      | undefined

    await recordErpAdminAudit(req, {
      action,
      targetType: "settlement_statement",
      targetId: result.statement.id,
      result: "success",
      statusCode: result.created ? 201 : 200,
      detail: {
        statement_key: result.statement.statement_key,
        store_code: result.statement.store_code,
        currency_code: result.statement.currency_code,
        period_start: result.statement.period_start,
        period_end: result.statement.period_end,
        created: result.created,
        reused: result.reused,
        regenerated: result.regenerated,
        version: result.statement.version ?? null,
        counts: snapshot?.counts ?? null,
        totals: snapshot?.totals ?? null,
      },
    })

    res.status(result.created ? 201 : 200).json(result)
  } catch (error) {
    const settlementError = error instanceof StoreSettlementError ? error : null
    const message = error instanceof Error ? error.message.slice(0, 500) : "settlement generate failed"
    await recordErpAdminAudit(req, {
      action,
      targetType: "settlement_statement",
      result: "failure",
      statusCode: settlementError?.httpStatus ?? 500,
      detail: {
        store_code: input.storeCode || null,
        period_start: input.periodStart || null,
        period_end: input.periodEnd || null,
        currency_code: input.currencyCode ?? null,
        regenerate,
        code: settlementError?.code ?? 50001,
        error: message,
      },
    })

    if (sendStoreSettlementError(res, error)) return
    const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER) as {
      error: (message: string, error?: unknown) => void
    }
    logger.error("admin settlement generate failed", error)
    res.status(500).json({ code: 50001, message: "结算单生成失败" })
  }
}
