/**
 * ONB-1 平台商家入驻：Storefront 侧类型定义。
 * 字段与 contracts/mappings/merchant-onboarding.md §3 的 BFF 契约保持一致；
 * 全部业务数据以 OFBiz 为权威，本模块只做展示与提交。
 */

/** 统一响应信封（BFF 透传 OFBiz 信封）：code === 0 成功，其余为业务错误码。 */
export interface OnbEnvelope<T> {
  code: number
  message?: string
  httpResponseStatus?: number
  data?: T
}

/** 入驻配置：GET /store/onboarding/config → data。 */
export interface OnbConfig {
  storeTypes: OnbStoreType[]
  qualTypes: OnbQualType[]
  categoryPresets: OnbCategoryPreset[]
  agreement: OnbAgreement | null
  feeNote?: string
  processSteps: string[]
}

export interface OnbStoreType {
  /** 短码：FACTORY / DEALER / CATEGORY */
  code: string
  /** OFBiz 枚举 ID，如 MST_FACTORY */
  enumId?: string
  name: string
  /** 对应天猫店型的说明文案 */
  tmallMapping?: string
  /** 该店型差异化必填资质短码，如 BUSINESS_LICENSE / BRAND_AUTH */
  requiredQualTypes?: string[]
  description?: string
}

export interface OnbQualType {
  /** 短码：BUSINESS_LICENSE / BRAND_AUTH 等 */
  code: string
  /** OFBiz 枚举 ID，如 MQT_BUSINESS_LICENSE */
  enumId?: string
  name: string
}

export interface OnbCategoryPreset {
  code: string
  categoryName?: string
  name?: string
}

export interface OnbAgreement {
  version?: string
  title?: string
  acceptedRequired?: boolean
}

/**
 * 申请保存/提交体：所有字段可选，最终由后端在 submit/supplement 时强校验。
 * 类目使用「逗号分隔码串 + 同序名称串」双字段，与契约一致。
 */
export interface SaveApplicationRequest {
  shopName?: string
  storeType?: string
  uscc?: string
  businessLicenseNo?: string
  enterpriseName?: string
  legalPersonName?: string
  registeredAddress?: string
  contactName?: string
  contactPhone?: string
  contactEmail?: string
  brandNames?: string
  categoryCodes?: string
  categoryNames?: string
  agreementAccepted?: "Y" | "N"
  /** 仅创建草稿时可用：true 表示创建后直接提交（本前端统一走 /submit，不传该字段）。 */
  submit?: boolean
}

export interface OnbCategory {
  categoryCode: string
  categoryName?: string
}

export interface OnbQualification {
  qualificationId?: string
  applicationNo?: string
  qualType: string
  qualTypeName?: string
  fileName: string
  mimeType?: string
  fileSize?: number
  statusId?: string
  reviewNote?: string
  createdDate?: string
}

export interface OnbReviewLog {
  action: string
  fromStatusId?: string
  toStatusId?: string
  operatorRole?: string
  operatorUserLoginId?: string
  comment?: string
  createdStamp?: string
}

/** 申请单（列表项与详情共用；详情额外带 categories/qualifications/logs）。 */
export interface OnbApplication {
  applicationId?: string
  applicationNo: string
  statusId: OnbStatusId | string
  shopName?: string
  storeType?: string
  uscc?: string
  businessLicenseNo?: string
  enterpriseName?: string
  legalPersonName?: string
  registeredAddress?: string
  contactName?: string
  contactPhone?: string
  contactEmail?: string
  brandNames?: string
  categoryCodes?: string
  categoryNames?: string
  agreementAccepted?: string
  merchantPartyId?: string
  reviewerUserLoginId?: string
  reviewComment?: string
  supplementNote?: string
  provisionError?: string
  submittedAt?: string
  reviewedAt?: string
  decidedAt?: string
  activatedAt?: string
  createdByUserLogin?: string
  createdDate?: string
  lastUpdatedStamp?: string
  categories?: OnbCategory[]
  qualifications?: OnbQualification[]
  logs?: OnbReviewLog[]
  /** 后端可能增补的投影字段，保留索引签名避免严格模式下访问报错。 */
  [key: string]: unknown
}

export type OnbStatusId =
  | "DRAFT"
  | "SUBMITTED"
  | "REVIEWING"
  | "SUPPLEMENT"
  | "APPROVED"
  | "PROVISIONING"
  | "ACTIVE"
  | "PROV_FAILED"
  | "REJECTED"

export interface RegisterQualificationRequest {
  applicationNo: string
  qualType: string
  fileName: string
  mimeType?: string
  fileSize?: number
}

/** 业务错误：携带 BFF/OFBiz 错误码（42259/40916/40433/40311/50001 等）。 */
export class OnbApiError extends Error {
  readonly code: number
  readonly httpStatus: number

  constructor(code: number, message: string, httpStatus: number) {
    super(message)
    this.name = "OnbApiError"
    this.code = code
    this.httpStatus = httpStatus
  }
}

/**
 * Server Action 统一返回形态：
 * 跨 Server/Client 边界时自定义 Error 的 code 属性不一定被保留，
 * 因此数据访问层把错误归一化为结果联合，前端按 code 做分支展示。
 */
export type OnbActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: number; message: string; httpStatus: number }

export const DRAFT_STORAGE_KEY = "sofbiz_onb_draft_no"
