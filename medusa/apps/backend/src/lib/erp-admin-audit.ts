import type { MedusaRequest } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"

type AuditInput = {
  action: string
  targetType: string
  targetId?: string | null
  result?: "success" | "failure"
  statusCode?: number
  detail?: Record<string, unknown> | null
}

export function getErpAdminActor(req: MedusaRequest): { actorId: string; actorEmail: string | null } {
  return getActor(req)
}

function getActor(req: MedusaRequest): { actorId: string; actorEmail: string | null } {
  const authContext = (req as unknown as {
    auth_context?: {
      actor_id?: string
      actorId?: string
      actor_details?: { email?: string }
      actorDetails?: { email?: string }
      email?: string
    }
    user?: { id?: string; email?: string }
  }).auth_context

  const actorId =
    authContext?.actor_id ??
    authContext?.actorId ??
    (req as unknown as { user?: { id?: string } }).user?.id ??
    "unknown-admin"
  const actorEmail =
    authContext?.actor_details?.email ??
    authContext?.actorDetails?.email ??
    authContext?.email ??
    (req as unknown as { user?: { email?: string } }).user?.email ??
    null

  return { actorId, actorEmail }
}

export async function recordErpAdminAudit(req: MedusaRequest, input: AuditInput): Promise<void> {
  try {
    const integration = req.scope.resolve(ERP_INTEGRATION_MODULE) as {
      createErpAdminAuditLogs?: (data: Record<string, unknown>) => Promise<unknown>
    }
    if (typeof integration.createErpAdminAuditLogs !== "function") return

    const { actorId, actorEmail } = getActor(req)
    const requestId =
      req.headers["x-request-id"]?.toString() ??
      req.headers["x-request-id".toLowerCase()]?.toString() ??
      null

    await integration.createErpAdminAuditLogs({
      actor_id: actorId,
      actor_email: actorEmail,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId ?? null,
      request_id: requestId,
      result: input.result ?? "success",
      status_code: input.statusCode ?? 200,
      detail: input.detail ?? null,
    })
  } catch {
    // 审计失败不能改变管理端主操作结果；Medusa logger 已由框架记录基础设施异常。
  }
}
