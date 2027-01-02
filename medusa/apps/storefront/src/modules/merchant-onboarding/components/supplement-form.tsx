"use client"

/**
 * SUPPLEMENT（待补正）状态下的补正表单：
 * 允许编辑 SaveRequest 全部字段与经营类目，提交到 /supplement 补正重提。
 * 若返回 40916，提示状态已变化并提供刷新；42259 聚合错误在顶部逐条展示。
 */

import { useRouter } from "next/navigation"
import { useState } from "react"
import { supplementApplication } from "../api"
import { checkUscc, pairCategories, serializeCategories } from "../domain"
import { DRAFT_STORAGE_KEY, type OnbApplication, type OnbCategoryPreset, type SaveApplicationRequest } from "../types"
import { CategoryPicker, type SelectedCategory } from "./category-picker"
import { ErrorList } from "./ui"

export function SupplementForm({
  application,
  presets,
}: {
  application: OnbApplication
  presets: OnbCategoryPreset[]
}) {
  const router = useRouter()
  // OFBiz 详情对申请人掩码 USCC/电话/邮箱；补正表单回填本地缓存的完整值，避免把掩码回填成可编辑值。
  const [form, setForm] = useState<SaveApplicationRequest>(() => {
    const readLocal = (key: string): string => {
      try {
        return window.localStorage.getItem(key) ?? ""
      } catch {
        return ""
      }
    }
    const no = application.applicationNo
    const raw = application.uscc ?? ""
    const cached = readLocal(`${DRAFT_STORAGE_KEY}_uscc_${no}`)
    const masked = raw.includes("*")
    const uscc = masked && cached && checkUscc(cached).valid ? cached : masked ? "" : raw
    const rawPhone = application.contactPhone ?? ""
    const rawEmail = application.contactEmail ?? ""
    const phone = rawPhone.includes("*")
      ? readLocal(`${DRAFT_STORAGE_KEY}_phone_${no}`)
      : rawPhone
    const email = rawEmail.includes("*")
      ? readLocal(`${DRAFT_STORAGE_KEY}_email_${no}`)
      : rawEmail
    return {
      shopName: application.shopName ?? "",
      storeType: application.storeType ?? "CATEGORY",
      uscc,
      businessLicenseNo: application.businessLicenseNo ?? "",
      enterpriseName: application.enterpriseName ?? "",
      legalPersonName: application.legalPersonName ?? "",
      registeredAddress: application.registeredAddress ?? "",
      contactName: application.contactName ?? "",
      contactPhone: phone,
      contactEmail: email,
      brandNames: application.brandNames ?? "",
      agreementAccepted: (application.agreementAccepted as "Y" | "N") ?? "Y",
    }
  })
  const [categories, setCategories] = useState<SelectedCategory[]>(
    application.categories?.length
      ? application.categories.map((item) => ({
          code: item.categoryCode,
          name: item.categoryName ?? item.categoryCode,
        }))
      : pairCategories(application.categoryCodes, application.categoryNames)
  )
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const update = <K extends keyof SaveApplicationRequest>(key: K, value: SaveApplicationRequest[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrors([])
    setConflict(null)

    const serialized = serializeCategories(categories)
    const body: SaveApplicationRequest = {
      ...form,
      shopName: form.shopName?.trim(),
      uscc: form.uscc?.trim().toUpperCase(),
      contactPhone: form.contactPhone?.trim(),
      contactEmail: form.contactEmail?.trim(),
      categoryCodes: serialized.categoryCodes,
      categoryNames: serialized.categoryNames,
    }
    // 掩码且本地无完整值时 USCC 为空：不携带该字段，避免把后端已存的 USCC 清空。
    if (!body.uscc) delete body.uscc
    // 提交成功前回写完整联系方式缓存（供后续回填绕过详情掩码）
    try {
      if (body.uscc) window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_uscc_${application.applicationNo}`, body.uscc)
      if (body.contactPhone && !body.contactPhone.includes("*")) {
        window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_phone_${application.applicationNo}`, body.contactPhone)
      }
      if (body.contactEmail && !body.contactEmail.includes("*")) {
        window.localStorage.setItem(`${DRAFT_STORAGE_KEY}_email_${application.applicationNo}`, body.contactEmail)
      }
    } catch {
      // 忽略
    }

    setSubmitting(true)
    const result = await supplementApplication(application.applicationNo, body)
    setSubmitting(false)

    if (!result.ok) {
      if (result.code === 42259) {
        setErrors(result.message.split(/[；;]/).map((s) => s.trim()).filter(Boolean))
      } else if (result.code === 40916) {
        setConflict("申请状态已发生变化，补正提交被拒绝，请刷新页面查看最新状态。")
      } else if (result.code === 40433) {
        setErrors(["申请不存在或无权访问"])
      } else if (result.code === 40311) {
        setErrors(["登录状态已失效，请重新登录后再补正"])
      } else {
        setErrors([result.message])
      }
      return
    }
    setDone(true)
    router.refresh()
  }

  if (done) {
    return (
      <div className="border border-[#bfe3cd] bg-[#edf9f1] px-6 py-8 text-center">
        <p className="text-base font-black text-[#1d7a43]">补正材料已重新提交</p>
        <p className="mt-2 text-sm text-slate">申请已回到「已提交 · 待受理」状态，等待审核员再次审核。</p>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <ErrorList errors={errors} title="补正提交未通过" />
      {conflict ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-4 text-sm text-[#8a5a00]">
          <span>{conflict}</span>
          <button type="button" className="btn-dark px-4 py-2 text-xs" onClick={() => router.refresh()}>
            刷新最新状态
          </button>
        </div>
      ) : null}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-black text-ink">主体与店铺信息</legend>
        <div>
          <label className="label" htmlFor="sup-shop">店铺名称 *</label>
          <input id="sup-shop" className="field" value={form.shopName ?? ""} maxLength={128}
            onChange={(e) => update("shopName", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sup-type">店铺类型 *</label>
          <select id="sup-type" className="field" value={form.storeType ?? "CATEGORY"}
            onChange={(e) => update("storeType", e.target.value)}>
            <option value="FACTORY">工厂/品牌店（FACTORY）</option>
            <option value="DEALER">授权经销店（DEALER）</option>
            <option value="CATEGORY">工业品专营店（CATEGORY）</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sup-uscc">统一社会信用代码 *</label>
          <input id="sup-uscc" className="field font-mono uppercase" value={form.uscc ?? ""} maxLength={18}
            onChange={(e) => update("uscc", e.target.value.toUpperCase())} />
        </div>
        <div>
          <label className="label" htmlFor="sup-license">营业执照编号</label>
          <input id="sup-license" className="field" value={form.businessLicenseNo ?? ""} maxLength={64}
            onChange={(e) => update("businessLicenseNo", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sup-enterprise">企业名称 *</label>
          <input id="sup-enterprise" className="field" value={form.enterpriseName ?? ""} maxLength={128}
            onChange={(e) => update("enterpriseName", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sup-legal">法定代表人 *</label>
          <input id="sup-legal" className="field" value={form.legalPersonName ?? ""} maxLength={64}
            onChange={(e) => update("legalPersonName", e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="sup-address">注册地址</label>
          <input id="sup-address" className="field" value={form.registeredAddress ?? ""} maxLength={256}
            onChange={(e) => update("registeredAddress", e.target.value)} />
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-black text-ink">联系人</legend>
        <div>
          <label className="label" htmlFor="sup-name">联系人姓名 *</label>
          <input id="sup-name" className="field" value={form.contactName ?? ""} maxLength={64}
            onChange={(e) => update("contactName", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sup-phone">联系电话 *</label>
          <input id="sup-phone" className="field" value={form.contactPhone ?? ""} maxLength={32}
            onChange={(e) => update("contactPhone", e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="sup-email">联系邮箱 *</label>
          <input id="sup-email" type="email" className="field" value={form.contactEmail ?? ""} maxLength={128}
            onChange={(e) => update("contactEmail", e.target.value)} />
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-black text-ink">经营类目与品牌</legend>
        <CategoryPicker presets={presets} selected={categories} onChange={setCategories} />
        <div>
          <label className="label" htmlFor="sup-brands">经营品牌（多个用英文逗号分隔）</label>
          <input id="sup-brands" className="field" value={form.brandNames ?? ""} maxLength={256}
            placeholder="如：SIEMENS,正泰,本地品牌"
            onChange={(e) => update("brandNames", e.target.value)} />
        </div>
        <label className="flex items-start gap-3 text-xs leading-relaxed text-slate">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[#1c5d99]"
            checked={form.agreementAccepted === "Y"}
            onChange={(e) => update("agreementAccepted", e.target.checked ? "Y" : "N")}
          />
          <span>我确认已阅读并同意《SOFBiz 平台商家入驻服务协议》（ONB-1 占位版本，待法务确认）。</span>
        </label>
      </fieldset>

      <div className="flex flex-wrap items-center gap-4 border-t border-line pt-6">
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? "补正提交中…" : "提交补正并重新送审"}
        </button>
        <span className="text-xs text-slate">补正提交后申请将重新进入审核队列。</span>
      </div>
    </form>
  )
}
