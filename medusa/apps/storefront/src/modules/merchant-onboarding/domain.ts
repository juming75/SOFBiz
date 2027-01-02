/**
 * ONB-1 纯前端领域规则：状态文案/配色、兜底配置、本地即时校验、展示格式化。
 * 提交级强校验以后端 42259 聚合结果为准，本文件的校验仅用于填写过程提示。
 */

import type { OnbConfig, OnbStatusId, SaveApplicationRequest } from "./types"

/** 申请状态中文映射与徽标配色（工业蓝/钢灰体系，语义色克制使用）。 */
export const STATUS_META: Record<
  string,
  { label: string; badge: string; dot: string; description: string }
> = {
  DRAFT: {
    label: "草稿",
    badge: "border-line bg-mist text-slate",
    dot: "bg-slate",
    description: "申请尚未提交，可继续编辑后提交审核。",
  },
  SUBMITTED: {
    label: "已提交 · 待受理",
    badge: "border-[#b9d2ea] bg-[#eef5fb] text-[#1c5d99]",
    dot: "bg-[#2f78b7]",
    description: "申请已进入平台队列，等待审核员受理。",
  },
  REVIEWING: {
    label: "审核中",
    badge: "border-[#b9d2ea] bg-[#eef5fb] text-[#1c5d99]",
    dot: "bg-[#2f78b7]",
    description: "审核员正在核验企业资质与经营材料。",
  },
  SUPPLEMENT: {
    label: "待补正",
    badge: "border-[#f0d9a8] bg-[#fdf6e7] text-[#8a5a00]",
    dot: "bg-[#d39a1f]",
    description: "审核员要求补充或修改材料，请在本页下方补正后重新提交。",
  },
  APPROVED: {
    label: "审核通过 · 待开通",
    badge: "border-[#bfe3cd] bg-[#edf9f1] text-[#1d7a43]",
    dot: "bg-[#27a35b]",
    description: "资质审核已通过，平台正在编排卖家店铺开通。",
  },
  PROVISIONING: {
    label: "开店处理中",
    badge: "border-[#b9d2ea] bg-[#eef5fb] text-[#1c5d99]",
    dot: "bg-[#2f78b7]",
    description: "正在创建企业主体、卖家角色与产品店铺，请稍候刷新。",
  },
  ACTIVE: {
    label: "已开店",
    badge: "border-[#bfe3cd] bg-[#edf9f1] text-[#1d7a43]",
    dot: "bg-[#27a35b]",
    description: "卖家店铺已开通，可使用入驻账号登录卖家工作台。",
  },
  PROV_FAILED: {
    label: "开店异常 · 平台重试中",
    badge: "border-[#f3c6c6] bg-[#fdeeee] text-[#b42318]",
    dot: "bg-[#d92d20]",
    description: "开店编排出现异常，平台正在自动/人工重试，申请人无需重复提交。",
  },
  REJECTED: {
    label: "已驳回",
    badge: "border-[#f3c6c6] bg-[#fdeeee] text-[#b42318]",
    dot: "bg-[#d92d20]",
    description: "本次入驻申请未通过审核，可根据驳回意见重新准备材料后新建申请。",
  },
}

export function statusMeta(statusId: string | undefined | null) {
  return (
    STATUS_META[statusId as OnbStatusId] ?? {
      label: statusId || "未知状态",
      badge: "border-line bg-mist text-slate",
      dot: "bg-slate",
      description: "",
    }
  )
}

/** 招商首页兜底配置：BFF 不可用时仍保证 /sell 可打开（真实申请/状态仍走接口）。 */
export const FALLBACK_CONFIG: OnbConfig = {
  storeTypes: [
    {
      code: "FACTORY",
      enumId: "MST_FACTORY",
      name: "工厂/品牌店",
      tmallMapping: "对标天猫旗舰店（自产/自有品牌）",
      description: "适合生产型企业与自有品牌方，突出工厂直供、品牌授权与工业许可。",
      requiredQualTypes: ["BUSINESS_LICENSE"],
    },
    {
      code: "DEALER",
      enumId: "MST_DEALER",
      name: "授权经销店",
      tmallMapping: "对标天猫专卖店（品牌授权经销）",
      description: "适合取得品牌授权的区域/行业经销商，需登记品牌授权书材料。",
      requiredQualTypes: ["BUSINESS_LICENSE", "BRAND_AUTH"],
    },
    {
      code: "CATEGORY",
      enumId: "MST_CATEGORY",
      name: "工业品专营店",
      tmallMapping: "对标天猫专营店/卖场（多品牌类目经营）",
      description: "适合多品牌、多类目综合经营的工业品商家，需明确主营类目。",
      requiredQualTypes: ["BUSINESS_LICENSE"],
    },
  ],
  qualTypes: [
    { code: "BUSINESS_LICENSE", enumId: "MQT_BUSINESS_LICENSE", name: "营业执照" },
    { code: "BRAND_AUTH", enumId: "MQT_BRAND_AUTH", name: "品牌授权书" },
    { code: "PRODUCTION_LICENSE", enumId: "MQT_PRODUCTION_LICENSE", name: "生产/工业许可证" },
    { code: "ISO_CERT", enumId: "MQT_ISO_CERT", name: "体系认证证书" },
    { code: "LEGAL_PERSON_ID", enumId: "MQT_LEGAL_PERSON_ID", name: "法人/经办人身份证明" },
    { code: "OTHER", enumId: "MQT_OTHER", name: "其他补充材料" },
  ],
  categoryPresets: [
    { code: "SEN", categoryName: "传感器与物联网终端" },
    { code: "CBL", categoryName: "线缆与连接" },
    { code: "CTN", categoryName: "纸箱包装" },
    { code: "STL", categoryName: "钢材与金属材料" },
    { code: "MRO", categoryName: "MRO 工业品" },
    { code: "LOG", categoryName: "物流与仓储设备" },
  ],
  agreement: {
    version: "ONB-1-DRAFT",
    title: "SOFBiz 平台商家入驻服务协议（占位文本）",
    acceptedRequired: true,
  },
  feeNote:
    "ONB-1 试点期平台暂免收入驻费与年费；保证金、技术服务费（佣金）与分账规则将在 ONB-3 经财务与法务评审后公示，当前页面不构成收费承诺。",
  processSteps: [
    "提交入驻申请与企业资质",
    "平台受理并审核材料（可发起补正）",
    "审核通过后幂等开通卖家店铺",
    "登录卖家工作台开始经营",
  ],
}

/** 资质类型归一化：兼容提交用短码与查询返回的 OFBiz 枚举 ID（MQT_ 前缀）。 */
export function normalizeQualType(raw: string): string {
  const code = (raw ?? "").trim()
  return code.startsWith("MQT_") ? code.slice(4) : code
}

/** USCC 字符集（GB 32100-2015，去除 I/O/S/V/Z）。 */
const USCC_CHARSET = "0123456789ABCDEFGHJKLMNPQRTUWXY"
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]

export interface FieldCheck {
  valid: boolean
  message?: string
}

/** 校验 18 位统一社会信用代码：字符集 + 第 18 位加权校验码。 */
export function checkUscc(raw: string): FieldCheck {
  const uscc = (raw ?? "").trim().toUpperCase()
  if (!uscc) return { valid: false, message: "请填写统一社会信用代码" }
  if (uscc.length !== 18) return { valid: false, message: "统一社会信用代码应为 18 位" }
  for (const ch of uscc) {
    if (!USCC_CHARSET.includes(ch)) {
      return { valid: false, message: "包含非法字符（不含 I/O/S/V/Z 等）" }
    }
  }
  let sum = 0
  for (let i = 0; i < 17; i += 1) {
    sum += USCC_CHARSET.indexOf(uscc[i]) * USCC_WEIGHTS[i]
  }
  const expected = USCC_CHARSET[(31 - (sum % 31)) % 31]
  if (uscc[17] !== expected) {
    return { valid: false, message: "校验位不正确，请核对后重填" }
  }
  return { valid: true }
}

/** 手机号 1[3-9] + 9 位；或座机 0xx-xxxxxxxx / 0xxxxxxxx。 */
export function checkPhone(raw: string): FieldCheck {
  const phone = (raw ?? "").trim()
  if (!phone) return { valid: false, message: "请填写联系电话" }
  const mobile = /^1[3-9]\d{9}$/
  const landline = /^0\d{2,3}-?\d{7,8}$/
  if (!mobile.test(phone) && !landline.test(phone)) {
    return { valid: false, message: "请输入 11 位手机号或区号-座机号" }
  }
  return { valid: true }
}

export function checkEmail(raw: string): FieldCheck {
  const email = (raw ?? "").trim()
  if (!email) return { valid: false, message: "请填写联系邮箱" }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { valid: false, message: "邮箱格式不正确" }
  }
  return { valid: true }
}

export function requiredText(raw: string | undefined | null, label: string): FieldCheck {
  if (!raw || !raw.trim()) return { valid: false, message: `请填写${label}` }
  return { valid: true }
}

/** 提交前的本地整表校验（分步填写时也可只校验当前步字段）。 */
export function validateApplication(form: SaveApplicationRequest): string[] {
  const errors: string[] = []
  const push = (check: FieldCheck) => {
    if (!check.valid && check.message) errors.push(check.message)
  }
  push(requiredText(form.shopName, "店铺名称"))
  push(requiredText(form.storeType, "店铺类型"))
  push(checkUscc(form.uscc ?? ""))
  push(requiredText(form.enterpriseName, "企业名称"))
  push(requiredText(form.legalPersonName, "法定代表人"))
  push(requiredText(form.contactName, "联系人姓名"))
  push(checkPhone(form.contactPhone ?? ""))
  push(checkEmail(form.contactEmail ?? ""))
  if (!form.categoryCodes?.trim()) errors.push("请至少选择一个经营类目")
  if (form.agreementAccepted !== "Y") errors.push("请阅读并勾选入驻协议")
  return errors
}

/** 42259 聚合错误 message 按中文分号拆成逐条。 */
export function splitServerErrors(message: string | undefined | null): string[] {
  if (!message) return ["提交失败，请根据提示检查表单后重试"]
  return message
    .split(/[；;]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/** 时间展示：后端时间戳可能是 ISO 或 OFBiz 默认格式，统一做宽容解析。 */
export function formatDateTime(value: string | undefined | null): string {
  if (!value) return "—"
  const normalized = value.includes("T") ? value : value.replace(" ", "T")
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`
}

/** 字节大小转可读文案。 */
export function formatFileSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "未登记大小"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/** 类目码/名称逗号串 → 配对数组（名称缺失时回退为码本身）。 */
export function pairCategories(
  codes: string | undefined,
  names: string | undefined
): Array<{ code: string; name: string }> {
  const codeList = (codes ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  const nameList = (names ?? "").split(",").map((s) => s.trim())
  return codeList.map((code, index) => ({ code, name: nameList[index] || code }))
}

/** 把已选类目数组序列化为契约要求的同序逗号串。 */
export function serializeCategories(
  selected: Array<{ code: string; name: string }>
): { categoryCodes: string; categoryNames: string } {
  return {
    categoryCodes: selected.map((item) => item.code).join(","),
    categoryNames: selected.map((item) => item.name).join(","),
  }
}
