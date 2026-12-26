import { redirect } from "next/navigation"
import { completeProfile } from "@/lib/actions/auth"
import { getPendingToken } from "@/lib/auth"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "完善账号信息",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{
  next?: string
  phone?: string
  wechat?: string
  error?: string
}>

export default async function CompleteProfilePage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const pendingToken = await getPendingToken()
  if (!pendingToken) {
    redirect(
      `/login?error=${encodeURIComponent("登录状态已过期，请重新登录")}`
    )
  }

  const { next, phone, wechat, error } = await searchParams
  const target =
    next && next.startsWith("/") && !next.startsWith("//") ? next : "/account"
  const source = phone ? "手机号" : wechat ? "微信" : "第三方账号"

  return (
    <div className="shell py-16">
      <div className="mx-auto max-w-md">
        <p className="eyebrow">账户 / Complete Profile</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">完善账号信息</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          {source}验证已通过。请补充邮箱与姓名以创建采购账号，用于接收订单与发货通知。
        </p>

        {error ? (
          <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
            {error}
          </p>
        ) : null}

        <form action={completeProfile} className="mt-8 space-y-5 border-t border-line pt-8">
          <input type="hidden" name="next" value={target} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="first_name">名</label>
              <input id="first_name" name="first_name" className="field" />
            </div>
            <div>
              <label className="label" htmlFor="last_name">姓</label>
              <input id="last_name" name="last_name" className="field" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="email">邮箱</label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="用于订单与发货通知"
              className="field"
            />
          </div>
          <button type="submit" className="btn-primary w-full">
            完成并登录
          </button>
        </form>
      </div>
    </div>
  )
}
