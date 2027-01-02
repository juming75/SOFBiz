import type { Metadata } from "next"
import Link from "next/link"
import { getApplication, getOnboardingConfig } from "@/modules/merchant-onboarding/api"
import { StatusDetail } from "@/modules/merchant-onboarding/components/status-detail"
import { LoginRequired } from "@/modules/merchant-onboarding/components/ui"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "入驻申请进度",
  robots: { index: false, follow: false },
  alternates: { canonical: "/sell/status" },
}

type PageParams = Promise<{ applicationNo: string }>

export default async function SellStatusPage({ params }: { params: PageParams }) {
  const { applicationNo: rawNo } = await params
  const applicationNo = decodeURIComponent(rawNo).trim()
  const [result, config] = await Promise.all([getApplication(applicationNo), getOnboardingConfig()])

  return (
    <div className="border-b border-line bg-mist/50">
      <div className="shell py-12 sm:py-16">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Application Tracker / 进度查询</p>
            <h1 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">入驻申请进度</h1>
          </div>
          <nav className="flex items-center gap-2 text-xs font-semibold text-slate">
            <Link href="/sell" className="hover:text-ink">招商首页</Link>
            <span aria-hidden>/</span>
            <span className="font-mono text-ink">{applicationNo}</span>
          </nav>
        </div>

        {!result.ok ? (
          result.code === 40311 ? (
            <LoginRequired
              message="查询入驻申请需要先登录经办人账号；若你还没有平台账号，请先在登录页使用入驻经办人账号登录（本地演示：carpai_applicant）。"
              backHref={`/sell/status/${encodeURIComponent(applicationNo)}`}
            />
          ) : result.code === 40433 ? (
            <div className="border border-line bg-white px-6 py-16 text-center">
              <p className="text-lg font-black text-ink">申请不存在或无权访问</p>
              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate">
                请核对申请单号是否正确（MA 开头）。为避免单号枚举，平台对不存在的申请与他人的申请统一返回该提示。
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href="/sell" className="btn-primary">返回招商首页</Link>
                <Link href="/sell/apply" className="btn-outline">发起新的入驻申请</Link>
              </div>
            </div>
          ) : (
            <div className="border border-[#f3c6c6] bg-[#fdeeee] px-6 py-14 text-center">
              <p className="text-lg font-black text-[#b42318]">申请详情加载失败</p>
              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#7a271a]">{result.message}</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href={`/sell/status/${encodeURIComponent(applicationNo)}`} className="btn-dark">
                  重新加载
                </Link>
                <Link href="/sell" className="btn-outline">返回招商首页</Link>
              </div>
            </div>
          )
        ) : (
          <StatusDetail
            application={result.data}
            presets={config.categoryPresets}
            qualTypes={config.qualTypes}
          />
        )}
      </div>
    </div>
  )
}
