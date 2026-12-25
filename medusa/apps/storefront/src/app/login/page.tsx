import Link from "next/link"
import { redirect } from "next/navigation"
import { PhoneLoginForm } from "@/components/phone-login-form"
import { login } from "@/lib/actions/auth"
import { getCustomer } from "@/lib/auth"
import { listAuthProviders } from "@/lib/data/auth"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "登录",
}

type SearchParams = Promise<{ error?: string; redirect?: string; mode?: string }>

export default async function LoginPage({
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

  const providers = await listAuthProviders()
  const hasPhone = providers.some((provider) => provider.id === "phoneotp")
  const hasWechat = providers.some((provider) => provider.id === "wechat")

  return (
    <div className="shell py-16">
      <div className="mx-auto max-w-md">
        <p className="eyebrow">账户 / Account</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">登录后继续下单</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          正式下单需要登录。登录后购物车会自动迁移到你的账户，地址簿与订单记录同步保留。
        </p>

        {error ? (
          <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
            {error}
          </p>
        ) : null}

        <form action={login} className="mt-8 space-y-5 border-t border-line pt-8">
          <input type="hidden" name="redirect" value={target} />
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
            <label className="label" htmlFor="password">密码</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              className="field"
            />
          </div>
          <button type="submit" className="btn-primary w-full">
            邮箱密码登录
          </button>
        </form>

        {hasPhone ? (
          <section id="phone" className="mt-10 border-t border-line pt-8">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              手机号验证码登录
            </p>
            <div className="mt-4">
              <PhoneLoginForm redirectTo={target} />
            </div>
          </section>
        ) : null}

        {hasWechat ? (
          <section id="wechat" className="mt-10 border-t border-line pt-8">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              微信扫码登录
            </p>
            <Link
              href={`/auth/wechat/start?redirect=${encodeURIComponent(target)}`}
              className="btn-outline mt-4 w-full"
            >
              使用微信扫码登录
            </Link>
            <p className="mt-3 text-xs leading-relaxed text-slate">
              使用微信开放平台网站应用扫码，首次登录需补充邮箱。
            </p>
          </section>
        ) : null}

        <p className="mt-6 text-sm text-slate">
          还没有账号？
          <Link
            href={`/register?redirect=${encodeURIComponent(target)}`}
            className="ml-1 text-ink underline-offset-4 hover:text-accent hover:underline"
          >
            注册新账号
          </Link>
        </p>

        {hasPhone || hasWechat ? null : (
          <div className="mt-10 border border-line bg-mist p-5 text-xs leading-relaxed text-slate">
            手机号与微信登录尚未启用：在后端 .env 配置阿里云短信或微信开放平台凭证后，
            本页会自动出现对应入口。
          </div>
        )}
      </div>
    </div>
  )
}
