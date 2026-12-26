"use client"

import { useState } from "react"
import { submitRfq, GrowthClientError, trackGrowthEvent } from "@/lib/growth/browser"

export interface RfqPrefill {
  source: "product" | "content" | "clip" | "assistant" | "quote"
  sourceRef?: string
  productId?: string
  productTitle?: string
  summary?: string
}

interface RfqFormState {
  name: string
  phone: string
  email: string
  company: string
  message: string
  deliveryDate: string
  consent: boolean
}

const INITIAL_STATE: RfqFormState = {
  name: "",
  phone: "",
  email: "",
  company: "",
  message: "",
  deliveryDate: "",
  consent: false,
}

export function RfqForm({ prefill }: { prefill: RfqPrefill }) {
  const [form, setForm] = useState<RfqFormState>(() => ({
    ...INITIAL_STATE,
    message: prefill.productTitle
      ? `希望了解「${prefill.productTitle}」的报价与交期。${prefill.summary ?? ""}`.trim()
      : prefill.summary ?? "",
  }))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reference, setReference] = useState<string | null>(null)

  const update = <K extends keyof RfqFormState>(key: K, value: RfqFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    if (!form.name.trim() || form.name.trim().length < 2) {
      setError("请填写联系人姓名（不少于 2 个字符）")
      return
    }
    if (!form.phone.trim() && !form.email.trim()) {
      setError("手机号与邮箱至少填写一项")
      return
    }
    if (form.message.trim().length < 5) {
      setError("请描述您的需求（不少于 5 个字符）")
      return
    }
    if (!form.consent) {
      setError("请先阅读并同意隐私说明")
      return
    }
    setSubmitting(true)
    try {
      const result = await submitRfq({
        name: form.name.trim(),
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        company: form.company.trim() || undefined,
        message: form.message.trim(),
        delivery_date: form.deliveryDate.trim() || undefined,
        source: prefill.source,
        source_ref: prefill.sourceRef,
        items: prefill.productId
          ? [{ product_id: prefill.productId, title: prefill.productTitle }]
          : undefined,
        consent: true,
      })
      setReference(result.reference)
      trackGrowthEvent({
        event_name: "rfq_submit",
        object_type: "rfq",
        object_id: result.id,
        metadata: {
          source: prefill.source,
          deduplicated: result.deduplicated ? 1 : 0,
        },
      })
    } catch (caught) {
      const message =
        caught instanceof GrowthClientError
          ? caught.message
          : "提交失败，请稍后重试或直接联系销售"
      setError(message)
    } finally {
      setSubmitting(false)
    }
  }

  if (reference) {
    return (
      <div className="border border-line bg-mist px-6 py-10 text-center" role="status">
        <p className="eyebrow">询价已受理 / RFQ</p>
        <h2 className="mt-3 text-2xl font-black tracking-tight">受理编号 {reference}</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          我们已记录您的需求与来源渠道，销售将在工作时间内与您联系。该编号仅代表线索受理，
          正式报价以销售确认的书面文件为准。
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-5" noValidate>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="rfq-name">联系人 *</label>
          <input
            id="rfq-name"
            className="field"
            value={form.name}
            maxLength={64}
            onChange={(event) => update("name", event.target.value)}
            autoComplete="name"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="rfq-company">公司</label>
          <input
            id="rfq-company"
            className="field"
            value={form.company}
            maxLength={128}
            onChange={(event) => update("company", event.target.value)}
            autoComplete="organization"
          />
        </div>
        <div>
          <label className="label" htmlFor="rfq-phone">手机号</label>
          <input
            id="rfq-phone"
            className="field"
            value={form.phone}
            maxLength={32}
            inputMode="tel"
            onChange={(event) => update("phone", event.target.value)}
            autoComplete="tel"
            placeholder="手机与邮箱至少填写一项"
          />
        </div>
        <div>
          <label className="label" htmlFor="rfq-email">邮箱</label>
          <input
            id="rfq-email"
            className="field"
            value={form.email}
            maxLength={128}
            type="email"
            onChange={(event) => update("email", event.target.value)}
            autoComplete="email"
          />
        </div>
        <div>
          <label className="label" htmlFor="rfq-delivery">期望交期</label>
          <input
            id="rfq-delivery"
            className="field"
            type="date"
            value={form.deliveryDate}
            onChange={(event) => update("deliveryDate", event.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="rfq-source">来源</label>
          <input
            id="rfq-source"
            className="field bg-mist"
            value={
              prefill.source === "product"
                ? "商品详情"
                : prefill.source === "content"
                  ? "内容中心"
                  : prefill.source === "clip"
                    ? "直播切片"
                    : prefill.source === "assistant"
                      ? "AI 导购助手"
                      : "询价页"
            }
            readOnly
          />
        </div>
      </div>

      {prefill.productTitle ? (
        <p className="border border-line bg-mist px-4 py-3 text-xs text-slate">
          意向商品：<span className="font-semibold text-ink">{prefill.productTitle}</span>
        </p>
      ) : null}

      <div>
        <label className="label" htmlFor="rfq-message">需求描述 *</label>
        <textarea
          id="rfq-message"
          className="field min-h-[160px] resize-y"
          value={form.message}
          maxLength={2000}
          onChange={(event) => update("message", event.target.value)}
          placeholder="请说明规格、数量、材质、交期等要求"
          required
        />
        <p className="mt-1 text-right text-[11px] text-slate">{form.message.length} / 2000</p>
      </div>

      <label className="flex items-start gap-3 text-xs leading-relaxed text-slate">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-black"
          checked={form.consent}
          onChange={(event) => update("consent", event.target.checked)}
        />
        <span>
          我已阅读并同意隐私说明，同意 SOFBiz 使用以上信息与我联系。信息仅用于询价跟进，
          不会用于与本次需求无关的营销。
        </span>
      </label>

      {error ? (
        <p role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? "提交中…" : "提交询价"}
        </button>
        <span className="text-xs text-slate">仅采集线索，不自动生成报价单或订单。</span>
      </div>
    </form>
  )
}
