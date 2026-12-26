import type { Metadata } from "next"
import Link from "next/link"
import { AssistantChat } from "@/components/growth/assistant-chat"

export const metadata: Metadata = {
  title: "AI 导购助手",
  description: "SOFBiz AI 导购助手：查找站内商品、说明询价与下单流程，回答带 AI 标识，不替代正式报价。",
  alternates: { canonical: "/assistant" },
}

export default function AssistantPage() {
  return (
    <div className="shell py-14">
      <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <div>
          <p className="eyebrow">AI 导购 / Assistant</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">AI 导购助手</h1>
          <p className="mt-4 text-sm leading-relaxed text-slate">
            可以帮您查找站内商品、说明规格与下单流程，并在识别到采购意向时引导您提交询价。
            所有回答由 AI 生成并显式标识，涉及价格、库存与交期时以商品详情和正式询价为准。
          </p>
          <div className="mt-8 space-y-3 border-t border-line pt-6 text-xs leading-relaxed text-slate">
            <p>· 不承诺价格、库存与交期，不编造认证或参数</p>
            <p>· 对话会按合规口径脱敏留存，用于服务改进</p>
            <p>· 需要人工确认时，请通过询价或联系销售</p>
            <p>
              查看 <Link href="/privacy" className="underline underline-offset-4">隐私说明</Link>，
              或直接 <Link href="/quote" className="underline underline-offset-4">提交询价</Link>。
            </p>
          </div>
        </div>
        <div>
          <AssistantChat context={{ path: "/assistant", source: "page" }} />
        </div>
      </div>
    </div>
  )
}
