import Link from "next/link"
import { redirect } from "next/navigation"
import type { HttpTypes } from "@medusajs/types"
import { placeOrder } from "@/lib/actions"
import { getCustomer, getCustomerAddresses } from "@/lib/auth"
import { DEFAULT_COUNTRY_CODE } from "@/lib/config"
import { getCart } from "@/lib/data/cart"
import { listPaymentProviders, listShippingOptions } from "@/lib/data/checkout"
import { getDefaultRegion } from "@/lib/data/regions"
import { formatPrice } from "@/lib/format"
import { getShippingAmount } from "@/lib/pricing"
import { groupLineItemsByStore } from "@/lib/store-groups"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "结算",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ error?: string; address?: string; lines?: string }>

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { error, address: addressParam, lines: linesParam } = await searchParams
  // 淘宝风勾选结算：/cart 通过 ?lines=id1,id2 带入本次结算的勾选行
  const selectedLineIds = (linesParam ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
  const selectedMode = selectedLineIds.length > 0
  // 仅用于登录回跳；整体在 redirect() 处统一 encodeURIComponent，避免逗号被双重编码
  const checkoutPath = selectedMode
    ? `/checkout?lines=${selectedLineIds.join(",")}`
    : "/checkout"

  const customer = await getCustomer()
  if (!customer) {
    redirect(`/login?redirect=${encodeURIComponent(checkoutPath)}`)
  }

  const cart = await getCart()
  if (!cart || !cart.items?.length) {
    redirect("/cart")
  }

  const selectedIdSet = selectedMode ? new Set(selectedLineIds) : null
  const selectedItems = selectedIdSet
    ? cart.items.filter((item) => selectedIdSet.has(item.id))
    : cart.items
  if (selectedIdSet && selectedItems.length !== selectedIdSet.size) {
    redirect("/cart?error=" + encodeURIComponent("勾选的商品已变化，请重新选择结算商品"))
  }

  const savedAddresses = await getCustomerAddresses()
  const defaultAddressId =
    (customer.metadata?.default_address_id as string | undefined) ?? null
  const selectedSavedAddress =
    savedAddresses.find((item) => item.id === addressParam) ??
    savedAddresses.find((item) => item.id === defaultAddressId) ??
    null

  let shippingOptions: Awaited<ReturnType<typeof listShippingOptions>> = []
  try {
    shippingOptions = await listShippingOptions(cart.id)
  } catch {
    shippingOptions = []
  }

  let providers: HttpTypes.StorePaymentProvider[] = []
  try {
    providers = await listPaymentProviders(cart.region_id ?? "")
  } catch {
    providers = []
  }

  const countries =
    cart.region?.countries ?? (await getDefaultRegion()).countries ?? []
  const currencyCode = cart.currency_code ?? ""
  const storeGroups = groupLineItemsByStore(selectedItems)
  const selectedQuantity = selectedItems.reduce((sum, item) => sum + (item.quantity ?? 0), 0)
  const selectedGoodsTotal = selectedItems.reduce((sum, item) => sum + (item.total ?? 0), 0)
  const address = selectedSavedAddress ?? cart.shipping_address
  const addressHref = (id: string) =>
    selectedMode ? `/checkout?address=${id}&lines=${encodeURIComponent(selectedLineIds.join(","))}` : `/checkout?address=${id}`
  const defaultCountry = (
    address?.country_code ??
    DEFAULT_COUNTRY_CODE
  ).toLowerCase()

  return (
    <div className="shell py-14">
      <div className="border-b border-line pb-6">
        <p className="eyebrow">结算 / Checkout</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">确认收货与支付</h1>
      </div>

      {error ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {error}
        </p>
      ) : null}

      <form action={placeOrder} className="mt-8 grid gap-12 lg:grid-cols-[1.4fr_0.6fr]">
        {selectedMode ? (
          <input type="hidden" name="selected_line_ids" value={selectedLineIds.join(",")} />
        ) : null}
        <div className="space-y-10">
          <section>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
              01 · 联系方式
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="email">邮箱</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  defaultValue={cart.email ?? customer.email ?? ""}
                  placeholder="用于接收订单与发货通知"
                  className="field"
                />
              </div>
            </div>
          </section>

          {savedAddresses.length ? (
            <section>
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
                  02 · 已保存地址
                </h2>
                <Link
                  href="/account/addresses"
                  className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate hover:text-accent"
                >
                  管理地址簿
                </Link>
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {savedAddresses.map((saved) => {
                  const active = saved.id === selectedSavedAddress?.id
                  return (
                    <Link
                      key={saved.id}
                      href={addressHref(saved.id)}
                      className={`border px-4 py-3 text-sm transition-colors ${
                        active
                          ? "border-ink bg-mist"
                          : "border-line hover:border-ink"
                      }`}
                    >
                      <span className="font-semibold">
                        {[saved.first_name, saved.last_name]
                          .filter(Boolean)
                          .join(" ")}
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate">
                        {[saved.city, saved.province, saved.address_1]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </Link>
                  )
                })}
              </div>
            </section>
          ) : null}

          <section>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
              03 · 收货信息
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="first_name">收货人 *</label>
                <input id="first_name" name="first_name" required defaultValue={address?.first_name ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="last_name">姓氏</label>
                <input id="last_name" name="last_name" defaultValue={address?.last_name ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="company">公司</label>
                <input id="company" name="company" defaultValue={address?.company ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="phone">电话</label>
                <input id="phone" name="phone" defaultValue={address?.phone ?? ""} className="field" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="address_1">详细地址 *</label>
                <input id="address_1" name="address_1" required defaultValue={address?.address_1 ?? ""} className="field" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="address_2">地址补充</label>
                <input id="address_2" name="address_2" defaultValue={address?.address_2 ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="city">城市 *</label>
                <input id="city" name="city" required defaultValue={address?.city ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="province">省 / 州</label>
                <input id="province" name="province" defaultValue={address?.province ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="postal_code">邮编 *</label>
                <input id="postal_code" name="postal_code" required defaultValue={address?.postal_code ?? ""} className="field" />
              </div>
              <div>
                <label className="label" htmlFor="country">国家 / 地区 *</label>
                <select id="country" name="country" required defaultValue={defaultCountry} className="field">
                  {countries.map((country) => (
                    <option key={country.iso_2} value={country.iso_2}>
                      {country.display_name ?? country.name ?? country.iso_2}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
              04 · 配送方式
            </h2>
            {shippingOptions.length ? (
              <div className="mt-4 divide-y divide-line border border-line">
                {shippingOptions.map((option, index) => (
                  <label
                    key={option.id}
                    className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 text-sm hover:bg-mist"
                  >
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="shipping_option_id"
                        value={option.id}
                        defaultChecked={index === 0}
                        required
                        className="accent-accent"
                      />
                      {option.name}
                    </span>
                    <span className="font-medium">
                      {formatPrice(getShippingAmount(option), currencyCode)}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="mt-4 border border-line bg-mist px-4 py-3 text-sm text-slate">
                当前购物车没有可用配送方式，请检查区域与配送选项配置。
              </p>
            )}
          </section>

          <section>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
              05 · 支付方式
            </h2>
            {providers.length ? (
              <div className="mt-4 divide-y divide-line border border-line">
                {providers.map((provider, index) => (
                  <label
                    key={provider.id}
                    className="flex cursor-pointer items-center gap-3 px-4 py-3.5 text-sm hover:bg-mist"
                  >
                    <input
                      type="radio"
                      name="provider_id"
                      value={provider.id}
                      defaultChecked={index === 0}
                      required
                      className="accent-accent"
                    />
                    {provider.id.includes("system")
                      ? "系统支付（线下结算）"
                      : provider.id}
                  </label>
                ))}
              </div>
            ) : (
              <p className="mt-4 border border-line bg-mist px-4 py-3 text-sm text-slate">
                当前区域没有可用支付方式。
              </p>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="border border-line p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              {selectedMode ? "勾选结算 / Selected" : "订单汇总 / Summary"}
            </p>
            {selectedMode ? (
              <p className="mt-3 border border-accent/30 bg-accent/5 px-3 py-2 text-xs leading-relaxed text-accent-dark">
                本次仅结算勾选的 {selectedQuantity} 件商品（{storeGroups.length} 个店铺分组），
                未勾选商品会保留在购物车中；运费与税费按勾选商品在提交时计算。
              </p>
            ) : null}
            <div className="mt-5 space-y-4 border-b border-line pb-5 text-sm">
              <p className="bg-mist px-3 py-2 text-xs text-slate">
                一次支付，{storeGroups.length} 个店铺分组将在下单后按店拆单履约。
              </p>
              {storeGroups.map((group) => (
                <section key={group.code}>
                  <h3 className="mb-2 flex items-center justify-between text-xs font-bold">
                    <span>{group.name}</span>
                    <span className="font-mono text-slate">{group.items.length} 行</span>
                  </h3>
                  <ul className="space-y-2">
                    {group.items.map((item) => (
                      <li key={item.id} className="flex justify-between gap-4">
                        <span className="min-w-0 truncate text-slate">
                          {item.product_title ?? item.title}
                          <span className="font-mono text-[10px]"> × {item.quantity}</span>
                        </span>
                        <span className="shrink-0">{formatPrice(item.total, currencyCode)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            {selectedMode ? (
              <dl className="mt-5 space-y-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate">勾选商品金额</dt>
                  <dd>{formatPrice(selectedGoodsTotal, currencyCode)}</dd>
                </div>
                <p className="text-xs leading-relaxed text-slate">
                  运费、税费与应付总额在订单提交时按勾选商品由 Medusa 实时计算；未勾选商品不会进入本订单。
                </p>
              </dl>
            ) : (
              <dl className="mt-5 space-y-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate">商品小计</dt>
                  <dd>{formatPrice(cart.item_subtotal, currencyCode)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate">运费</dt>
                  <dd>{formatPrice(cart.shipping_total, currencyCode)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate">税费</dt>
                  <dd>{formatPrice(cart.tax_total, currencyCode)}</dd>
                </div>
                <div className="flex justify-between border-t border-line pt-3 text-base font-semibold">
                  <dt>应付</dt>
                  <dd>{formatPrice(cart.total, currencyCode)}</dd>
                </div>
              </dl>
            )}

            <button
              type="submit"
              className="btn-primary mt-6 w-full"
              disabled={!shippingOptions.length || !providers.length}
            >
              {selectedMode ? `提交勾选订单（${selectedQuantity} 件）` : "提交订单"}
            </button>
            <p className="mt-4 text-xs leading-relaxed text-slate">
              提交后将生成 Medusa 订单，并同步为 OFBiz 销售订单。
            </p>
            <Link
              href="/cart"
              className="mt-4 inline-block text-xs text-slate underline-offset-4 hover:text-ink hover:underline"
            >
              返回购物车
            </Link>
          </div>
        </aside>
      </form>
    </div>
  )
}
