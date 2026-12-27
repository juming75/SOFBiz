import {
  ADAPTER_KEYS,
  CHANNEL_CODE_MAX_LENGTH,
  CHANNEL_CODE_PATTERN,
  CHANNEL_STATUSES,
  INVENTORY_MODES,
  LISTING_STATUSES,
  PLATFORM_TYPES,
  type ChannelAccountRecord,
  type ChannelListingRecord,
  type ChannelListingSnapshot,
  type ChannelValidationIssue,
  type InputValidationResult,
  type ValidationResult,
} from "./types"
import { isAllowedUrl } from "./rules"

/**
 * 渠道协同纯校验层：
 * - 渠道档案/Listing 输入校验与规范化（A2/A3/A5/A6）
 * - Listing 快照预检（A7，含覆盖字段白名单、URL/长度/枚举、禁止基础价/成本/库存）
 * - channel_account.config 禁止疑似密钥字段（只允许 credentialsRef 引用）
 * 所有函数不依赖数据库/容器，便于表驱动单测。
 */

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function readField(
  body: Record<string, unknown>,
  camel: string,
  snake: string
): { present: boolean; value: unknown } {
  if (hasOwn(body, camel)) return { present: true, value: body[camel] }
  if (hasOwn(body, snake)) return { present: true, value: body[snake] }
  return { present: false, value: undefined }
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && !value.trim())
}

function hasControlChars(value: string): boolean {
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === undefined || a === null || b === undefined || b === null) return false
  if (typeof a !== typeof b) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => deepEqual(item, b[index]))
  }
  if (typeof a === "object" && typeof b === "object") {
    const aObj = a as Record<string, unknown>
    const bObj = b as Record<string, unknown>
    const aKeys = Object.keys(aObj).filter((key) => aObj[key] !== undefined)
    const bKeys = Object.keys(bObj).filter((key) => bObj[key] !== undefined)
    if (aKeys.length !== bKeys.length) return false
    return aKeys.every((key) => deepEqual(aObj[key], bObj[key]))
  }
  return false
}

// ---------------------------------------------------------------------------
// 基础价/成本/库存覆盖拦截
// ---------------------------------------------------------------------------

const FORBIDDEN_OVERRIDE_EXACT = new Set([
  "baseprice",
  "basecost",
  "cost",
  "costprice",
  "purchaseprice",
  "price",
  "listprice",
  "regularprice",
  "saleprice",
  "originalprice",
  "inventory",
  "inventoryquantity",
  "stock",
  "stockquantity",
  "stockedquantity",
  "onhand",
  "reservedquantity",
  "availablequantity",
  "availabletopromise",
  "quantity",
])

const FORBIDDEN_OVERRIDE_FRAGMENTS = ["baseprice", "cost", "inventory", "stock"]

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_\-\s]/g, "")
}

/** 覆盖对象内部禁止出现的键（基础价/成本/库存） */
export function isForbiddenOverrideKey(key: string): boolean {
  const normalized = normalizeKey(key)
  if (FORBIDDEN_OVERRIDE_EXACT.has(normalized)) return true
  return FORBIDDEN_OVERRIDE_FRAGMENTS.some((fragment) => normalized.includes(fragment))
}

/** Listing 顶层请求禁止出现的键（priceOverride 渠道价格策略除外） */
export function isForbiddenTopLevelListingKey(key: string): boolean {
  const normalized = normalizeKey(key)
  if (normalized === "priceoverride") return false
  if (normalized === "mediaoverride" || normalized === "attributeoverrides") return false
  if (isForbiddenOverrideKey(key)) return true
  return ["price", "cost", "stock", "inventory"].some((fragment) => normalized.includes(fragment))
}

function collectForbiddenTopLevelKeys(
  body: Record<string, unknown>,
  errors: ChannelValidationIssue[]
): void {
  for (const key of Object.keys(body)) {
    if (isForbiddenTopLevelListingKey(key)) {
      errors.push({
        field: key,
        message: `不允许通过渠道 Listing 覆盖基础价/成本/库存字段: ${key}`,
      })
    }
  }
}

// ---------------------------------------------------------------------------
// channel_account.config 校验
// ---------------------------------------------------------------------------

const SECRET_KEY_FRAGMENTS = [
  "secret",
  "password",
  "passwd",
  "token",
  "privatekey",
  "apikey",
  "credential",
  "authorization",
  "signingkey",
  "accesskey",
]

export function isSensitiveConfigKey(key: string): boolean {
  const normalized = normalizeKey(key)
  return SECRET_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))
}

function collectSensitiveConfigPaths(
  value: unknown,
  path: string,
  out: string[],
  depth = 0
): void {
  if (depth > 6) return
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectSensitiveConfigPaths(item, `${path}[${index}]`, out, depth + 1))
    return
  }
  if (!isPlainObject(value)) return
  for (const [key, child] of Object.entries(value)) {
    const nextPath = path ? `${path}.${key}` : key
    if (isSensitiveConfigKey(key)) out.push(nextPath)
    collectSensitiveConfigPaths(child, nextPath, out, depth + 1)
  }
}

function validateConfigJsonValue(
  value: unknown,
  path: string,
  errors: ChannelValidationIssue[],
  depth = 0
): void {
  if (depth > 5) {
    errors.push({ field: path, message: "config 嵌套层级过深（最多 5 层）" })
    return
  }
  if (value === null || typeof value === "boolean") return
  if (typeof value === "string") {
    if (value.length > 1024) {
      errors.push({ field: path, message: "config 字符串长度不能超过 1024" })
    }
    return
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      errors.push({ field: path, message: "config 数值必须为有限数字" })
    }
    return
  }
  if (Array.isArray(value)) {
    if (value.length > 100) {
      errors.push({ field: path, message: "config 数组不能超过 100 项" })
    }
    value.forEach((item, index) => validateConfigJsonValue(item, `${path}[${index}]`, errors, depth + 1))
    return
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value)
    if (entries.length > 50) {
      errors.push({ field: path, message: "config 对象字段不能超过 50 个" })
    }
    for (const [key, child] of entries) {
      validateConfigJsonValue(child, path ? `${path}.${key}` : key, errors, depth + 1)
    }
    return
  }
  errors.push({ field: path, message: "config 只允许 JSON 可序列化值" })
}

const MOCK_PUBLISH_OUTCOMES = ["success", "rejected", "failed", "timeout"]
const MOCK_UNPUBLISH_OUTCOMES = ["success", "failed"]
const MOCK_STOCK_OUTCOMES = ["success", "failed"]

function validateConfigFields(
  config: Record<string, unknown>,
  errors: ChannelValidationIssue[]
): void {
  if (hasOwn(config, "autoPublishUpdates") && typeof config.autoPublishUpdates !== "boolean") {
    errors.push({ field: "config.autoPublishUpdates", message: "autoPublishUpdates 必须为布尔值" })
  }
  if (hasOwn(config, "stockBuffer")) {
    const buffer = config.stockBuffer
    if (typeof buffer !== "number" || !Number.isFinite(buffer) || buffer < 0) {
      errors.push({ field: "config.stockBuffer", message: "stockBuffer 必须为 >=0 的数字" })
    }
  }
  if (hasOwn(config, "requiredCategory") && typeof config.requiredCategory !== "boolean") {
    errors.push({ field: "config.requiredCategory", message: "requiredCategory 必须为布尔值" })
  }
  if (hasOwn(config, "requiredAttributes")) {
    const attrs = config.requiredAttributes
    if (
      !Array.isArray(attrs) ||
      attrs.length > 20 ||
      attrs.some((item) => typeof item !== "string" || !item.trim() || item.trim().length > 64)
    ) {
      errors.push({
        field: "config.requiredAttributes",
        message: "requiredAttributes 必须为不超过 20 项的非空字符串数组（每项 ≤64）",
      })
    }
  }
  const minMedia = hasOwn(config, "minMedia") ? config.minMedia : undefined
  const maxMedia = hasOwn(config, "maxMedia") ? config.maxMedia : undefined
  if (minMedia !== undefined && (!isInteger(minMedia) || minMedia < 0 || minMedia > 20)) {
    errors.push({ field: "config.minMedia", message: "minMedia 必须为 0-20 的整数" })
  }
  if (maxMedia !== undefined && (!isInteger(maxMedia) || maxMedia < 0 || maxMedia > 20)) {
    errors.push({ field: "config.maxMedia", message: "maxMedia 必须为 0-20 的整数" })
  }
  if (isInteger(minMedia) && isInteger(maxMedia) && minMedia > maxMedia) {
    errors.push({ field: "config.minMedia", message: "minMedia 不能大于 maxMedia" })
  }
  if (hasOwn(config, "maxTitleLength")) {
    const value = config.maxTitleLength
    if (!isInteger(value) || value < 1 || value > 500) {
      errors.push({ field: "config.maxTitleLength", message: "maxTitleLength 必须为 1-500 的整数" })
    }
  }
  if (hasOwn(config, "maxDescriptionLength")) {
    const value = config.maxDescriptionLength
    if (!isInteger(value) || value < 1 || value > 20000) {
      errors.push({
        field: "config.maxDescriptionLength",
        message: "maxDescriptionLength 必须为 1-20000 的整数",
      })
    }
  }
  if (hasOwn(config, "callbackUrl") && !isAllowedUrl(config.callbackUrl)) {
    errors.push({
      field: "config.callbackUrl",
      message: "callbackUrl 仅允许 http(s):// 或站内绝对路径",
    })
  }
  if (hasOwn(config, "mockValidate") && typeof config.mockValidate !== "boolean") {
    errors.push({ field: "config.mockValidate", message: "mockValidate 必须为布尔值" })
  }
  if (
    hasOwn(config, "mockPublish") &&
    (typeof config.mockPublish !== "string" || !MOCK_PUBLISH_OUTCOMES.includes(config.mockPublish))
  ) {
    errors.push({
      field: "config.mockPublish",
      message: `mockPublish 仅允许 ${MOCK_PUBLISH_OUTCOMES.join("/")}`,
    })
  }
  if (
    hasOwn(config, "mockUnpublish") &&
    (typeof config.mockUnpublish !== "string" || !MOCK_UNPUBLISH_OUTCOMES.includes(config.mockUnpublish))
  ) {
    errors.push({
      field: "config.mockUnpublish",
      message: `mockUnpublish 仅允许 ${MOCK_UNPUBLISH_OUTCOMES.join("/")}`,
    })
  }
  if (
    hasOwn(config, "mockStock") &&
    (typeof config.mockStock !== "string" || !MOCK_STOCK_OUTCOMES.includes(config.mockStock))
  ) {
    errors.push({
      field: "config.mockStock",
      message: `mockStock 仅允许 ${MOCK_STOCK_OUTCOMES.join("/")}`,
    })
  }
  if (hasOwn(config, "mockError") && (typeof config.mockError !== "string" || config.mockError.length > 200)) {
    errors.push({ field: "config.mockError", message: "mockError 必须为 ≤200 的字符串" })
  }
}

export function validateChannelConfig(
  value: unknown
): { ok: true; value: Record<string, unknown> | null } | { ok: false; errors: ChannelValidationIssue[] } {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (!isPlainObject(value)) {
    return { ok: false, errors: [{ field: "config", message: "config 必须为 JSON 对象" }] }
  }
  const errors: ChannelValidationIssue[] = []
  const sensitivePaths: string[] = []
  collectSensitiveConfigPaths(value, "", sensitivePaths)
  for (const path of sensitivePaths) {
    errors.push({
      field: `config.${path}`,
      message: `config 不允许保存疑似密钥字段 ${path}，请使用 credentialsRef 引用环境变量`,
    })
  }
  validateConfigJsonValue(value, "config", errors)
  validateConfigFields(value, errors)
  try {
    if (JSON.stringify(value).length > 8192) {
      errors.push({ field: "config", message: "config 序列化后长度不能超过 8192" })
    }
  } catch {
    errors.push({ field: "config", message: "config 必须为 JSON 可序列化对象" })
  }
  if (errors.length) return { ok: false, errors }
  return { ok: true, value }
}

// ---------------------------------------------------------------------------
// 渠道档案输入校验（A2 / A3）
// ---------------------------------------------------------------------------

function normalizeOptionalId(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ChannelValidationIssue[]
): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "string") {
    errors.push({ field, message: `${field} 必须为字符串` })
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength || hasControlChars(trimmed)) {
    errors.push({ field, message: `${field} 长度不能超过 ${maxLength} 且不能包含控制字符` })
    return null
  }
  return trimmed
}

function normalizeChannelCode(
  value: unknown,
  field: string,
  errors: ChannelValidationIssue[]
): string | null {
  if (typeof value !== "string") {
    errors.push({ field, message: `${field} 必须为字符串短码` })
    return null
  }
  const code = value.trim().toUpperCase()
  if (!code || code.length > CHANNEL_CODE_MAX_LENGTH || !CHANNEL_CODE_PATTERN.test(code)) {
    errors.push({
      field,
      message: `${field} 必须为 1-${CHANNEL_CODE_MAX_LENGTH} 位大写字母/数字/下划线/连字符短码`,
    })
    return null
  }
  return code
}

const CREDENTIALS_REF_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
const SECRET_VALUE_PREFIX = /^(sk[-_]|ghp_|gho_|xox[baprs]-|AKIA|AIza)/i

function normalizeCredentialsRef(
  value: unknown,
  errors: ChannelValidationIssue[]
): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "string") {
    errors.push({ field: "credentialsRef", message: "credentialsRef 必须为字符串引用名" })
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!CREDENTIALS_REF_PATTERN.test(trimmed) || SECRET_VALUE_PREFIX.test(trimmed)) {
    errors.push({
      field: "credentialsRef",
      message: "credentialsRef 只能是环境变量/密钥引用名（如 CHANNEL_PARK_），不能保存明文密钥",
    })
    return null
  }
  return trimmed
}

export interface NormalizedChannelAccountInput {
  code: string
  name: string
  platform_type: string
  adapter_key: string
  status: string
  sales_channel_id: string | null
  store_profile_id: string | null
  ofbiz_store_id: string | null
  ofbiz_channel_code: string | null
  inventory_mode: string
  config: Record<string, unknown> | null
  credentials_ref: string | null
}

export function validateChannelAccountCreate(
  body: unknown
): InputValidationResult<NormalizedChannelAccountInput> {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      code: 42201,
      message: "请求体必须是 JSON 对象",
      errors: [{ field: "body", message: "请求体必须是 JSON 对象" }],
    }
  }

  const missing: ChannelValidationIssue[] = []
  const invalid: ChannelValidationIssue[] = []

  const codeField = readField(body, "code", "code")
  const nameField = readField(body, "name", "name")
  const platformField = readField(body, "platformType", "platform_type")
  const adapterField = readField(body, "adapterKey", "adapter_key")

  if (isBlank(codeField.value)) missing.push({ field: "code", message: "code 必填" })
  if (isBlank(nameField.value)) missing.push({ field: "name", message: "name 必填" })
  if (isBlank(platformField.value)) missing.push({ field: "platformType", message: "platformType 必填" })
  if (isBlank(adapterField.value)) missing.push({ field: "adapterKey", message: "adapterKey 必填" })

  if (missing.length) {
    return {
      ok: false,
      code: 42201,
      message: missing.map((item) => item.message).join("；"),
      errors: missing,
    }
  }

  const code = normalizeChannelCode(codeField.value, "code", invalid)
  const name = trimmedString(nameField.value)
  if (!name || name.length > 120 || hasControlChars(name)) {
    invalid.push({ field: "name", message: "name 必填，长度 1-120 且不能包含控制字符" })
  }
  const platformType = trimmedString(platformField.value)
  if (!(PLATFORM_TYPES as readonly string[]).includes(platformType)) {
    invalid.push({
      field: "platformType",
      message: `platformType 必须为 ${PLATFORM_TYPES.join("/")}`,
    })
  }
  const adapterKey = trimmedString(adapterField.value)
  if (!(ADAPTER_KEYS as readonly string[]).includes(adapterKey)) {
    invalid.push({
      field: "adapterKey",
      message: `adapterKey 必须为已注册适配器 ${ADAPTER_KEYS.join("/")}`,
    })
  }

  const statusField = readField(body, "status", "status")
  const status = isBlank(statusField.value) ? "ACTIVE" : trimmedString(statusField.value)
  if (!(CHANNEL_STATUSES as readonly string[]).includes(status)) {
    invalid.push({ field: "status", message: `status 必须为 ${CHANNEL_STATUSES.join("/")}` })
  }

  const inventoryField = readField(body, "inventoryMode", "inventory_mode")
  const inventoryMode = isBlank(inventoryField.value) ? "SHARED" : trimmedString(inventoryField.value)
  if (!(INVENTORY_MODES as readonly string[]).includes(inventoryMode)) {
    invalid.push({
      field: "inventoryMode",
      message: `inventoryMode 必须为 ${INVENTORY_MODES.join("/")}`,
    })
  }

  const salesChannelId = normalizeOptionalId(
    readField(body, "salesChannelId", "sales_channel_id").value,
    "salesChannelId",
    128,
    invalid
  )
  const storeProfileId = normalizeOptionalId(
    readField(body, "storeProfileId", "store_profile_id").value,
    "storeProfileId",
    128,
    invalid
  )
  const ofbizStoreId = normalizeOptionalId(
    readField(body, "ofbizStoreId", "ofbiz_store_id").value,
    "ofbizStoreId",
    128,
    invalid
  )

  let ofbizChannelCode: string | null = null
  const ofbizChannelField = readField(body, "ofbizChannelCode", "ofbiz_channel_code")
  if (!isBlank(ofbizChannelField.value)) {
    ofbizChannelCode = normalizeChannelCode(ofbizChannelField.value, "ofbizChannelCode", invalid)
  }

  const configField = readField(body, "config", "config")
  let configValue: Record<string, unknown> | null = null
  const configResult = validateChannelConfig(configField.present ? configField.value : undefined)
  if (!configResult.ok) invalid.push(...configResult.errors)
  else configValue = configResult.value

  const credentialsRef = normalizeCredentialsRef(
    readField(body, "credentialsRef", "credentials_ref").value,
    invalid
  )

  if (invalid.length) {
    return {
      ok: false,
      code: 42241,
      message: invalid.map((item) => item.message).join("；"),
      errors: invalid,
    }
  }

  return {
    ok: true,
    value: {
      code: code as string,
      name,
      platform_type: platformType,
      adapter_key: adapterKey,
      status,
      sales_channel_id: salesChannelId,
      store_profile_id: storeProfileId,
      ofbiz_store_id: ofbizStoreId,
      ofbiz_channel_code: ofbizChannelCode,
      inventory_mode: inventoryMode,
      config: configValue,
      credentials_ref: credentialsRef,
    },
  }
}

export function validateChannelAccountUpdate(
  existing: ChannelAccountRecord,
  body: unknown
): InputValidationResult<Record<string, unknown>> {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      code: 42241,
      message: "请求体必须是 JSON 对象",
      errors: [{ field: "body", message: "请求体必须是 JSON 对象" }],
    }
  }
  const errors: ChannelValidationIssue[] = []
  const updates: Record<string, unknown> = {}

  const codeField = readField(body, "code", "code")
  if (codeField.present) {
    const normalized = typeof codeField.value === "string" ? codeField.value.trim().toUpperCase() : ""
    if (normalized !== existing.code) {
      errors.push({ field: "code", message: "不允许修改渠道 code" })
    }
  }

  const platformField = readField(body, "platformType", "platform_type")
  if (platformField.present && trimmedString(platformField.value) !== existing.platform_type) {
    errors.push({ field: "platformType", message: "不允许修改渠道 platformType" })
  }

  const adapterField = readField(body, "adapterKey", "adapter_key")
  if (adapterField.present && trimmedString(adapterField.value) !== existing.adapter_key) {
    errors.push({ field: "adapterKey", message: "不允许修改渠道 adapterKey" })
  }

  const nameField = readField(body, "name", "name")
  if (nameField.present) {
    const name = trimmedString(nameField.value)
    if (!name || name.length > 120 || hasControlChars(name)) {
      errors.push({ field: "name", message: "name 必填，长度 1-120 且不能包含控制字符" })
    } else {
      updates.name = name
    }
  }

  const statusField = readField(body, "status", "status")
  if (statusField.present) {
    const status = trimmedString(statusField.value)
    if (!(CHANNEL_STATUSES as readonly string[]).includes(status)) {
      errors.push({ field: "status", message: `status 必须为 ${CHANNEL_STATUSES.join("/")}` })
    } else {
      updates.status = status
    }
  }

  const inventoryField = readField(body, "inventoryMode", "inventory_mode")
  if (inventoryField.present) {
    const inventoryMode = trimmedString(inventoryField.value)
    if (!(INVENTORY_MODES as readonly string[]).includes(inventoryMode)) {
      errors.push({
        field: "inventoryMode",
        message: `inventoryMode 必须为 ${INVENTORY_MODES.join("/")}`,
      })
    } else {
      updates.inventory_mode = inventoryMode
    }
  }

  const mappingFields: Array<[string, string, string, number]> = [
    ["salesChannelId", "sales_channel_id", "sales_channel_id", 128],
    ["storeProfileId", "store_profile_id", "store_profile_id", 128],
    ["ofbizStoreId", "ofbiz_store_id", "ofbiz_store_id", 128],
  ]
  for (const [camel, snake, column, maxLength] of mappingFields) {
    const field = readField(body, camel, snake)
    if (!field.present) continue
    updates[column] = normalizeOptionalId(field.value, camel, maxLength, errors)
  }

  const ofbizChannelField = readField(body, "ofbizChannelCode", "ofbiz_channel_code")
  if (ofbizChannelField.present) {
    if (isBlank(ofbizChannelField.value)) {
      updates.ofbiz_channel_code = null
    } else {
      updates.ofbiz_channel_code = normalizeChannelCode(
        ofbizChannelField.value,
        "ofbizChannelCode",
        errors
      )
    }
  }

  const configField = readField(body, "config", "config")
  if (configField.present) {
    const configResult = validateChannelConfig(configField.value)
    if (!configResult.ok) {
      errors.push(...configResult.errors)
    } else {
      updates.config = configResult.value
    }
  }

  const credentialsField = readField(body, "credentialsRef", "credentials_ref")
  if (credentialsField.present) {
    updates.credentials_ref = normalizeCredentialsRef(credentialsField.value, errors)
  }

  if (errors.length) {
    return {
      ok: false,
      code: 42241,
      message: errors.map((item) => item.message).join("；"),
      errors,
    }
  }
  return { ok: true, value: updates }
}

// ---------------------------------------------------------------------------
// Listing 覆盖字段校验
// ---------------------------------------------------------------------------

interface OverrideValidation<T> {
  ok: boolean
  value: T
  errors: ChannelValidationIssue[]
}

const PRICE_OVERRIDE_KEY_MAP: Record<string, string> = {
  markuprate: "markupRate",
  discountrate: "discountRate",
  promoprice: "promoPrice",
  channelprice: "channelPrice",
  currencycode: "currencyCode",
  startsat: "startsAt",
  endsat: "endsAt",
  note: "note",
}

export function validatePriceOverride(value: unknown): OverrideValidation<Record<string, unknown> | null> {
  if (value === undefined || value === null) return { ok: true, value: null, errors: [] }
  const errors: ChannelValidationIssue[] = []
  if (!isPlainObject(value)) {
    return {
      ok: false,
      value: null,
      errors: [{ field: "priceOverride", message: "priceOverride 必须为 JSON 对象" }],
    }
  }
  const normalized: Record<string, unknown> = {}
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const canonical = PRICE_OVERRIDE_KEY_MAP[normalizeKey(rawKey)]
    if (!canonical) {
      const message = isForbiddenOverrideKey(rawKey)
        ? `priceOverride 不允许覆盖基础价/成本/库存字段: ${rawKey}`
        : `priceOverride 不允许字段: ${rawKey}`
      errors.push({ field: `priceOverride.${rawKey}`, message })
      continue
    }
    const field = `priceOverride.${canonical}`
    if (canonical === "markupRate" || canonical === "discountRate") {
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
        errors.push({ field, message: `${canonical} 必须为数字` })
        continue
      }
      if (canonical === "markupRate" && (rawValue < -0.99 || rawValue > 100)) {
        errors.push({ field, message: "markupRate 必须在 -0.99 到 100 之间" })
        continue
      }
      if (canonical === "discountRate" && (rawValue < 0 || rawValue > 0.99)) {
        errors.push({ field, message: "discountRate 必须在 0 到 0.99 之间" })
        continue
      }
      normalized[canonical] = rawValue
      continue
    }
    if (canonical === "promoPrice" || canonical === "channelPrice") {
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue < 0 || rawValue > 1e9) {
        errors.push({ field, message: `${canonical} 必须为 0-1000000000 的数字` })
        continue
      }
      normalized[canonical] = rawValue
      continue
    }
    if (canonical === "currencyCode") {
      if (typeof rawValue !== "string" || !/^[A-Za-z]{3}$/.test(rawValue.trim())) {
        errors.push({ field, message: "currencyCode 必须为 3 位字母币种" })
        continue
      }
      normalized[canonical] = rawValue.trim().toUpperCase()
      continue
    }
    if (canonical === "startsAt" || canonical === "endsAt") {
      if (typeof rawValue !== "string" || Number.isNaN(new Date(rawValue).getTime())) {
        errors.push({ field, message: `${canonical} 必须为合法时间字符串` })
        continue
      }
      normalized[canonical] = rawValue
      continue
    }
    if (canonical === "note") {
      if (typeof rawValue !== "string" || rawValue.length > 200 || hasControlChars(rawValue)) {
        errors.push({ field, message: "note 必须为 ≤200 的字符串" })
        continue
      }
      normalized[canonical] = rawValue.trim()
    }
  }
  if (
    typeof normalized.startsAt === "string" &&
    typeof normalized.endsAt === "string" &&
    new Date(normalized.startsAt).getTime() >= new Date(normalized.endsAt).getTime()
  ) {
    errors.push({ field: "priceOverride.endsAt", message: "endsAt 必须晚于 startsAt" })
  }
  return { ok: errors.length === 0, value: normalized, errors }
}

export function validateAttributeOverrides(
  value: unknown,
  maxKeys = 30
): OverrideValidation<Record<string, unknown> | null> {
  if (value === undefined || value === null) return { ok: true, value: null, errors: [] }
  const errors: ChannelValidationIssue[] = []
  if (!isPlainObject(value)) {
    return {
      ok: false,
      value: null,
      errors: [{ field: "attributeOverrides", message: "attributeOverrides 必须为 JSON 对象" }],
    }
  }
  const entries = Object.entries(value)
  if (entries.length > maxKeys) {
    errors.push({
      field: "attributeOverrides",
      message: `attributeOverrides 字段数不能超过 ${maxKeys}`,
    })
  }
  const normalized: Record<string, unknown> = {}
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim()
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) {
      errors.push({
        field: `attributeOverrides.${rawKey}`,
        message: "attributeOverrides 键必须为字母开头的 1-64 位标识符",
      })
      continue
    }
    const normalizedAttrKey = normalizeKey(key)
    if (
      isForbiddenOverrideKey(key) ||
      ["price", "cost", "stock", "inventory"].some((fragment) => normalizedAttrKey.includes(fragment))
    ) {
      errors.push({
        field: `attributeOverrides.${key}`,
        message: `attributeOverrides 不允许覆盖基础价/成本/库存字段: ${key}`,
      })
      continue
    }
    if (typeof rawValue === "string") {
      if (rawValue.length > 512 || hasControlChars(rawValue)) {
        errors.push({
          field: `attributeOverrides.${key}`,
          message: "attributeOverrides 字符串值长度不能超过 512 且不能包含控制字符",
        })
        continue
      }
      normalized[key] = rawValue.trim()
      continue
    }
    if (typeof rawValue === "number") {
      if (!Number.isFinite(rawValue)) {
        errors.push({ field: `attributeOverrides.${key}`, message: "数值必须为有限数字" })
        continue
      }
      normalized[key] = rawValue
      continue
    }
    if (typeof rawValue === "boolean") {
      normalized[key] = rawValue
      continue
    }
    if (Array.isArray(rawValue)) {
      if (rawValue.length > 20) {
        errors.push({
          field: `attributeOverrides.${key}`,
          message: "attributeOverrides 数组值不能超过 20 项",
        })
        continue
      }
      const items: Array<string | number | boolean> = []
      let arrayValid = true
      for (const item of rawValue) {
        if (typeof item === "string") {
          if (item.length > 200 || hasControlChars(item)) {
            arrayValid = false
            break
          }
          items.push(item.trim())
        } else if (typeof item === "number") {
          if (!Number.isFinite(item)) {
            arrayValid = false
            break
          }
          items.push(item)
        } else if (typeof item === "boolean") {
          items.push(item)
        } else {
          arrayValid = false
          break
        }
      }
      if (!arrayValid) {
        errors.push({
          field: `attributeOverrides.${key}`,
          message: "attributeOverrides 数组值仅允许字符串/数字/布尔值",
        })
        continue
      }
      normalized[key] = items
      continue
    }
    errors.push({
      field: `attributeOverrides.${key}`,
      message: "attributeOverrides 值仅允许字符串/数字/布尔值或原始值数组",
    })
  }
  return { ok: errors.length === 0, value: normalized, errors }
}

interface NormalizedMediaItem {
  url: string
  type: "image" | "video"
  alt?: string
  position?: number
}

const MEDIA_ITEM_KEYS = new Set(["url", "type", "alt", "position"])

function normalizeMediaItem(
  raw: unknown,
  defaultType: "image" | "video",
  field: string,
  errors: ChannelValidationIssue[]
): NormalizedMediaItem | null {
  if (typeof raw === "string") {
    if (!isAllowedUrl(raw)) {
      errors.push({ field, message: "图片/视频 URL 仅允许 http(s):// 或站内绝对路径" })
      return null
    }
    return { url: raw.trim(), type: defaultType }
  }
  if (!isPlainObject(raw)) {
    errors.push({ field, message: "mediaOverride 项必须为 URL 字符串或对象" })
    return null
  }
  for (const key of Object.keys(raw)) {
    if (!MEDIA_ITEM_KEYS.has(key)) {
      errors.push({
        field: `${field}.${key}`,
        message: `mediaOverride 项不允许字段: ${key}`,
      })
    }
  }
  if (!isAllowedUrl(raw.url)) {
    errors.push({ field: `${field}.url`, message: "图片/视频 URL 仅允许 http(s):// 或站内绝对路径" })
    return null
  }
  let type: "image" | "video" = defaultType
  if (raw.type !== undefined && raw.type !== null && raw.type !== "") {
    if (raw.type !== "image" && raw.type !== "video") {
      errors.push({ field: `${field}.type`, message: "mediaOverride.type 仅允许 image/video" })
      return null
    }
    type = raw.type === "video" ? "video" : "image"
  }
  const item: NormalizedMediaItem = { url: String(raw.url).trim(), type }
  if (raw.alt !== undefined && raw.alt !== null && raw.alt !== "") {
    if (typeof raw.alt !== "string" || raw.alt.length > 200 || hasControlChars(raw.alt)) {
      errors.push({ field: `${field}.alt`, message: "mediaOverride.alt 必须为 ≤200 的字符串" })
      return null
    }
    item.alt = raw.alt.trim()
  }
  if (raw.position !== undefined && raw.position !== null) {
    if (!isInteger(raw.position) || raw.position < 0) {
      errors.push({ field: `${field}.position`, message: "mediaOverride.position 必须为 >=0 的整数" })
      return null
    }
    item.position = raw.position
  }
  return item
}

export function validateMediaOverride(
  value: unknown,
  maxMedia = 20
): OverrideValidation<NormalizedMediaItem[] | null> {
  if (value === undefined || value === null) return { ok: true, value: null, errors: [] }
  const errors: ChannelValidationIssue[] = []
  const items: NormalizedMediaItem[] = []

  const pushList = (list: unknown, defaultType: "image" | "video", prefix: string) => {
    if (!Array.isArray(list)) {
      errors.push({ field: prefix, message: "mediaOverride 列表必须为数组" })
      return
    }
    list.forEach((raw, index) => {
      const item = normalizeMediaItem(raw, defaultType, `${prefix}[${index}]`, errors)
      if (item) items.push(item)
    })
  }

  if (Array.isArray(value)) {
    pushList(value, "image", "mediaOverride")
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (key !== "images" && key !== "videos") {
        errors.push({
          field: `mediaOverride.${key}`,
          message: "mediaOverride 对象仅允许 images/videos 字段，或直接传数组",
        })
      }
    }
    if (hasOwn(value, "images")) pushList(value.images, "image", "mediaOverride.images")
    if (hasOwn(value, "videos")) pushList(value.videos, "video", "mediaOverride.videos")
  } else {
    errors.push({
      field: "mediaOverride",
      message: "mediaOverride 必须为媒体数组或 { images, videos } 对象",
    })
  }

  if (items.length > maxMedia) {
    errors.push({
      field: "mediaOverride",
      message: `mediaOverride 媒体数量不能超过 ${maxMedia}`,
    })
  }
  return { ok: errors.length === 0, value: items, errors }
}

function normalizeTextOverride(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ChannelValidationIssue[],
  allowNewlines = false
): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "string") {
    errors.push({ field, message: `${field} 必须为字符串` })
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) {
    errors.push({ field, message: `${field} 长度不能超过 ${maxLength}` })
    return null
  }
  const forbiddenPattern = allowNewlines
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/
    : /[\u0000-\u001f]/
  if (forbiddenPattern.test(trimmed)) {
    errors.push({ field, message: `${field} 不能包含控制字符` })
    return null
  }
  return trimmed
}

function normalizeSku(
  value: unknown,
  field: string,
  errors: ChannelValidationIssue[]
): string | null {
  if (typeof value !== "string") {
    errors.push({ field, message: `${field} 必须为非空字符串` })
    return null
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 128 || /[\s\u0000-\u001f]/.test(trimmed)) {
    errors.push({ field, message: `${field} 必填，长度 1-128 且不能包含空白/控制字符` })
    return null
  }
  return trimmed
}

function normalizeOfbizProductId(
  value: unknown,
  errors: ChannelValidationIssue[],
  required: boolean
): string | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    if (required) errors.push({ field: "ofbizProductId", message: "ofbizProductId 必填" })
    return null
  }
  if (typeof value !== "string") {
    errors.push({ field: "ofbizProductId", message: "ofbizProductId 必须为字符串" })
    return null
  }
  const trimmed = value.trim()
  if (trimmed.length > 64 || /[\s\u0000-\u001f]/.test(trimmed)) {
    errors.push({ field: "ofbizProductId", message: "ofbizProductId 长度不能超过 64 且不能包含空白" })
    return null
  }
  return trimmed
}

function configNumber(config: Record<string, unknown>, key: string, fallback: number): number {
  const value = config[key]
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function configStringArray(config: Record<string, unknown>, key: string): string[] {
  const value = config[key]
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
}

// ---------------------------------------------------------------------------
// Listing 快照预检（A7 / §11）
// ---------------------------------------------------------------------------

/**
 * 校验渠道 Listing 快照：
 * - 必填 externalSku / ofbizProductId / productId / variantId；
 * - 覆盖字段白名单与类型/长度/URL 校验；
 * - 禁止覆盖基础价/成本/库存字段；
 * - 按渠道 config 检查 requiredCategory / requiredAttributes / minMedia / maxMedia / 长度上限。
 */
export function validateListingSnapshot(
  listing: Partial<ChannelListingSnapshot> | null | undefined,
  channelConfig?: Record<string, unknown> | null
): ValidationResult {
  const errors: ChannelValidationIssue[] = []
  if (!listing || typeof listing !== "object") {
    return {
      ok: false,
      errors: [{ field: "listing", message: "Listing 快照不能为空" }],
    }
  }
  const config = isPlainObject(channelConfig) ? channelConfig : {}

  for (const key of Object.keys(listing as Record<string, unknown>)) {
    if (isForbiddenTopLevelListingKey(key)) {
      errors.push({
        field: key,
        message: `Listing 不允许覆盖基础价/成本/库存字段: ${key}`,
      })
    }
  }

  if (isBlank(listing.productId)) {
    errors.push({ field: "productId", message: "productId 必填" })
  }
  if (isBlank(listing.variantId)) {
    errors.push({ field: "variantId", message: "variantId 必填" })
  }
  if (isBlank(listing.externalSku)) {
    errors.push({ field: "externalSku", message: "externalSku 必填" })
  } else {
    normalizeSku(listing.externalSku, "externalSku", errors)
  }
  if (isBlank(listing.ofbizProductId)) {
    errors.push({ field: "ofbizProductId", message: "ofbizProductId 必填" })
  } else {
    normalizeOfbizProductId(listing.ofbizProductId, errors, true)
  }

  const maxTitle = configNumber(config, "maxTitleLength", 120)
  const maxDescription = configNumber(config, "maxDescriptionLength", 5000)
  const maxMedia = configNumber(config, "maxMedia", 20)
  const maxAttributes = configNumber(config, "maxAttributeCount", 30)

  const rawCategory = (listing as Record<string, unknown>).categoryPath as unknown
  let categoryPath: string | null = null
  if (rawCategory !== undefined && rawCategory !== null) {
    if (typeof rawCategory !== "string") {
      errors.push({ field: "categoryPath", message: "categoryPath 必须为字符串" })
    } else {
      categoryPath = rawCategory.trim()
      if (categoryPath.length > 256 || hasControlChars(categoryPath)) {
        errors.push({ field: "categoryPath", message: "categoryPath 长度不能超过 256 且不能包含控制字符" })
      }
    }
  }
  if (config.requiredCategory === true && !categoryPath) {
    errors.push({ field: "categoryPath", message: "该渠道要求必填类目（categoryPath）" })
  }

  if (listing.titleOverride !== undefined && listing.titleOverride !== null) {
    normalizeTextOverride(listing.titleOverride, "titleOverride", maxTitle, errors)
  }
  if (listing.descriptionOverride !== undefined && listing.descriptionOverride !== null) {
    normalizeTextOverride(
      listing.descriptionOverride,
      "descriptionOverride",
      maxDescription,
      errors,
      true
    )
  }

  const minMedia = configNumber(config, "minMedia", 0)
  const mediaResult = validateMediaOverride(listing.mediaOverride, maxMedia)
  if (!mediaResult.ok) {
    errors.push(...mediaResult.errors)
  }
  const mediaCount = mediaResult.value?.length ?? 0
  if (minMedia > 0 && mediaCount < minMedia) {
    errors.push({
      field: "mediaOverride",
      message: `该渠道要求至少 ${minMedia} 个媒体资源，当前 ${mediaCount} 个`,
    })
  }

  const attributeResult = validateAttributeOverrides(listing.attributeOverrides, maxAttributes)
  if (!attributeResult.ok) {
    errors.push(...attributeResult.errors)
  }
  const attributeMap = attributeResult.value ?? {}
  for (const requiredKey of configStringArray(config, "requiredAttributes")) {
    const value = attributeMap[requiredKey]
    const present =
      value !== undefined &&
      value !== null &&
      (typeof value !== "string" || value.trim() !== "") &&
      (!Array.isArray(value) || value.length > 0)
    if (!present) {
      errors.push({
        field: `attributeOverrides.${requiredKey}`,
        message: `该渠道要求必填属性: ${requiredKey}`,
      })
    }
  }

  const priceResult = validatePriceOverride(listing.priceOverride)
  if (!priceResult.ok) {
    errors.push(...priceResult.errors)
  }

  return { ok: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// Listing 创建/更新输入校验（A5 / A6）
// ---------------------------------------------------------------------------

export interface NormalizedListingCreateInput {
  product_id: string
  variant_id: string
  ofbiz_product_id: string | null
  external_sku: string
  category_path: string | null
  title_override: string | null
  description_override: string | null
  media_override: unknown
  attribute_overrides: unknown
  price_override: unknown
}

export function validateListingCreateInput(
  body: unknown,
  channelConfig?: Record<string, unknown> | null
): InputValidationResult<NormalizedListingCreateInput> {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      code: 42242,
      message: "请求体必须是 JSON 对象",
      errors: [{ field: "body", message: "请求体必须是 JSON 对象" }],
    }
  }
  const config = isPlainObject(channelConfig) ? channelConfig : {}
  const errors: ChannelValidationIssue[] = []
  collectForbiddenTopLevelKeys(body, errors)

  const productIdField = readField(body, "productId", "product_id")
  const variantIdField = readField(body, "variantId", "variant_id")
  const skuField = readField(body, "externalSku", "external_sku")

  const productId = trimmedString(productIdField.value)
  if (!productId) errors.push({ field: "productId", message: "productId 必填" })
  else if (productId.length > 128 || hasControlChars(productId)) {
    errors.push({ field: "productId", message: "productId 长度不能超过 128" })
  }
  const variantId = trimmedString(variantIdField.value)
  if (!variantId) errors.push({ field: "variantId", message: "variantId 必填" })
  else if (variantId.length > 128 || hasControlChars(variantId)) {
    errors.push({ field: "variantId", message: "variantId 长度不能超过 128" })
  }
  let externalSku: string | null = null
  if (isBlank(skuField.value)) {
    errors.push({ field: "externalSku", message: "externalSku 必填" })
  } else {
    externalSku = normalizeSku(skuField.value, "externalSku", errors)
  }

  const ofbizField = readField(body, "ofbizProductId", "ofbiz_product_id")
  const ofbizProductId = normalizeOfbizProductId(ofbizField.value, errors, false)

  const categoryField = readField(body, "categoryPath", "category_path")
  let categoryPath: string | null = null
  if (!isBlank(categoryField.value)) {
    categoryPath = normalizeTextOverride(categoryField.value, "categoryPath", 256, errors)
  }

  const maxTitle = configNumber(config, "maxTitleLength", 120)
  const maxDescription = configNumber(config, "maxDescriptionLength", 5000)
  const maxMedia = configNumber(config, "maxMedia", 20)
  const maxAttributes = configNumber(config, "maxAttributeCount", 30)

  const titleField = readField(body, "titleOverride", "title_override")
  const titleOverride = normalizeTextOverride(titleField.value, "titleOverride", maxTitle, errors)
  const descriptionField = readField(body, "descriptionOverride", "description_override")
  const descriptionOverride = normalizeTextOverride(
    descriptionField.value,
    "descriptionOverride",
    maxDescription,
    errors,
    true
  )

  const mediaField = readField(body, "mediaOverride", "media_override")
  const mediaResult = validateMediaOverride(mediaField.value, maxMedia)
  if (!mediaResult.ok) errors.push(...mediaResult.errors)

  const attributeField = readField(body, "attributeOverrides", "attribute_overrides")
  const attributeResult = validateAttributeOverrides(attributeField.value, maxAttributes)
  if (!attributeResult.ok) errors.push(...attributeResult.errors)

  const priceField = readField(body, "priceOverride", "price_override")
  const priceResult = validatePriceOverride(priceField.value)
  if (!priceResult.ok) errors.push(...priceResult.errors)

  if (errors.length) {
    return {
      ok: false,
      code: 42242,
      message: errors.map((item) => item.message).join("；"),
      errors,
    }
  }

  return {
    ok: true,
    value: {
      product_id: productId,
      variant_id: variantId,
      ofbiz_product_id: ofbizProductId,
      external_sku: externalSku as string,
      category_path: categoryPath,
      title_override: titleOverride,
      description_override: descriptionOverride,
      media_override: mediaResult.value,
      attribute_overrides: attributeResult.value,
      price_override: priceResult.value,
    },
  }
}

export interface ListingUpdatePlan {
  updates: Record<string, unknown>
  expectedVersion: number
  publishableChanged: boolean
}

export function validateListingUpdateInput(
  body: unknown,
  existing: ChannelListingRecord,
  channelConfig?: Record<string, unknown> | null
): InputValidationResult<ListingUpdatePlan> {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      code: 42242,
      message: "请求体必须是 JSON 对象",
      errors: [{ field: "body", message: "请求体必须是 JSON 对象" }],
    }
  }
  const config = isPlainObject(channelConfig) ? channelConfig : {}
  const errors: ChannelValidationIssue[] = []
  const updates: Record<string, unknown> = {}
  let publishableChanged = false
  collectForbiddenTopLevelKeys(body, errors)

  if (hasOwn(body, "status") || hasOwn(body, "listingVersion") || hasOwn(body, "listing_version")) {
    errors.push({
      field: hasOwn(body, "status") ? "status" : "listingVersion",
      message: "status/listingVersion 由服务端状态机维护，不允许直接修改",
    })
  }

  const productField = readField(body, "productId", "product_id")
  if (productField.present && trimmedString(productField.value) !== existing.product_id) {
    errors.push({ field: "productId", message: "不允许修改 Listing 的 productId" })
  }
  const variantField = readField(body, "variantId", "variant_id")
  if (variantField.present && trimmedString(variantField.value) !== existing.variant_id) {
    errors.push({ field: "variantId", message: "不允许修改 Listing 的 variantId" })
  }
  if (hasOwn(body, "channelAccountId") || hasOwn(body, "channel_account_id")) {
    errors.push({ field: "channelAccountId", message: "不允许修改 Listing 的 channelAccountId" })
  }

  const expectedField = readField(body, "expectedVersion", "expected_version")
  let expectedVersion = existing.listing_version
  if (expectedField.present) {
    if (!isInteger(expectedField.value) || expectedField.value < 1) {
      errors.push({ field: "expectedVersion", message: "expectedVersion 必须为正整数" })
    } else {
      expectedVersion = expectedField.value
    }
  }

  const skuField = readField(body, "externalSku", "external_sku")
  if (skuField.present) {
    const externalSku = normalizeSku(skuField.value, "externalSku", errors)
    if (externalSku && externalSku !== existing.external_sku) {
      updates.external_sku = externalSku
      publishableChanged = true
    }
  }

  const ofbizField = readField(body, "ofbizProductId", "ofbiz_product_id")
  if (ofbizField.present) {
    const ofbizProductId = normalizeOfbizProductId(ofbizField.value, errors, false)
    if ((ofbizProductId ?? null) !== (existing.ofbiz_product_id ?? null)) {
      updates.ofbiz_product_id = ofbizProductId
      publishableChanged = true
    }
  }

  const categoryField = readField(body, "categoryPath", "category_path")
  if (categoryField.present) {
    let categoryPath: string | null = null
    if (!isBlank(categoryField.value)) {
      categoryPath = normalizeTextOverride(categoryField.value, "categoryPath", 256, errors)
    }
    if ((categoryPath ?? null) !== (existing.category_path ?? null)) {
      updates.category_path = categoryPath
      publishableChanged = true
    }
  }

  const maxTitle = configNumber(config, "maxTitleLength", 120)
  const maxDescription = configNumber(config, "maxDescriptionLength", 5000)
  const maxMedia = configNumber(config, "maxMedia", 20)
  const maxAttributes = configNumber(config, "maxAttributeCount", 30)

  const titleField = readField(body, "titleOverride", "title_override")
  if (titleField.present) {
    const titleOverride = normalizeTextOverride(titleField.value, "titleOverride", maxTitle, errors)
    if ((titleOverride ?? null) !== (existing.title_override ?? null)) {
      updates.title_override = titleOverride
      publishableChanged = true
    }
  }
  const descriptionField = readField(body, "descriptionOverride", "description_override")
  if (descriptionField.present) {
    const descriptionOverride = normalizeTextOverride(
      descriptionField.value,
      "descriptionOverride",
      maxDescription,
      errors,
      true
    )
    if ((descriptionOverride ?? null) !== (existing.description_override ?? null)) {
      updates.description_override = descriptionOverride
      publishableChanged = true
    }
  }

  const mediaField = readField(body, "mediaOverride", "media_override")
  if (mediaField.present) {
    const mediaResult = validateMediaOverride(mediaField.value, maxMedia)
    if (!mediaResult.ok) {
      errors.push(...mediaResult.errors)
    } else if (!deepEqual(mediaResult.value, existing.media_override ?? null)) {
      updates.media_override = mediaResult.value
      publishableChanged = true
    }
  }

  const attributeField = readField(body, "attributeOverrides", "attribute_overrides")
  if (attributeField.present) {
    const attributeResult = validateAttributeOverrides(attributeField.value, maxAttributes)
    if (!attributeResult.ok) {
      errors.push(...attributeResult.errors)
    } else if (!deepEqual(attributeResult.value, existing.attribute_overrides ?? null)) {
      updates.attribute_overrides = attributeResult.value
      publishableChanged = true
    }
  }

  const priceField = readField(body, "priceOverride", "price_override")
  if (priceField.present) {
    const priceResult = validatePriceOverride(priceField.value)
    if (!priceResult.ok) {
      errors.push(...priceResult.errors)
    } else if (!deepEqual(priceResult.value, existing.price_override ?? null)) {
      updates.price_override = priceResult.value
      publishableChanged = true
    }
  }

  if (errors.length) {
    return {
      ok: false,
      code: 42242,
      message: errors.map((item) => item.message).join("；"),
      errors,
    }
  }
  if (publishableChanged) {
    updates.listing_version = expectedVersion + 1
    updates.last_error = null
  }
  return { ok: true, value: { updates, expectedVersion, publishableChanged } }
}

export function isListingStatus(value: unknown): boolean {
  return typeof value === "string" && (LISTING_STATUSES as readonly string[]).includes(value)
}
