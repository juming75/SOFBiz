/**
 * ONB-1「平台商家入驻」Admin 审核台共享类型与中文映射。
 * 仅用于 medusa/apps/backend/src/admin 下的审核队列页与详情页，
 * 字段对齐 BFF 同源前缀 /admin/onboarding 的统一信封 data 载荷（见 contracts/mappings/merchant-onboarding.md）。
 */

/** 店型：工厂品牌店 / 授权经销店 / 工业品专营店 */
export type OnbStoreType = "FACTORY" | "DEALER" | "CATEGORY" | (string & {})

/** 入驻申请九态状态机 */
export type OnbApplicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "REVIEWING"
  | "SUPPLEMENT"
  | "APPROVED"
  | "PROVISIONING"
  | "ACTIVE"
  | "PROV_FAILED"
  | "REJECTED"
  | (string & {})

/** 审核队列列表项（Application） */
export interface OnbApplicationListItem {
  applicationId?: string | null
  applicationNo: string
  shopName?: string | null
  storeType?: OnbStoreType | null
  uscc?: string | null
  /** 契约列表字段之外，详情主体信息需要执照号，BFF 详情可能回传 */
  businessLicenseNo?: string | null
  enterpriseName?: string | null
  legalPersonName?: string | null
  registeredAddress?: string | null
  contactName?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
  brandNames?: string | null
  categoryCodes?: string | null
  agreementAccepted?: string | boolean | null
  statusId?: OnbApplicationStatus | null
  submittedAt?: string | null
  reviewedAt?: string | null
  decidedAt?: string | null
  activatedAt?: string | null
  reviewerUserLoginId?: string | null
  reviewComment?: string | null
  supplementNote?: string | null
  merchantPartyId?: string | null
  /** 开通产物 JSON 字符串（party/store/profile/hint） */
  provisionRef?: string | null
  provisionError?: string | null
  createdDate?: string | null
  [key: string]: unknown
}

/** 经营类目子表行 */
export interface OnbApplicationCategory {
  categoryCode: string
  categoryName?: string | null
}

/** 资质材料元数据（ONB-1 不接收文件流，仅登记元数据） */
export interface OnbQualification {
  qualificationId: string
  qualType: string
  fileName?: string | null
  mimeType?: string | null
  fileSize?: number | string | null
  statusId?: string | null
  expireDate?: string | null
  reviewNote?: string | null
  createdDate?: string | null
}

/** 审核流水（append-only） */
export interface OnbReviewLog {
  reviewLogId: string
  action: string
  fromStatusId?: string | null
  toStatusId?: string | null
  operatorUserLoginId?: string | null
  operatorRole?: string | null
  comment?: string | null
  createdStamp?: string | null
}

/** 申请详情（ApplicationDetail）：主表字段 + 类目 / 资质 / 流水 */
export interface OnbApplicationDetail extends OnbApplicationListItem {
  categories?: OnbApplicationCategory[] | null
  qualifications?: OnbQualification[] | null
  logs?: OnbReviewLog[] | null
}

/** GET /admin/onboarding/applications 的 data */
export interface OnbApplicationListData {
  applications: OnbApplicationListItem[]
  total: number
  page: number
  pageSize: number
}

/** GET /admin/onboarding/applications/{applicationNo} 的 data */
export interface OnbApplicationDetailData {
  application: OnbApplicationDetail
}

/** GET /admin/onboarding/config 的 data（审核台仅做容错读取） */
export interface OnbConfigData {
  categoryPresets?: Array<{
    code?: string
    categoryCode?: string
    name?: string
    categoryName?: string
  }>
  [key: string]: unknown
}

/** 队列状态 Tab 定义（value=ALL 时不传 status） */
export const QUEUE_STATUS_TABS: Array<{ value: string; label: string; status?: string }> = [
  { value: "ALL", label: "全部" },
  { value: "SUBMITTED", label: "待受理", status: "SUBMITTED" },
  { value: "REVIEWING", label: "审核中", status: "REVIEWING" },
  { value: "SUPPLEMENT", label: "待补正", status: "SUPPLEMENT" },
  { value: "ACTIVE", label: "已开店", status: "ACTIVE" },
  { value: "PROV_FAILED", label: "开店失败", status: "PROV_FAILED" },
  { value: "REJECTED", label: "已驳回", status: "REJECTED" },
]

/** 店型筛选项 */
export const STORE_TYPE_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "全部店型" },
  { value: "FACTORY", label: "工厂品牌店" },
  { value: "DEALER", label: "授权经销店" },
  { value: "CATEGORY", label: "工业品专营店" },
]

/** 状态中文文案（色调见 badges.tsx） */
export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "草稿",
  SUBMITTED: "待受理",
  REVIEWING: "审核中",
  SUPPLEMENT: "待补正",
  APPROVED: "已通过待开店",
  PROVISIONING: "开店中",
  ACTIVE: "已开店",
  PROV_FAILED: "开店失败",
  REJECTED: "已驳回",
}

/** 店型中文 */
export const STORE_TYPE_LABEL: Record<string, string> = {
  FACTORY: "工厂品牌店",
  DEALER: "授权经销店",
  CATEGORY: "工业品专营店",
}

/** 资质类型中文，兼容 MQT_* 枚举 ID 与短码 */
export const QUAL_TYPE_LABEL: Record<string, string> = {
  MQT_BUSINESS_LICENSE: "营业执照",
  MQT_LEGAL_ID: "法人身份证",
  MQT_BANK_PERMIT: "开户许可",
  MQT_BRAND_AUTH: "品牌授权书",
  MQT_INDUSTRY_LICENSE: "行业许可",
  MQT_OTHER: "其他",
  BUSINESS_LICENSE: "营业执照",
  LEGAL_ID: "法人身份证",
  BANK_PERMIT: "开户许可",
  BRAND_AUTH: "品牌授权书",
  INDUSTRY_LICENSE: "行业许可",
  OTHER: "其他",
}

/** 资质状态中文（首期登记即 VALID，其余为后续审核预留） */
export const QUAL_STATUS_LABEL: Record<string, string> = {
  VALID: "有效",
  PENDING: "待审核",
  APPROVED: "已通过",
  REJECTED: "已驳回",
  EXPIRED: "已过期",
}

/** 审核流水动作中文（与 CarpaiMerchantOnboardingServices.appendLog 的 action 对齐） */
export const LOG_ACTION_LABEL: Record<string, string> = {
  CREATE: "创建草稿",
  SUBMIT: "提交申请",
  RESUBMIT: "补正重提",
  ACCEPT: "受理",
  SUPPLEMENT_REQUEST: "要求补正",
  APPROVE: "审核通过",
  REJECT: "驳回",
  PROVISION: "开店编排",
  PROVISION_RETRY: "重试开通",
}

/** 流水操作人角色中文 */
export const OPERATOR_ROLE_LABEL: Record<string, string> = {
  APPLICANT: "申请人",
  REVIEWER: "审核员",
  SYSTEM: "系统",
}

export function statusLabel(status?: string | null): string {
  if (!status) return "未知"
  return STATUS_LABEL[status] ?? status
}

export function storeTypeLabel(storeType?: string | null): string {
  if (!storeType) return "-"
  return STORE_TYPE_LABEL[storeType] ?? storeType
}

export function qualTypeLabel(qualType?: string | null): string {
  if (!qualType) return "其他"
  return QUAL_TYPE_LABEL[qualType] ?? qualType
}

export function qualStatusLabel(statusId?: string | null): string {
  if (!statusId) return "-"
  return QUAL_STATUS_LABEL[statusId] ?? statusId
}

export function logActionLabel(action?: string | null): string {
  if (!action) return "操作"
  return LOG_ACTION_LABEL[action] ?? action
}

export function operatorRoleLabel(role?: string | null): string {
  if (!role) return ""
  return OPERATOR_ROLE_LABEL[role] ?? role
}
