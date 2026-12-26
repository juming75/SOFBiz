import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { pathParam } from "../../../../../../lib/live-admin"
import { getErpAdminActor, recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import {
  parseSettlementExpectedVersion,
  StoreSettlementError,
} from "../../../../../../lib/store-settlement"
import {
  confirmStoreSettlement,
  sendStoreSettlementError,
} from "../../../../../../lib/store-settlements"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = pathParam(req, "id")
  const body = (req.body ?? {}) as Record<string, unknown>
  const actor = getErpAdminActor(req)
  const expectedVersionRaw = body.expected_version ?? body.expectedVersion
  let expectedVersion: number | null = null
  const acknowledgeNegative =
    body.acknowledge_negative === true || body.acknowledgeNegative === true

  try {
    expectedVersion = parseSettlementExpectedVersion(expectedVersionRaw)
    const result = await confirmStoreSettlement(req.scope, {
      id,
      expectedVersion,
      acknowledgeNegative,
      actorId: actor.actorId,
    })

    await recordErpAdminAudit(req, {
      action: "settlement.confirm",
      targetType: "settlement_statement",
      targetId: result.statement.id,
      result: "success",
      statusCode: 200,
      detail: {
        statement_key: result.statement.statement_key,
        status: result.statement.status,
        version: result.statement.version ?? null,
        reused: result.reused,
        acknowledge_negative: acknowledgeNegative,
        confirmed_by: result.statement.confirmed_by ?? actor.actorId,
        confirmed_at: result.statement.confirmed_at ?? null,
      },
    })

    res.json(result)
  } catch (error) {
    const settlementError = error instanceof StoreSettlementError ? error : null
    const message = error instanceof Error ? error.message.slice(0, 500) : "settlement confirm failed"
    await recordErpAdminAudit(req, {
      action: "settlement.confirm",
      targetType: "settlement_statement",
      targetId: id || null,
      result: "failure",
      statusCode: settlementError?.httpStatus ?? 500,
      detail: {
        expected_version: expectedVersion,
        acknowledge_negative: acknowledgeNegative,
        code: settlementError?.code ?? 50001,
        error: message,
      },
    })

    if (sendStoreSettlementError(res, error)) return
    const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER) as {
      error: (message: string, error?: unknown) => void
    }
    logger.error("admin settlement confirm failed", error)
    res.status(500).json({ code: 50001, message: "结算单确认失败" })
  }
}
