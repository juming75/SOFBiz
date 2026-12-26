import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "隐私说明",
  description: "SOFBiz 独立站隐私说明：第一方匿名统计、询价信息用途、留存期限与用户选择。",
  alternates: { canonical: "/privacy" },
}

export default function PrivacyPage() {
  return (
    <div className="shell max-w-3xl py-14">
      <p className="eyebrow">隐私说明 / Privacy</p>
      <h1 className="mt-3 text-3xl font-black tracking-tight">隐私说明</h1>
      <p className="mt-4 text-sm leading-relaxed text-slate">
        本页说明 SOFBiz 独立站在浏览、搜索、内容阅读、AI 助手与询价场景下收集的信息范围与用途。
        我们遵循最小必要原则，不收集与交易、服务无关的个人信息。
      </p>

      <section className="mt-10 space-y-4 text-sm leading-relaxed text-slate">
        <h2 className="text-lg font-bold text-ink">1. 第一方匿名统计</h2>
        <p>
          在您同意后，我们会记录页面浏览、商品浏览、搜索词、内容浏览、切片浏览等匿名事件，
          以及来源渠道（UTM/referrer）、匿名访客 ID 与必要的性能信息。此类数据不包含手机号、邮箱、
          身份证号或姓名，仅用于改进选品、内容与站点体验。
        </p>
        <p>
          您可以在页面底部的提示中选择「仅必要」，我们将不发送非必要统计事件；
          已生成的匿名访客 ID 仅保存在您的浏览器本地，可随时通过清除浏览器存储删除。
        </p>

        <h2 className="text-lg font-bold text-ink">2. 询价与联系信息</h2>
        <p>
          提交询价时，我们会收集您主动填写的联系人、手机号或邮箱、公司、需求描述、期望交期与来源渠道，
          用于销售跟进与报价沟通。询价信息不会用于与本次需求无关的营销，也不会出售给第三方。
        </p>

        <h2 className="text-lg font-bold text-ink">3. AI 助手对话</h2>
        <p>
          助手对话会按合规口径脱敏后留存，用于服务质量与模型效果评估。回答由 AI 生成并显式标识，
          不替代正式报价、合同或商品页面信息；涉及价格、库存与交期时，请以商品详情和书面确认为准。
        </p>

        <h2 className="text-lg font-bold text-ink">4. 留存期限</h2>
        <p>
          匿名统计事件默认保留 180 天，助手会话与消息默认保留 90 天，超期由后台清理脚本删除或匿名化；
          询价线索作为业务跟进依据长期保留，删除请求可按最小化原则处理。
        </p>

        <h2 className="text-lg font-bold text-ink">5. 您的选择</h2>
        <p>
          您可拒绝非必要统计、要求查询或删除已提交的询价信息。如需行使上述权利，请通过询价页面联系我们，
          并注明受理编号或联系方式。
        </p>
      </section>

      <div className="mt-10 flex flex-wrap gap-3">
        <Link href="/quote" className="btn-outline">提交询价</Link>
        <Link href="/" className="btn-outline">返回首页</Link>
      </div>
    </div>
  )
}
