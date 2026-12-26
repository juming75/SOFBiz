import type { Metadata } from "next"
import { RfqForm, type RfqPrefill } from "@/components/growth/rfq-form"
import { listProductsByIds } from "@/lib/data/products"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "提交询价",
  description: "提交工业品采购询价，记录规格、数量、交期与来源渠道，由销售跟进并给出正式报价。",
  alternates: { canonical: "/quote" },
}

type SearchParams = Promise<{
  source?: string | string[]
  ref?: string | string[]
  product?: string | string[]
  summary?: string | string[]
}>

const SOURCES = ["product", "content", "clip", "assistant", "quote"] as const

function first(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value
  if (Array.isArray(value) && typeof value[0] === "string") return value[0]
  return undefined
}

export default async function QuotePage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams
  const sourceRaw = first(raw.source)
  const source = (SOURCES as readonly string[]).includes(sourceRaw ?? "")
    ? (sourceRaw as RfqPrefill["source"])
    : "quote"
  const productId = first(raw.product)?.slice(0, 128)
  const summary = first(raw.summary)?.slice(0, 200)
  const products = productId ? await listProductsByIds([productId]).catch(() => []) : []
  const product = products[0]

  const prefill: RfqPrefill = {
    source,
    sourceRef: first(raw.ref)?.slice(0, 128),
    productId: product?.id ?? (productId && !products.length ? productId : undefined),
    productTitle: product?.title,
    summary,
  }

  return (
    <div className="shell py-14">
      <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <div>
          <p className="eyebrow">询价 / Request for Quotation</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">提交采购询价</h1>
          <p className="mt-4 text-sm leading-relaxed text-slate">
            告诉我们规格、数量与交期，销售会结合库存与产能给出正式报价。
            询价只采集线索，不会自动生成报价单、合同或订单。
          </p>
          <ul className="mt-8 space-y-3 border-t border-line pt-6 text-sm text-slate">
            <li>· 支持从商品详情、内容中心、直播切片与 AI 助手带入上下文</li>
            <li>· 手机号与邮箱至少填写一项，便于销售联系</li>
            <li>· 提交即记录来源与 UTM，便于我们改进内容与选品</li>
            <li>· 正式价格、交期与认证以书面确认和商品详情为准</li>
          </ul>
        </div>

        <div className="border border-line bg-white p-6 sm:p-8">
          <RfqForm prefill={prefill} />
        </div>
      </div>
    </div>
  )
}
