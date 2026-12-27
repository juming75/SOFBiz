import Link from "next/link"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import QRCode from "qrcode"
import { LoginPanel } from "@/components/login-panel"
import { getCustomer } from "@/lib/auth"
import { listAuthProviders } from "@/lib/data/auth"
import { getUnifiedSession } from "@/lib/unified-session"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "登录 · SOFBiz",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ error?: string; redirect?: string; mode?: string }>

function QrPlaceholder() {
  const cells: Array<{ r: number; c: number }> = []
  for (let r = 0; r < 15; r += 1) {
    for (let c = 0; c < 15; c += 1) {
      const finderArea =
        (r < 5 && c < 5) || (r < 5 && c > 9) || (r > 9 && c < 5)
      if (!finderArea && (r * 7 + c * 11 + r * c) % 5 < 2) {
        cells.push({ r, c })
      }
    }
  }

  return (
    <svg
      viewBox="0 0 100 100"
      className="h-24 w-24 text-ink/25"
      aria-hidden="true"
    >
      {cells.map(({ r, c }) => (
        <rect
          key={`${r}-${c}`}
          x={4 + c * 6}
          y={4 + r * 6}
          width="4"
          height="4"
          rx="0.8"
          fill="currentColor"
        />
      ))}
      <rect
        x="4"
        y="4"
        width="26"
        height="26"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
      <rect x="13" y="13" width="8" height="8" rx="1" fill="currentColor" />
      <rect
        x="70"
        y="4"
        width="26"
        height="26"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
      <rect x="79" y="13" width="8" height="8" rx="1" fill="currentColor" />
      <rect
        x="4"
        y="70"
        width="26"
        height="26"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
      <rect x="13" y="79" width="8" height="8" rx="1" fill="currentColor" />
    </svg>
  )
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { error, redirect: redirectTo, mode } = await searchParams
  const target =
    redirectTo && redirectTo.startsWith("/") ? redirectTo : "/account"

  if (await getCustomer()) {
    redirect(target)
  }

  // 商户后台 SSO 转交：已持有统一会话（FACTORY/MERCHANT）时直接放行，避免重复登录
  if (
    redirectTo?.startsWith("/auth/sso/medusa") &&
    !redirectTo.startsWith("//")
  ) {
    const unified = await getUnifiedSession()
    if (unified) {
      redirect(target)
    }
  }

  const providers = await listAuthProviders()
  const hasPhone = providers.some((provider) => provider.id === "phoneotp")
  const hasWechat = providers.some((provider) => provider.id === "wechat")
  const wechatHref = `/auth/wechat/start?redirect=${encodeURIComponent(target)}`

  let qrSvg: string | null = null
  if (hasWechat) {
    const requestHeaders = await headers()
    const host =
      requestHeaders.get("x-forwarded-host") ??
      requestHeaders.get("host") ??
      "localhost:8000"
    const proto =
      requestHeaders.get("x-forwarded-proto") ??
      (host.includes("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https")
    try {
      qrSvg = await QRCode.toString(`${proto}://${host}${wechatHref}`, {
        type: "svg",
        margin: 1,
        width: 188,
        color: { dark: "#0f161e", light: "#ffffff" },
      })
    } catch {
      qrSvg = null
    }
  }
  const hasQr = Boolean(qrSvg)

  return (
    <div className="bg-mist/60 py-10 sm:py-16">
      <div className="shell">
        <div className="mx-auto grid max-w-[880px] overflow-hidden rounded-2xl border border-line/70 bg-white shadow-[0_24px_70px_rgba(15,22,30,0.08)] md:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="relative hidden flex-col items-center justify-center border-r border-line/70 bg-[#fafbfc] px-8 py-10 md:flex">
            <p className="text-base font-bold tracking-wide text-ink">
              微信扫码登录
            </p>
            <div className="mt-6 flex h-[204px] w-[204px] items-center justify-center rounded-xl border border-line bg-white p-2 shadow-sm">
              {hasQr && qrSvg ? (
                <Link
                  href={wechatHref}
                  aria-label="使用微信扫码登录"
                  className="block h-full w-full [&>svg]:h-full [&>svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-lg bg-mist/70 px-4 text-center">
                  <QrPlaceholder />
                  <span className="text-[11px] leading-relaxed text-slate">
                    {hasWechat ? "扫码登录暂不可用" : "微信扫码暂未配置"}
                  </span>
                </div>
              )}
            </div>
            {hasWechat ? (
              <p className="mt-4 text-center text-xs leading-relaxed text-slate">
                打开微信扫一扫
                <br />
                首次扫码需补充邮箱完成建档
              </p>
            ) : (
              <p className="mt-4 text-center text-xs leading-relaxed text-slate">
                配置微信开放平台凭证后自动启用
                <br />
                当前请使用右侧密码或短信登录
              </p>
            )}
            <span className="mt-6 inline-flex items-center gap-1.5 text-[11px] text-slate/80">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              SOFBiz 统一账户入口
            </span>
          </aside>

          <main className="px-6 py-8 sm:px-10 sm:py-10">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate/80">
              SOFBiz Account
            </p>
            <h1 className="mt-2 text-[26px] font-black tracking-tight text-ink">
              登录 SOFBiz
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate">
              登录后继续下单，购物车自动保留，地址簿与订单记录同步。
            </p>

            {error ? (
              <p
                role="alert"
                className="mt-5 rounded-lg border border-accent/25 bg-accent/5 px-4 py-3 text-sm text-accent-dark"
              >
                {error}
              </p>
            ) : null}

            <div className="mt-7">
              <LoginPanel
                redirectTo={target}
                hasPhone={hasPhone}
                initialMode={mode}
              />
            </div>

            {hasWechat ? (
              <div className="mt-5 md:hidden">
                <Link
                  href={wechatHref}
                  className="block h-11 rounded-lg border border-line text-center text-sm font-medium leading-[44px] text-ink hover:border-ink"
                >
                  使用微信扫码登录
                </Link>
              </div>
            ) : null}
          </main>
        </div>

        {hasPhone || hasWechat ? null : (
          <p className="mx-auto mt-5 max-w-[880px] text-center text-xs leading-relaxed text-slate">
            手机号与微信登录尚未启用：在后端 .env 配置阿里云短信或微信开放平台凭证后，本页会自动出现对应入口。
          </p>
        )}
      </div>
    </div>
  )
}
