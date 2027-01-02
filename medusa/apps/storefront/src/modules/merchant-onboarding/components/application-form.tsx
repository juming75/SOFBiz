"use client"

/**
 * ONB-1 商家入驻多步申请表（/sell/apply）。
 *
 * 四步：① 主体与店型 → ② 联系人 → ③ 店铺/经营类目/品牌+协议 → ④ 资质元数据与确认提交。
 * - 每步做本地即时校验（USCC GB 32100 校验位、手机/邮箱、必填、类目、协议）；
 * - 「保存草稿」先 POST/PUT 落 DRAFT，申请单号存 localStorage（sofbiz_onb_draft_no），
 *   刷新或带 ?no= 进入时拉详情回填；
 * - 「提交」先确保草稿存在，再校验至少 1 个 BUSINESS_LICENSE（DEALER 还需 BRAND_AUTH）
 *   资质元数据，最后调用 /submit；服务端 42259 聚合错误在顶部 ErrorList 展示；
 * - 成功后跳转 /sell/status/{applicationNo}。
 */

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { createApplication, getApplication, submitApplication, updateApplication } from "../api"
import {
  checkEmail,
  checkPhone,
  checkUscc,
  normalizeQualType,
  pairCategories,
  serializeCategories,
  validateApplication,
} from "../domain"
import {
  DRAFT_STORAGE_KEY,
  type OnbCategoryPreset,
  type OnbQualType,
  type OnbQualification,
  type OnbStoreType,
  type SaveApplicationRequest,
} from "../types"
import { CategoryPicker, type SelectedCategory } from "./category-picker"
import { QualificationPanel } from "./qualification-panel"
import { CopyButton, ErrorList, FieldHint, LoginRequired } from "./ui"

const STEPS = [
  { title: "主体与店型", desc: "企业与店铺类型" },
  { title: "联系人", desc: "姓名 / 电话 / 邮箱" },
  { title: "店铺与类目", desc: "类目、品牌与协议" },
  { title: "资质与确认", desc: "材料登记并提交" },
]

const EMPTY_FORM: SaveApplicationRequest = {
  shopName: "",
  storeType: "FACTORY",
  uscc: "",
  businessLicenseNo: "",
  enterpriseName: "",
  legalPersonName: "",
  registeredAddress: "",
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  brandNames: "",
  agreementAccepted: "N",
}

export function ApplicationForm({
  initialNo,
  storeTypes,
  presets,
  qualTypes,
}: {
  initialNo?: string
  storeTypes: OnbStoreType[]
  presets: OnbCategoryPreset[]
  qualTypes: OnbQualType[]
}) {
  const router = useRouter()

  const [step, setStep] = useState(0)
  const [maxStep, setMaxStep] = useState(0)
  const [form, setForm] = useState<SaveApplicationRequest>(EMPTY_FORM)
  const [categories, setCategories] = useState<SelectedCategory[]>([])
  const [qualifications, setQualifications] = useState<OnbQualification[]>([])

  const [draftNo, setDraftNo] = useState<string | null>(null)
  const [draftStatus, setDraftStatus] = useState<string | null>(null)
  const [loadingDraft, setLoadingDraft] = useState(true)
  const [authRequired, setAuthRequired] = useState(false)

  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const usccCheck = useMemo(() => checkUscc(form.uscc ?? ""), [form.uscc])

  const update = <K extends keyof SaveApplicationRequest>(key: K, value: SaveApplicationRequest[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const fieldHandler =
    (key: keyof SaveApplicationRequest) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      update(key, event.target.value)
    }

  const buildBody = (): SaveApplicationRequest => {
    const serialized = serializeCategories(categories)
    return {
      ...form,
      shopName: form.shopName?.trim() ?? "",
      uscc: (form.uscc ?? "").trim().toUpperCase(),
      businessLicenseNo: form.businessLicenseNo?.trim() ?? "",
      enterpriseName: form.enterpriseName?.trim() ?? "",
      legalPersonName: form.legalPersonName?.trim() ?? "",
      registeredAddress: form.registeredAddress?.trim() ?? "",
      contactName: form.contactName?.trim() ?? "",
      contactPhone: form.contactPhone?.trim() ?? "",
      contactEmail: form.contactEmail?.trim() ?? "",
      brandNames: form.brandNames?.trim() ?? "",
      categoryCodes: serialized.categoryCodes,
      categoryNames: serialized.categoryNames,
    }
  }

  /* 进入页面：优先 ?no=，其次 localStorage 草稿号，拉详情回填。 */
  useEffect(() => {
    let cancelled = false
    const resolveDraft = async () => {
      const propNo = initialNo?.trim() || ""
      let storedNo = ""
      try {
        storedNo = window.localStorage.getItem(DRAFT_STORAGE_KEY) ?? ""
      } catch {
        storedNo = ""
      }
      const targetNo = propNo || storedNo
      if (!targetNo) {
        if (!cancelled) setLoadingDraft(false)
        return
      }
      const result = await getApplication(targetNo)
      if (cancelled) return
      setLoadingDraft(false)
      if (!result.ok) {
        if (result.code === 40311) {
          setAuthRequired(true)
        } else if (result.code === 40433) {
          try {
            window.localStorage.removeItem(DRAFT_STORAGE_KEY)
          } catch {
            // 隐私模式等场景忽略
          }
          setErrors(["本地记录的草稿不存在或已被清理，已为你清空草稿号，可直接填写新申请。"])
        } else {
          setErrors([result.message])
        }
        return
      }
      const app = result.data
      const readLocal = (key: string): string => {
        try {
          return window.localStorage.getItem(key) ?? ""
        } catch {
          return ""
        }
      }
      const cachedUscc = readLocal(`${DRAFT_STORAGE_KEY}_uscc_${app.applicationNo}`)
      const appUscc = app.uscc ?? ""
      const masked = appUscc.includes("*")
      const resolvedUscc = masked && cachedUscc && checkUscc(cachedUscc).valid
        ? cachedUscc
        : masked
          ? ""
          : appUscc
      // 详情对申请人掩码电话/邮箱：回填本地缓存的完整值
      const cachedPhone = readLocal(`${DRAFT_STORAGE_KEY}_phone_${app.applicationNo}`)
      const cachedEmail = readLocal(`${DRAFT_STORAGE_KEY}_email_${app.applicationNo}`)
      const appPhone = app.contactPhone ?? ""
      const appEmail = app.contactEmail ?? ""
      const resolvedPhone = appPhone.includes("*") ? cachedPhone : appPhone
      const resolvedEmail = appEmail.includes("*") ? cachedEmail : appEmail
      setDraftNo(app.applicationNo)
      setDraftStatus(app.statusId)
      try {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, app.applicationNo)
      } catch {
        // 忽略本地存储不可用
      }
      setForm({
        shopName: app.shopName ?? "",
        storeType: app.storeType ?? "FACTORY",
        uscc: resolvedUscc,
        businessLicenseNo: app.businessLicenseNo ?? "",
        enterpriseName: app.enterpriseName ?? "",
        legalPersonName: app.legalPersonName ?? "",
        registeredAddress: app.registeredAddress ?? "",
        contactName: app.contactName ?? "",
        contactPhone: resolvedPhone,
        contactEmail: resolvedEmail,
        brandNames: app.brandNames ?? "",
        agreementAccepted: (app.agreementAccepted as "Y" | "N") ?? "N",
      })
      setCategories(
        app.categories?.length
          ? app.categories.map((item) => ({ code: item.categoryCode, name: item.categoryName ?? item.categoryCode }))
          : pairCategories(app.categoryCodes, app.categoryNames)
      )
      setQualifications(app.qualifications ?? [])
    }
    void resolveDraft()
    return () => {
      cancelled = true
    }
    // 仅在挂载时按入口单号恢复一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 把 Action 失败归一化到页面状态；返回 true 表示已按特定错误码处理。 */
  const handleActionFailure = (code: number, message: string): boolean => {
    if (code === 40311) {
      setAuthRequired(true)
      return true
    }
    if (code === 40433) {
      setErrors(["申请不存在或无权访问，本地草稿号已清空。"])
      try {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY)
      } catch {
        // 忽略
      }
      setDraftNo(null)
      return true
    }
    if (code === 40916) {
      setConflict("申请状态已发生变化（可能已在其他窗口提交或审核），请刷新后按最新状态操作。")
      return true
    }
    if (code === 42259) {
      setErrors(message.split(/[；;]/).map((item) => item.trim()).filter(Boolean))
      return true
    }
    setErrors([message])
    return true
  }

  /** 创建或更新草稿，返回最新申请单号；失败返回 null。 */
  const ensureDraft = async (): Promise<string | null> => {
    const body = buildBody()
    let no: string | null = null
    if (draftNo) {
      const result = await updateApplication(draftNo, body)
      if (!result.ok) {
        handleActionFailure(result.code, result.message)
        return null
      }
      setDraftStatus(result.data.statusId)
      no = result.data.applicationNo
    } else {
      const result = await createApplication(body)
      if (!result.ok) {
        handleActionFailure(result.code, result.message)
        return null
      }
      setDraftNo(result.data.applicationNo)
      setDraftStatus(result.data.statusId)
      no = result.data.applicationNo
      try {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, result.data.applicationNo)
      } catch {
        // 忽略
      }
    }
    // 保存完整 USCC/电话/邮箱供续填时绕过 OFBiz 详情掩码
    try {
      if (body.uscc && checkUscc(body.uscc).valid) {
        window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_uscc_${no}`, body.uscc)
      }
      if (body.contactPhone && !body.contactPhone.includes("*")) {
        window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_phone_${no}`, body.contactPhone)
      }
      if (body.contactEmail && !body.contactEmail.includes("*")) {
        window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_email_${no}`, body.contactEmail)
      }
    } catch {
      // 忽略
    }
    return no
  }

  const onSaveDraft = async () => {
    setSaving(true)
    setErrors([])
    setConflict(null)
    setNotice(null)
    const no = await ensureDraft()
    setSaving(false)
    if (no) {
      setNotice(`草稿已保存，申请单号 ${no}。单号已记录在本浏览器，刷新页面可继续填写。`)
    }
  }

  /** 当前步骤的本地校验。 */
  const validateStep = (target: number): string[] => {
    const body = buildBody()
    if (target === 0) {
      const issues: string[] = []
      if (!body.shopName) issues.push("请填写店铺名称")
      if (!body.storeType) issues.push("请选择店铺类型")
      const uscc = checkUscc(body.uscc ?? "")
      if (!uscc.valid) issues.push(uscc.message ?? "统一社会信用代码校验未通过")
      if (!body.enterpriseName) issues.push("请填写企业名称")
      if (!body.legalPersonName) issues.push("请填写法定代表人姓名")
      return issues
    }
    if (target === 1) {
      const issues: string[] = []
      if (!body.contactName) issues.push("请填写联系人姓名")
      const phone = checkPhone(body.contactPhone ?? "")
      if (!phone.valid) issues.push(phone.message ?? "联系电话格式不正确")
      const email = checkEmail(body.contactEmail ?? "")
      if (!email.valid) issues.push(email.message ?? "联系邮箱格式不正确")
      return issues
    }
    if (target === 2) {
      const issues: string[] = []
      if (categories.length === 0) issues.push("请至少选择一个经营类目")
      if (body.agreementAccepted !== "Y") issues.push("提交前请阅读并勾选入驻协议")
      return issues
    }
    return []
  }

  const goStep = async (target: number) => {
    setErrors([])
    setConflict(null)
    if (target > step) {
      // 前进时逐段校验经过的步骤
      for (let current = step; current < target; current += 1) {
        const issues = validateStep(current)
        if (issues.length > 0) {
          setErrors(issues)
          setStep(current)
          setMaxStep((value) => Math.max(value, current))
          return
        }
      }
      // 进入最后一步前先落草稿，资质登记需要申请单号
      if (target === 3 && !draftNo) {
        setSaving(true)
        const no = await ensureDraft()
        setSaving(false)
        if (!no) return
      }
    }
    setStep(target)
    setMaxStep((value) => Math.max(value, target))
  }

  const onSubmit = async () => {
    setErrors([])
    setConflict(null)
    setNotice(null)

    const body = buildBody()
    const allIssues = validateApplication(body)
    if (allIssues.length > 0) {
      setErrors(allIssues)
      // 定位到第一个出错的步骤
      if (!body.shopName || !body.storeType || !checkUscc(body.uscc ?? "").valid || !body.enterpriseName || !body.legalPersonName) {
        setStep(0)
      } else if (!body.contactName || !checkPhone(body.contactPhone ?? "").valid || !checkEmail(body.contactEmail ?? "").valid) {
        setStep(1)
      } else if (categories.length === 0 || body.agreementAccepted !== "Y") {
        setStep(2)
      }
      return
    }

    if (
      qualifications.length === 0 ||
      !qualifications.some((item) => normalizeQualType(item.qualType) === "BUSINESS_LICENSE")
    ) {
      setErrors(["提交前请在第 4 步登记至少 1 个 BUSINESS_LICENSE（营业执照）资质元数据。"])
      setStep(3)
      return
    }
    if (
      body.storeType === "DEALER" &&
      !qualifications.some((item) => normalizeQualType(item.qualType) === "BRAND_AUTH")
    ) {
      setErrors(["授权经销店（DEALER）必须登记 BRAND_AUTH（品牌授权书）资质元数据。"])
      setStep(3)
      return
    }

    setSubmitting(true)
    const no = await ensureDraft()
    if (!no) {
      setSubmitting(false)
      return
    }
    const result = await submitApplication(no)
    setSubmitting(false)

    if (!result.ok) {
      handleActionFailure(result.code, result.message)
      if (result.code === 42259) setStep(3)
      return
    }
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY)
    } catch {
      // 忽略
    }
    router.push(`/sell/status/${encodeURIComponent(result.data.applicationNo)}`)
  }

  if (authRequired) {
    return <LoginRequired backHref={initialNo ? `/sell/apply?no=${encodeURIComponent(initialNo)}` : "/sell/apply"} />
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="border border-line bg-white p-6 sm:p-9">
        {loadingDraft ? (
          <div className="py-20 text-center text-sm text-slate" role="status">
            正在恢复本地草稿，请稍候…
          </div>
        ) : (
          <>
            {/* 步骤条 */}
            <ol className="flex flex-col gap-3 border-b border-line pb-7 sm:flex-row sm:items-center">
              {STEPS.map((item, index) => {
                const active = index === step
                const reached = index <= maxStep
                return (
                  <li key={item.title} className="flex flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => reached && void goStep(index)}
                      disabled={!reached || saving || submitting}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center border font-mono text-sm font-bold transition-colors ${
                        active
                          ? "border-ink bg-ink text-white"
                          : reached
                            ? "border-ink/40 bg-white text-ink hover:border-ink"
                            : "border-line bg-mist text-slate"
                      } ${reached ? "cursor-pointer" : "cursor-default"}`}
                      aria-current={active ? "step" : undefined}
                    >
                      {index + 1}
                    </button>
                    <div className="min-w-0">
                      <p className={`truncate text-[13px] font-bold ${active ? "text-ink" : "text-slate"}`}>
                        {item.title}
                      </p>
                      <p className="truncate text-[11px] text-slate/75">{item.desc}</p>
                    </div>
                    {index < STEPS.length - 1 ? (
                      <span className="ml-auto hidden h-px flex-1 bg-line sm:block" aria-hidden />
                    ) : null}
                  </li>
                )
              })}
            </ol>

            {/* 全局反馈 */}
            <div className="mt-6 space-y-3">
              <ErrorList errors={errors} />
              {conflict ? (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-4 text-sm text-[#8a5a00]">
                  <span>{conflict}</span>
                  {draftNo ? (
                    <Link href={`/sell/status/${encodeURIComponent(draftNo)}`} className="btn-dark px-4 py-2 text-xs">
                      前往状态页
                    </Link>
                  ) : null}
                </div>
              ) : null}
              {notice ? (
                <p role="status" className="border border-[#b9d2ea] bg-[#eef5fb] px-4 py-3 text-sm text-[#1c5d99]">
                  {notice}
                </p>
              ) : null}
              {draftNo && draftStatus && draftStatus !== "DRAFT" ? (
                <p className="border border-[#f0d9a8] bg-[#fdf6e7] px-4 py-3 text-sm text-[#8a5a00]">
                  该申请当前状态为「{draftStatus}」，已不属于草稿，表单修改可能无法保存。建议直接前往
                  <Link className="mx-1 font-bold underline" href={`/sell/status/${encodeURIComponent(draftNo)}`}>
                    状态页
                  </Link>
                  查看进度或进行补正。
                </p>
              ) : null}
            </div>

            {/* 第一步：主体与店型 */}
            {step === 0 ? (
              <div className="mt-7 space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="onb-shop">店铺名称 *</label>
                    <input id="onb-shop" className="field" maxLength={128} value={form.shopName ?? ""}
                      onChange={fieldHandler("shopName")} placeholder="如：锐工工业品专营店" />
                  </div>
                  <div>
                    <label className="label" htmlFor="onb-store-type">店铺类型 *</label>
                    <select id="onb-store-type" className="field" value={form.storeType ?? "FACTORY"}
                      onChange={fieldHandler("storeType")}>
                      {storeTypes.length > 0
                        ? storeTypes.map((item) => (
                            <option key={item.code} value={item.code}>
                              {item.name}（{item.code}）
                            </option>
                          ))
                        : (
                          <>
                            <option value="FACTORY">工厂/品牌店（FACTORY）</option>
                            <option value="DEALER">授权经销店（DEALER）</option>
                            <option value="CATEGORY">工业品专营店（CATEGORY）</option>
                          </>
                        )}
                    </select>
                    {form.storeType === "DEALER" ? (
                      <FieldHint>授权经销店需在第 4 步额外登记 BRAND_AUTH（品牌授权书）资质元数据。</FieldHint>
                    ) : null}
                  </div>
                  <div>
                    <label className="label" htmlFor="onb-uscc">统一社会信用代码 *</label>
                    <input id="onb-uscc" className="field font-mono uppercase" maxLength={18} value={form.uscc ?? ""}
                      onChange={(event) => update("uscc", event.target.value.toUpperCase())}
                      placeholder="18 位，如 91310120MA1FL3XY2K" />
                    {form.uscc ? (
                      usccCheck.valid ? (
                        <FieldHint tone="success">格式与校验位正确。</FieldHint>
                      ) : (
                        <FieldHint>{usccCheck.message}</FieldHint>
                      )
                    ) : null}
                  </div>
                  <div>
                    <label className="label" htmlFor="onb-license-no">营业执照编号（可选）</label>
                    <input id="onb-license-no" className="field" maxLength={64} value={form.businessLicenseNo ?? ""}
                      onChange={fieldHandler("businessLicenseNo")} placeholder="如与 USCC 一致可留空" />
                  </div>
                  <div>
                    <label className="label" htmlFor="onb-enterprise">企业名称 *</label>
                    <input id="onb-enterprise" className="field" maxLength={128} value={form.enterpriseName ?? ""}
                      onChange={fieldHandler("enterpriseName")} placeholder="与营业执照一致的企业全称" />
                  </div>
                  <div>
                    <label className="label" htmlFor="onb-legal">法定代表人 *</label>
                    <input id="onb-legal" className="field" maxLength={64} value={form.legalPersonName ?? ""}
                      onChange={fieldHandler("legalPersonName")} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="label" htmlFor="onb-address">注册地址</label>
                    <input id="onb-address" className="field" maxLength={256} value={form.registeredAddress ?? ""}
                      onChange={fieldHandler("registeredAddress")} placeholder="省 / 市 / 区 + 详细地址" />
                  </div>
                </div>
              </div>
            ) : null}

            {/* 第二步：联系人 */}
            {step === 1 ? (
              <div className="mt-7 grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="onb-contact-name">联系人姓名 *</label>
                  <input id="onb-contact-name" className="field" maxLength={64} value={form.contactName ?? ""}
                    onChange={fieldHandler("contactName")} autoComplete="name" />
                </div>
                <div>
                  <label className="label" htmlFor="onb-contact-phone">联系电话 *</label>
                  <input id="onb-contact-phone" className="field" maxLength={32} value={form.contactPhone ?? ""}
                    onChange={fieldHandler("contactPhone")} placeholder="11 位手机号或区号-座机" autoComplete="tel" />
                  {form.contactPhone && !checkPhone(form.contactPhone).valid ? (
                    <FieldHint>{checkPhone(form.contactPhone).message}</FieldHint>
                  ) : null}
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="onb-contact-email">联系邮箱 *</label>
                  <input id="onb-contact-email" type="email" className="field" maxLength={128}
                    value={form.contactEmail ?? ""} onChange={fieldHandler("contactEmail")}
                    placeholder="用于接收审核与补正通知（ONB-1 暂不真实发信）" autoComplete="email" />
                  {form.contactEmail && !checkEmail(form.contactEmail).valid ? (
                    <FieldHint>{checkEmail(form.contactEmail).message}</FieldHint>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* 第三步：店铺/类目/品牌 + 协议 */}
            {step === 2 ? (
              <div className="mt-7 space-y-7">
                <div>
                  <p className="label">经营类目 *（首批 6 个预设类目，可多选）</p>
                  <CategoryPicker presets={presets} selected={categories} onChange={setCategories} />
                </div>
                <div>
                  <label className="label" htmlFor="onb-brands">经营品牌（多个用英文逗号分隔）</label>
                  <input id="onb-brands" className="field" maxLength={256} value={form.brandNames ?? ""}
                    onChange={fieldHandler("brandNames")} placeholder="如：SIEMENS,正泰,自有品牌名" />
                </div>
                <label className="flex items-start gap-3 border border-line bg-mist/60 px-5 py-4 text-[13px] leading-relaxed text-slate">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#1c5d99]"
                    checked={form.agreementAccepted === "Y"}
                    onChange={(event) => update("agreementAccepted", event.target.checked ? "Y" : "N")}
                  />
                  <span>
                    我已阅读并同意
                    <span className="mx-1 font-bold text-ink">《SOFBiz 平台商家入驻服务协议》</span>
                    及资质真实性承诺。我理解当前协议文本为
                    <span className="mx-1 font-semibold text-[#8a5a00]">ONB-1 占位版本，待法务确认</span>
                    ，正式条款以法务发布版本为准。
                  </span>
                </label>
              </div>
            ) : null}

            {/* 第四步：资质元数据 + 确认 */}
            {step === 3 ? (
              <div className="mt-7 space-y-6">
                {draftNo ? (
                  <QualificationPanel
                    applicationNo={draftNo}
                    qualTypes={qualTypes}
                    initial={qualifications}
                    storeType={form.storeType}
                    onItemsChange={setQualifications}
                  />
                ) : (
                  <p className="border border-dashed border-line bg-mist/50 px-5 py-8 text-center text-sm text-slate">
                    正在创建草稿…如长时间未就绪，请先点击下方「保存草稿」。
                  </p>
                )}

                <div className="border border-line bg-mist/60 p-5">
                  <p className="text-sm font-black text-ink">提交前确认</p>
                  <ul className="mt-3 grid gap-2 text-[13px] text-slate sm:grid-cols-2">
                    <li>店铺：{form.shopName || "未填写"}（{form.storeType}）</li>
                    <li>企业：{form.enterpriseName || "未填写"}</li>
                    <li>USCC：{form.uscc || "未填写"}</li>
                    <li>联系人：{form.contactName || "未填写"} {form.contactPhone}</li>
                    <li className="sm:col-span-2">
                      类目：{categories.map((item) => item.name).join("、") || "未选择"}
                    </li>
                    <li className="sm:col-span-2">
                      资质：{qualifications.length} 条
                      {qualifications.some(
                        (item) => normalizeQualType(item.qualType) === "BUSINESS_LICENSE"
                      )
                        ? "（含营业执照）"
                        : "（缺少营业执照，无法提交）"}
                    </li>
                  </ul>
                </div>
              </div>
            ) : null}

            {/* 底部操作条 */}
            <div className="mt-9 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
              <div className="flex gap-3">
                {step > 0 ? (
                  <button type="button" className="btn-outline" onClick={() => setStep((value) => value - 1)}
                    disabled={saving || submitting}>
                    上一步
                  </button>
                ) : null}
                {step < STEPS.length - 1 ? (
                  <button type="button" className="btn-primary" onClick={() => void goStep(step + 1)}
                    disabled={saving}>
                    {saving ? "正在保存草稿…" : "下一步"}
                  </button>
                ) : (
                  <button type="button" className="btn-primary" onClick={() => void onSubmit()}
                    disabled={submitting || saving}>
                    {submitting ? "正在提交…" : "确认提交入驻申请"}
                  </button>
                )}
              </div>
              <button type="button" className="text-sm font-semibold text-slate underline-offset-4 hover:text-ink hover:underline"
                onClick={() => void onSaveDraft()} disabled={saving || submitting}>
                {saving ? "保存中…" : draftNo ? "保存当前修改到草稿" : "先保存草稿，稍后继续"}
              </button>
            </div>
          </>
        )}
      </div>

      {/* 右侧进度/帮助栏 */}
      <aside className="space-y-5">
        <div className="border border-line bg-ink p-6 text-white">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/45">Draft / 草稿</p>
          {draftNo ? (
            <>
              <p className="mt-3 break-all font-mono text-lg font-bold">{draftNo}</p>
              <div className="mt-3">
                <CopyButton text={draftNo} label="复制单号" />
              </div>
              <p className="mt-4 text-xs leading-relaxed text-white/55">
                草稿号已保存在本浏览器。提交前可随时刷新续填；提交成功后可在状态页跟踪审核与补正。
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-white/65">
              尚未生成草稿。点击「保存草稿」或推进到资质步骤时会自动创建，单号以 MA 开头。
            </p>
          )}
        </div>
        <div className="border border-line bg-white p-6">
          <p className="label">办理提示</p>
          <ul className="space-y-3 text-[13px] leading-relaxed text-slate">
            <li>1. 统一社会信用代码为 18 位，前端会复算校验位，最终以后端校验为准。</li>
            <li>2. 提交前至少登记 1 条营业执照（BUSINESS_LICENSE）资质元数据。</li>
            <li>3. 经销店（DEALER）还需登记品牌授权书（BRAND_AUTH）。</li>
            <li>4. 文件流上传在 ONB-2 开放，当前仅记录文件名、类型与大小。</li>
          </ul>
          <Link href="/sell" className="mt-5 inline-block text-xs font-bold text-accent-dark underline-offset-4 hover:underline">
            返回招商首页查看流程与费用说明
          </Link>
        </div>
      </aside>
    </div>
  )
}
