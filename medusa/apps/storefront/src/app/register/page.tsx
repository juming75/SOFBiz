import Link from "next/link"
import { redirect } from "next/navigation"
import { register } from "@/lib/actions/auth"
import { getCustomer } from "@/lib/auth"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "注册",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ error?: string; redirect?: string }>

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { error, redirect: redirectTo } = await searchParams
  const target =
    redirectTo && redirectTo.startsWith("/") ? redirectTo : "/account"

  if (await getCustomer()) {
    redirect(target)
  }

  return (
    <div className="shell py-16">
      <div className="mx-auto max-w-md">
        <p className="eyebrow">账户 / Account</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">创建采购账号</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          注册后即可管理收货地址、查看历史订单，并在结算时自动带入联系方式。
        </p>

        {error ? (
          <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
            {error}
          </p>
        ) : null}

        <form action={register} className="mt-8 space-y-5 border-t border-line pt-8">
          <input type="hidden" name="redirect" value={target} />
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
              className="field"
            />
          </div>
          <div>
            <label className="label" htmlFor="password">密码（至少 6 位）</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              className="field"
            />
          </div>
          <button type="submit" className="btn-primary w-full">
            注册并登录
          </button>
        </form>

        <p className="mt-6 text-sm text-slate">
          已有账号？
          <Link
            href={`/login?redirect=${encodeURIComponent(target)}`}
            className="ml-1 text-ink underline-offset-4 hover:text-accent hover:underline"
          >
            直接登录
          </Link>
        </p>
      </div>
    </div>
  )
}
