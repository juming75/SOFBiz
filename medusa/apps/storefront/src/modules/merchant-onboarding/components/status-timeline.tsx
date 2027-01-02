/**
 * 申请状态时间线：由详情 logs（append-only 审核流水）渲染。
 * 纯展示组件，可在服务端组件中直接使用。
 */

import { formatDateTime, statusMeta } from "../domain"
import type { OnbReviewLog } from "../types"

/** 后端动作码 → 中文文案（兼容常见命名）。 */
const ACTION_LABELS: Record<string, string> = {
  CREATE: "创建申请",
  SAVE_DRAFT: "保存草稿",
  UPDATE: "更新申请",
  SUBMIT: "提交申请",
  ACCEPT: "受理申请",
  REQUEST_SUPPLEMENT: "要求补正",
  SUPPLEMENT_REQUEST: "要求补正",
  RESUBMIT: "补正重提",
  SUPPLEMENT: "补正重提",
  APPROVE: "审核通过",
  REJECT: "驳回申请",
  PROVISION: "开通店铺",
  PROVISION_RETRY: "重试开通",
  RETRY_PROVISION: "重试开通",
}

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action
}

function roleLabel(role: string | undefined, userLoginId: string | undefined): string {
  if (role === "APPLICANT") return "申请人"
  if (role === "REVIEWER" || role === "ONB_REVIEWER") return "审核员"
  if (role === "SYSTEM" || role === "PLATFORM") return "平台系统"
  return role || userLoginId || "操作人"
}

export function StatusTimeline({ logs }: { logs?: OnbReviewLog[] }) {
  const items = [...(logs ?? [])].sort((a, b) => {
    const ta = new Date((a.createdStamp ?? "").replace(" ", "T")).getTime() || 0
    const tb = new Date((b.createdStamp ?? "").replace(" ", "T")).getTime() || 0
    return ta - tb
  })

  if (items.length === 0) {
    return (
      <div className="border border-dashed border-line bg-mist/50 px-6 py-10 text-center text-sm text-slate">
        暂无流转记录，提交申请后这里会展示完整审核时间线。
      </div>
    )
  }

  return (
    <ol className="relative space-y-7 border-l border-line pl-7">
      {items.map((log, index) => {
        const toMeta = log.toStatusId ? statusMeta(log.toStatusId) : null
        const isLast = index === items.length - 1
        return (
          <li key={`${log.createdStamp ?? "log"}-${index}`} className="relative">
            <span
              className={`absolute -left-[35px] top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 bg-white ${
                isLast ? "border-accent" : "border-line"
              }`}
              aria-hidden
            >
              {isLast ? <span className="h-1.5 w-1.5 rounded-full bg-accent" /> : null}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-sm font-bold text-ink">{actionLabel(log.action)}</p>
              {log.fromStatusId || log.toStatusId ? (
                <p className="flex items-center gap-1.5 text-[11px] text-slate">
                  {log.fromStatusId ? (
                    <span className="border border-line bg-mist px-1.5 py-0.5">
                      {statusMeta(log.fromStatusId).label}
                    </span>
                  ) : null}
                  {log.fromStatusId && log.toStatusId ? <span>→</span> : null}
                  {log.toStatusId ? (
                    <span className={`border px-1.5 py-0.5 ${toMeta?.badge ?? "border-line bg-mist"}`}>
                      {toMeta?.label ?? log.toStatusId}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate/80">
              {formatDateTime(log.createdStamp)} · {roleLabel(log.operatorRole, log.operatorUserLoginId)}
            </p>
            {log.comment ? (
              <p className="mt-2 max-w-2xl border-l-2 border-line bg-mist/60 px-3 py-2 text-[13px] leading-relaxed text-steel">
                {log.comment}
              </p>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
