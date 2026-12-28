/**
 * 合规复核治理（Task 10 独立评审 P1-2 修复）：
 * `reviewedBy` 是 VERIFIED 规则参与强制拦截与成本承诺的责任锚点，
 * Medusa 管理端代理层必须用服务端会话身份强制覆盖请求体中的 reviewer，
 * 禁止持管理员会话者冒名任意财务账号。
 *
 * 信任边界：OFBiz REST 直连（冒烟/carpai-desk 服务账号 JWT）仍由 OFBiz
 * 服务接受 body.reviewer；浏览器管理端流量统一经过本代理，强制以会话为准。
 */

export const GOVERNED_REVIEWER_MAX_LENGTH = 64;

export interface GovernedReviewerInput {
  /** resolveSofbizActor(req)?.userLoginId —— 统一登录绑定的 OFBiz 账号（首选责任身份）。 */
  sessionUserLoginId?: string | null;
  /** Medusa auth_context.actor_id —— 未绑定 OFBiz 账号时的兜底身份。 */
  sessionActorId?: string | null;
  /** 请求体中客户端声称的 reviewer，仅用于审计比对，绝不作为最终值。 */
  bodyReviewer?: unknown;
}

export interface GovernedReviewer {
  reviewer: string | null;
  reviewerSource: "sofbiz_session" | "medusa_actor" | null;
  /** 客户端是否提交了与会话身份不同的 reviewer（冒名尝试/脏数据）。 */
  overridden: boolean;
  clientSupplied: string | null;
}

function normalizeIdentity(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, GOVERNED_REVIEWER_MAX_LENGTH);
}

export function resolveGovernedReviewer(input: GovernedReviewerInput): GovernedReviewer {
  const sessionUserLoginId = normalizeIdentity(input.sessionUserLoginId);
  const sessionActorId = normalizeIdentity(input.sessionActorId);
  const clientSupplied = normalizeIdentity(input.bodyReviewer);
  const reviewer = sessionUserLoginId ?? sessionActorId;
  const reviewerSource = sessionUserLoginId
    ? "sofbiz_session"
    : sessionActorId
      ? "medusa_actor"
      : null;
  return {
    reviewer,
    reviewerSource,
    clientSupplied,
    overridden: clientSupplied !== null && reviewer !== null && clientSupplied !== reviewer,
  };
}
