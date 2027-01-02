import type { Metadata } from "next"
import { ApplicationForm } from "@/modules/merchant-onboarding/components/application-form"
import { getOnboardingConfig } from "@/modules/merchant-onboarding/api"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "商家入驻申请",
  description: "填写企业主体、联系人、经营类目与资质元数据，提交 SOFBiz 平台商家入驻申请。",
  robots: { index: false, follow: false },
  alternates: { canonical: "/sell/apply" },
}

type SearchParams = Promise<{ no?: string | string[] }>

function first(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value
  if (Array.isArray(value) && typeof value[0] === "string") return value[0]
  return undefined
}

export default async function SellApplyPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams
  const draftNo = first(raw.no)?.trim() || undefined
  // 配置仅用于店型/类目/资质选项渲染；失败时 api 层返回兜底常量。
  const config = await getOnboardingConfig()

  return (
    <div className="border-b border-line bg-mist/50">
      <div className="shell py-12 sm:py-16">
        <p className="eyebrow">Merchant Application / 入驻申请</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
          平台商家入驻申请
        </h1>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-slate">
          按四步完成主体、联系人、经营类目与资质信息。可先保存草稿并随时续填；
          提交后由平台审核，补正要求与审核进度可在状态页实时查看。
        </p>

        <div className="mt-10">
          <ApplicationForm
            initialNo={draftNo}
            storeTypes={config.storeTypes}
            presets={config.categoryPresets}
            qualTypes={config.qualTypes}
          />
        </div>
      </div>
    </div>
  )
}
