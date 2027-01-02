import type { Metadata } from "next"
import Link from "next/link"
import { getOnboardingConfig } from "@/modules/merchant-onboarding/api"
import {
  AgreementBlock,
  CategoryPresetGrid,
  FaqSection,
  ProcessSteps,
  QualTypePanel,
  StoreTypeCards,
} from "@/modules/merchant-onboarding/components/home-sections"
import { StatusLookup } from "@/modules/merchant-onboarding/components/status-lookup"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "商家入驻 · 工业品平台招商",
  description:
    "SOFBiz 工业品供应链平台商家入驻：工厂/品牌店、授权经销店、工业品专营店三类店型，在线提交企业资质、查询审核进度与补正。",
  alternates: { canonical: "/sell" },
}

const HIGHLIGHTS = [
  { title: "试点期零入驻费", desc: "ONB-1 暂免入驻费与年费，保证金与佣金规则在 ONB-3 公示。" },
  { title: "全流程线上跟踪", desc: "提交、受理、补正、通过、开店，状态时间线全程留痕可查。" },
  { title: "补正一次说清", desc: "审核意见聚合展示，在线修改主体、类目与资质后补正重提。" },
  { title: "审核通过幂等开店", desc: "企业主体、卖家角色与产品店铺自动开通，重试不产生重复数据。" },
]

export default async function SellHomePage() {
  // 首屏服务端取配置；BFF 不可用时 api 层返回内置兜底常量，保证页面可打开。
  const config = await getOnboardingConfig()

  return (
    <>
      {/* Hero：克制的工业蓝/钢灰体系，避免通用紫色渐变 */}
      <section className="relative overflow-hidden border-b border-white/10 bg-ink text-white">
        <div className="grid-lines absolute inset-0 opacity-40" aria-hidden />
        <div
          className="absolute inset-0 opacity-[0.16]"
          aria-hidden
          style={{
            backgroundImage:
              "linear-gradient(120deg, transparent 0%, transparent 55%, rgba(47,120,183,0.55) 100%)",
          }}
        />
        <div className="shell relative z-10 pb-16 pt-20 sm:pb-24 sm:pt-24">
          <p className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.24em] text-white/55">
            <span className="h-px w-10 bg-accent" />
            Merchant Onboarding · 平台招商
          </p>
          <h1 className="mt-6 max-w-3xl text-4xl font-black leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
            把工厂、品牌与工业品
            <br />
            卖给八大产业的采购方
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-white/65 sm:text-lg">
            SOFBiz 以交易在 Medusa、主数据与供应链在 OFBiz 的双底座，为入驻商家提供
            企业资质审核、经营类目授权、卖家店铺自动开通与订单履约协同。
            从提交申请到开店，全流程线上留痕、进度可查。
          </p>

          <div className="mt-9 flex flex-col gap-4 lg:flex-row lg:items-center">
            <div className="flex flex-wrap gap-3">
              <Link href="/sell/apply" className="btn-primary px-8 py-3.5 text-base">
                立即申请入驻
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" aria-hidden>
                  <path d="M4 10h12m-5-5l5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
              <Link
                href="#process"
                className="btn border border-white/25 px-8 py-3.5 text-base text-white hover:border-white hover:bg-white hover:text-ink"
              >
                了解入驻流程
              </Link>
            </div>
          </div>

          <div className="mt-10">
            <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-white/40">
              已有申请单？查询审核 / 补正进度
            </p>
            <StatusLookup />
          </div>
        </div>
      </section>

      {/* 价值条 */}
      <section className="border-b border-line bg-mist">
        <div className="shell grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
          {HIGHLIGHTS.map((item) => (
            <div key={item.title} className="bg-white px-7 py-7">
              <p className="text-sm font-black text-ink">{item.title}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-slate">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 三类店型 */}
      <section className="shell py-20 sm:py-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow">Store Types / 店铺类型</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
              三类店型，匹配不同货源结构
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-slate">
            对标成熟平台的旗舰店、专卖店与专营店体系，按工业品 B2B 场景简化；
            店型决定差异化材料要求，不与账号角色强绑定。
          </p>
        </div>
        <div className="mt-12">
          <StoreTypeCards storeTypes={config.storeTypes} qualTypes={config.qualTypes} />
        </div>
      </section>

      {/* 入驻流程 */}
      <section id="process" className="scroll-mt-20 border-y border-line bg-mist/60 py-20 sm:py-24">
        <div className="shell">
          <div className="max-w-2xl">
            <p className="eyebrow">Process / 入驻流程</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
              四步完成入驻与开店
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate">
              申请提交后进入平台审核队列；如需补正，审核意见会明确到字段与材料，
              在状态页修改后即可补正重提，无需重新建单。
            </p>
          </div>
          <div className="mt-12">
            <ProcessSteps steps={config.processSteps} />
          </div>
        </div>
      </section>

      {/* 预设经营类目 */}
      <section className="shell py-20 sm:py-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow">Categories / 首批开放类目</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
              六大预设经营类目
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-slate">
            首批开放类目覆盖 SOFBiz 八大产业主线；申请时可多选，类目授权与后续商品发布权限挂钩。
          </p>
        </div>
        <div className="mt-12">
          <CategoryPresetGrid presets={config.categoryPresets} />
        </div>
      </section>

      {/* 资质材料 */}
      <section className="border-y border-line bg-mist/60 py-20 sm:py-24">
        <div className="shell">
          <div className="max-w-2xl">
            <p className="eyebrow">Qualifications / 资质材料</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
              需要准备哪些材料
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate">
              ONB-1 先登记资质文件元数据（文件名、类型、大小），真实文件流上传与 OCR
              验真将在 ONB-2 开放；所有材料仅用于入驻审核与审计留痕。
            </p>
          </div>
          <div className="mt-12">
            <QualTypePanel qualTypes={config.qualTypes} />
          </div>
        </div>
      </section>

      {/* 协议与费用 */}
      <section className="shell py-20 sm:py-24">
        <div className="mx-auto max-w-4xl">
          <div className="text-center">
            <p className="eyebrow">Agreement & Fees / 协议与费用</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink sm:text-4xl">
              先把规则说在前面
            </h2>
          </div>
          <div className="mt-12">
            <AgreementBlock agreement={config.agreement} feeNote={config.feeNote} />
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-line bg-mist/60 py-20 sm:py-24">
        <div className="shell grid gap-12 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div>
            <p className="eyebrow">FAQ / 常见问题</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-ink">入驻问答</h2>
            <p className="mt-4 text-sm leading-relaxed text-slate">
              还有疑问？可先提交申请，审核员会在审核过程中通过补正意见与你沟通。
            </p>
            <Link href="/sell/apply" className="btn-dark mt-7">
              立即申请入驻
            </Link>
          </div>
          <FaqSection />
        </div>
      </section>

      {/* 底部最终 CTA */}
      <section className="bg-ink text-white">
        <div className="shell flex flex-col items-start justify-between gap-6 py-16 sm:py-20 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-2xl font-black tracking-tight sm:text-3xl">
              准备好把生意搬到 SOFBiz 了吗？
            </h2>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/60">
              草稿可随时保存续填；提交后可凭申请单号在本站查询进度、接收补正意见。
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/sell/apply" className="btn-primary px-8 py-3.5 text-base">
              立即申请入驻
            </Link>
            <Link
              href="/login?redirect=%2Fsell%2Fapply"
              className="btn border border-white/25 px-8 py-3.5 text-base text-white hover:border-white hover:bg-white hover:text-ink"
            >
              已有账号，直接登录
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
