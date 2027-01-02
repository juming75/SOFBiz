/**
 * ONB-1 平台商家入驻 BFF 类型（S5）。
 * 镜像 contracts/openapi/sof-erp-commerce.yaml 中 tag merchant-onboarding 的
 * Merchant* schema 与统一信封；OFBiz 为权威数据源，BFF 只做透传代理，
 * 因此这里保持宽松：时间戳为 string | null，未逐项收紧枚举。
 */

/** OFBiz carpai REST 统一响应信封。 */
export interface OfbizEnvelope<T = unknown> {
  code: number
  message?: string | null
  httpResponseStatus?: number | null
  data?: T
}

export type MerchantApplicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "REVIEWING"
  | "SUPPLEMENT"
  | "APPROVED"
  | "REJECTED"
  | "PROVISIONING"
  | "ACTIVE"
  | "PROV_FAILED"
  | string

export type MerchantStoreType = "FACTORY" | "DEALER" | "CATEGORY" | string

export interface ApplicationCategory {
  categoryCode?: string | null
  categoryName?: string | null
  [key: string]: unknown
}

export interface MerchantQualification {
  qualificationId?: string | null
  applicationId?: string | null
  qualType?: string | null
  fileName?: string | null
  mimeType?: string | null
  fileSize?: number | null
  contentLocation?: string | null
  fileHashSha256?: string | null
  statusId?: string | null
  expireDate?: string | null
  reviewNote?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
  [key: string]: unknown
}

export interface ReviewLogEntry {
  reviewLogId?: string | null
  applicationId?: string | null
  action?: string | null
  fromStatusId?: string | null
  toStatusId?: string | null
  operatorUserLoginId?: string | null
  operatorRole?: "APPLICANT" | "REVIEWER" | "SYSTEM" | string | null
  comment?: string | null
  createdStamp?: string | null
  [key: string]: unknown
}

export interface MerchantApplication {
  applicationId?: string | null
  applicationNo?: string | null
  applicantUserLoginId?: string | null
  contactPartyId?: string | null
  merchantPartyId?: string | null
  shopName?: string | null
  storeType?: MerchantStoreType | null
  uscc?: string | null
  businessLicenseNo?: string | null
  enterpriseName?: string | null
  legalPersonName?: string | null
  registeredAddress?: string | null
  contactName?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
  brandNames?: string | null
  categoryCodes?: string | null
  agreementAccepted?: "Y" | "N" | string | null
  statusId?: MerchantApplicationStatus | null
  submittedAt?: string | null
  reviewedAt?: string | null
  decidedAt?: string | null
  activatedAt?: string | null
  reviewerUserLoginId?: string | null
  reviewComment?: string | null
  supplementNote?: string | null
  provisionRef?: string | null
  provisionError?: string | null
  createdDate?: string | null
  lastUpdatedStamp?: string | null
  [key: string]: unknown
}

export interface MerchantApplicationDetail extends MerchantApplication {
  categories?: ApplicationCategory[]
  qualifications?: MerchantQualification[]
  logs?: ReviewLogEntry[]
}

/** 创建/更新/补正重提共用请求体；草稿场景字段全部可选。 */
export interface SaveApplicationRequest {
  shopName?: string
  storeType?: MerchantStoreType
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
  agreementAccepted?: "Y" | "N" | "true" | "false" | "1" | "0" | string
  /** 仅创建接口使用：true 时建草稿后立即尝试提交。 */
  submit?: boolean
  [key: string]: unknown
}

export interface QualificationRegisterRequest {
  applicationNo: string
  /** 短码（BUSINESS_LICENSE）或枚举 ID（MQT_BUSINESS_LICENSE）均可。 */
  qualType: string
  fileName: string
  mimeType?: string
  fileSize?: number
  contentLocation?: string
  fileHashSha256?: string
  expireDate?: string
  [key: string]: unknown
}

export interface ReviewActionRequest {
  /** 补正要求/驳回时必填；受理/通过时可选。 */
  comment?: string
  [key: string]: unknown
}

export interface OnboardingConfigStoreType {
  code?: MerchantStoreType
  enumId?: string
  name?: string
  tmallMapping?: string
  requiredQualTypes?: string[]
  description?: string
  [key: string]: unknown
}

export interface OnboardingConfigQualType {
  code?: string
  enumId?: string
  name?: string
  [key: string]: unknown
}

export interface OnboardingConfigAgreement {
  version?: string
  title?: string
  acceptedRequired?: boolean
  [key: string]: unknown
}

export interface OnboardingConfig {
  storeTypes?: OnboardingConfigStoreType[]
  qualTypes?: OnboardingConfigQualType[]
  categoryPresets?: ApplicationCategory[]
  agreement?: OnboardingConfigAgreement
  feeNote?: string
  processSteps?: string[]
  [key: string]: unknown
}

/** GET /merchant/applications/mine 查询参数（当前 OFBiz 实现主要返回全量）。 */
export interface MyApplicationsQuery {
  status?: string
  keyword?: string
  page?: number | string
  pageSize?: number | string
}

/** GET /merchant/review/applications 审核队列查询参数。 */
export interface ReviewQueueQuery {
  status?: string
  storeType?: string
  keyword?: string
  page?: number | string
  pageSize?: number | string
}

export interface MerchantApplicationEnvelopeData {
  application: MerchantApplication
}

export interface MerchantApplicationDetailEnvelopeData {
  application: MerchantApplicationDetail
}

export interface MerchantApplicationListEnvelopeData {
  applications: MerchantApplication[]
  count?: number
}

export interface MerchantReviewQueueEnvelopeData {
  applications: MerchantApplication[]
  total?: number
  page?: number
  pageSize?: number
}

export interface MerchantQualificationEnvelopeData {
  qualification: MerchantQualification
}

export interface MerchantQualificationListEnvelopeData {
  qualifications: MerchantQualification[]
}

export interface MerchantProvisionEnvelopeData {
  application: MerchantApplication
  provisioned?: boolean
  replayed?: boolean
}

/**
 * 客户端方法统一返回：保留上游 HTTP 状态（创建为 201）与完整信封，
 * 路由据此 res.status(httpStatus).json(envelope) 透传。
 */
export interface MerchantCallResult<T = unknown> {
  httpStatus: number
  envelope: OfbizEnvelope<T>
}
