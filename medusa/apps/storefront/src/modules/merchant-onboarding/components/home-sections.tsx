/**
 * /sell 招商首页的纯展示区块：店型卡、流程条、类目矩阵、材料清单、协议与 FAQ。
 * 服务端组件可直接渲染（无状态/无事件）。
 */

import type { OnbAgreement, OnbCategoryPreset, OnbQualType, OnbStoreType } from "../types"

/** 店型差异化材料短码 → 中文说明（配置未返回 qualTypes 时兜底）。 */
const QUAL_LABEL_FALLBACK: Record<string, string> = {
  BUSINESS_LICENSE: "营业执照",
  BRAND_AUTH: "品牌授权书",
  PRODUCTION_LICENSE: "生产/工业许可证（选填）",
  ISO_CERT: "体系认证（选填）",
  LEGAL_PERSON_ID: "法人/经办人身份证明",
  OTHER: "其他补充材料",
}

function qualLabel(code: string, qualTypes: OnbQualType[]): string {
  return qualTypes.find((item) => item.code === code)?.name ?? QUAL_LABEL_FALLBACK[code] ?? code
}

export function StoreTypeCards({
  storeTypes,
  qualTypes,
}: {
  storeTypes: OnbStoreType[]
  qualTypes: OnbQualType[]
}) {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {storeTypes.map((storeType, index) => (
        <article
          key={storeType.code}
          className="group flex flex-col border border-line bg-white p-7 transition-colors hover:border-ink"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-slate">
              Store Type 0{index + 1}
            </span>
            <span className="flex h-8 w-8 items-center justify-center border border-line font-mono text-xs font-bold text-steel">
              {storeType.code.slice(0, 1)}
            </span>
          </div>
          <h3 className="mt-5 text-xl font-black tracking-tight text-ink">{storeType.name}</h3>
          {storeType.tmallMapping ? (
            <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-dark">
              {storeType.tmallMapping}
            </p>
          ) : null}
          <p className="mt-4 flex-1 text-sm leading-relaxed text-slate">{storeType.description}</p>
          <div className="mt-6 border-t border-line pt-5">
            <p className="label">所需材料</p>
            <ul className="space-y-2">
              {(storeType.requiredQualTypes ?? ["BUSINESS_LICENSE"]).map((code) => (
                <li key={code} className="flex items-start gap-2 text-[13px] text-steel">
                  <svg viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1d7a43]" fill="none" aria-hidden>
                    <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.8" />
                  </svg>
                  {qualLabel(code, qualTypes)}
                  {code === "BRAND_AUTH" ? (
                    <span className="ml-1 bg-[#fdf6e7] px-1.5 py-0.5 text-[10px] font-bold text-[#8a5a00]">
                      经销店必填
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </article>
      ))}
    </div>
  )
}

export function ProcessSteps({ steps }: { steps: string[] }) {
  return (
    <ol className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
      {steps.map((step, index) => (
        <li key={step} className="relative bg-white p-7">
          <span className="font-mono text-3xl font-black text-line">0{index + 1}</span>
          <p className="mt-4 text-sm font-bold leading-relaxed text-ink">{step}</p>
          {index < steps.length - 1 ? (
            <svg
              viewBox="0 0 24 24"
              className="absolute right-5 top-7 hidden h-5 w-5 text-line lg:block"
              fill="none"
              aria-hidden
            >
              <path d="M5 12h14m-6-6l6 6-6 6" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

export function CategoryPresetGrid({ presets }: { presets: OnbCategoryPreset[] }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden border border-line bg-line md:grid-cols-3">
      {presets.map((preset) => {
        const name = preset.categoryName ?? preset.name ?? preset.code
        return (
          <div key={preset.code} className="flex items-center gap-4 bg-white px-6 py-6">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-ink font-mono text-[11px] font-bold tracking-wider text-white">
              {preset.code}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink">{name}</p>
              <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
                Preset Category
              </p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function QualTypePanel({ qualTypes }: { qualTypes: OnbQualType[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {qualTypes.map((qualType) => (
        <li key={qualType.code} className="flex items-start gap-3 border border-line bg-mist/60 px-5 py-4">
          <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-steel" fill="none" aria-hidden>
            <path
              d="M5 3h7l4 4v10H5V3z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path d="M12 3v4h4M8 11h5M8 14h5" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          <div>
            <p className="text-sm font-bold text-ink">{qualType.name}</p>
            <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
              {qualType.code}
              {qualType.enumId ? ` · ${qualType.enumId}` : ""}
            </p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function AgreementBlock({
  agreement,
  feeNote,
}: {
  agreement: OnbAgreement | null
  feeNote?: string
}) {
  return (
    <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
      <div className="border border-line bg-white p-7">
        <p className="label">入驻协议 / Agreement</p>
        <h3 className="text-base font-black text-ink">
          {agreement?.title ?? "SOFBiz 平台商家入驻服务协议"}
        </h3>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          协议版本：
          <span className="font-mono text-xs text-steel">{agreement?.version ?? "ONB-1-DRAFT"}</span>
          。当前协议文本为 ONB-1 占位版本，待法务确认；正式条款（含资质真实性、平台管理、
          违规处置、数据与保密等）以法务发布版本为准，勾选与留痕记录将随申请单一并保存。
        </p>
        <p className="mt-4 inline-flex items-center gap-2 border border-[#f0d9a8] bg-[#fdf6e7] px-3 py-2 text-[11px] font-semibold text-[#8a5a00]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#d39a1f]" aria-hidden />
          协议文本为 ONB-1 占位版本，待法务确认
        </p>
      </div>
      <div className="border border-ink bg-ink p-7 text-white">
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/45">
          费用口径 / Fee Note
        </p>
        <h3 className="mt-3 text-base font-black">试点期零入驻费</h3>
        <p className="mt-3 text-sm leading-relaxed text-white/65">{feeNote}</p>
      </div>
    </div>
  )
}

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: "没有营业执照可以申请吗？",
    a: "不可以。入驻申请提交时必须登记至少一个 BUSINESS_LICENSE（营业执照）资质元数据，且统一社会信用代码需通过 18 位校验。ONB-1 暂不接收文件流，仅登记文件名、类型与大小，附件上传通道将在 ONB-2 开放。",
  },
  {
    q: "工厂店、经销店、专营店怎么选？",
    a: "自产或自有品牌选工厂/品牌店；持有品牌授权选授权经销店（必须登记 BRAND_AUTH 品牌授权书）；多品牌多类目综合经营选工业品专营店。店型不与账号角色强绑定，但决定差异化材料要求。",
  },
  {
    q: "提交后还能修改吗？",
    a: "审核员发起补正（状态为待补正 SUPPLEMENT）时，可在状态页直接修改主体、联系人、类目与品牌并补正重提；草稿状态可随时保存后续填。其他状态下申请进入正式审核流程，如需变更请联系审核员。",
  },
  {
    q: "审核通过后多久可以开店？",
    a: "审核通过后平台会幂等执行开店编排（企业主体、卖家角色、租户档案与产品店铺）。若状态显示「开店异常 · 平台重试中」，无需重新申请，平台会自动/人工重试，可稍后刷新状态页或联系审核员。",
  },
  {
    q: "申请进度如何查询？",
    a: "在本页顶部「查询申请进度」输入申请单号（MA 开头），或登录后进入 /sell/status/{申请单号} 查看完整时间线、审核意见与补正要求。",
  },
]

export function FaqSection() {
  return (
    <div className="divide-y divide-line border-y border-line">
      {FAQ_ITEMS.map((item) => (
        <details key={item.q} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-[15px] font-bold text-ink marker:hidden [&::-webkit-details-marker]:hidden">
            {item.q}
            <span className="flex h-7 w-7 shrink-0 items-center justify-center border border-line text-lg leading-none text-slate transition-transform group-open:rotate-45">
              +
            </span>
          </summary>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate">{item.a}</p>
        </details>
      ))}
    </div>
  )
}
