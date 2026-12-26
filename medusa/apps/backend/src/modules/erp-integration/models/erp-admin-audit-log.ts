import { model } from "@medusajs/framework/utils"

/**
 * M4 管理端高风险写操作审计：手动重试与对账触发。
 * 只记录操作元数据和结果摘要，不记录 Authorization、密码或完整敏感载荷。
 */
const ErpAdminAuditLog = model.define("erp_admin_audit_log", {
  id: model.id().primaryKey(),
  actor_id: model.text().index(),
  actor_email: model.text().nullable(),
  action: model.text().index(),
  target_type: model.text().index(),
  target_id: model.text().index().nullable(),
  request_id: model.text().nullable(),
  result: model.text().default("success"),
  status_code: model.number().default(200),
  detail: model.json().nullable(),
})

export default ErpAdminAuditLog
