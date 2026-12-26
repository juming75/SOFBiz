import Link from "next/link"
import { redirect } from "next/navigation"
import { AddressFields } from "@/components/address-fields"
import {
  createAddress,
  deleteAddress,
  setDefaultAddress,
} from "@/lib/actions/auth"
import { getCustomer, getCustomerAddresses } from "@/lib/auth"
import { listCountries } from "@/lib/data/regions"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "地址簿",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ error?: string }>

export default async function AddressesPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const customer = await getCustomer()
  if (!customer) {
    redirect("/login?redirect=/account/addresses")
  }

  const { error } = await searchParams
  const [addresses, countries] = await Promise.all([
    getCustomerAddresses(),
    listCountries(),
  ])
  const countryNames = new Map(
    countries.map((country) => [
      country.iso_2,
      country.display_name ?? country.name ?? country.iso_2,
    ])
  )
  const defaultAddressId =
    (customer.metadata?.default_address_id as string | undefined) ?? null

  return (
    <div className="shell py-14">
      <div className="border-b border-line pb-6">
        <p className="eyebrow">账户 / Addresses</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">地址簿</h1>
        <p className="mt-2 text-sm text-slate">
          最多保存 50 个收货地址，结算页可一键选用默认地址。
        </p>
      </div>

      {error ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {error}
        </p>
      ) : null}

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {addresses.map((address) => {
          const isDefault = address.id === defaultAddressId
          return (
            <div key={address.id} className="border border-line p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="text-[15px] font-semibold">
                  {[address.first_name, address.last_name]
                    .filter(Boolean)
                    .join(" ") || "未命名"}
                </p>
                {isDefault ? (
                  <span className="border border-accent/30 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-accent-dark">
                    默认
                  </span>
                ) : null}
              </div>
              <div className="mt-2 space-y-0.5 text-sm leading-relaxed text-slate">
                {address.company ? <p>{address.company}</p> : null}
                <p>{[address.address_1, address.address_2].filter(Boolean).join(" ")}</p>
                <p>
                  {[address.city, address.province, address.postal_code]
                    .filter(Boolean)
                    .join(" ")}
                </p>
                <p className="font-mono text-xs uppercase">
                  {countryNames.get(address.country_code ?? "") ??
                    address.country_code}
                </p>
                {address.phone ? <p>{address.phone}</p> : null}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-line pt-3 font-mono text-[10px] uppercase tracking-[0.14em] text-slate">
                <Link
                  href={`/account/addresses/${address.id}`}
                  className="hover:text-accent"
                >
                  编辑
                </Link>
                {isDefault ? null : (
                  <form action={setDefaultAddress}>
                    <input type="hidden" name="address_id" value={address.id} />
                    <button type="submit" className="hover:text-accent">
                      设为默认
                    </button>
                  </form>
                )}
                <form action={deleteAddress}>
                  <input type="hidden" name="address_id" value={address.id} />
                  <button type="submit" className="hover:text-accent">
                    删除
                  </button>
                </form>
              </div>
            </div>
          )
        })}
      </div>

      {addresses.length ? null : (
        <div className="mt-8 border border-line bg-mist p-6 text-sm text-slate">
          还没有收货地址，先在下方添加一个。
        </div>
      )}

      <section className="mt-12 border-t border-line pt-8">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate">
          新增地址
        </h2>
        <form action={createAddress} className="mt-5 max-w-2xl">
          <AddressFields
            countries={countries}
            defaultCountry={
              countries.some((country) => country.iso_2 === "cn")
                ? "cn"
                : countries[0]?.iso_2 ?? "cn"
            }
          />
          <button type="submit" className="btn-primary mt-6">
            保存地址
          </button>
        </form>
      </section>

      <Link
        href="/account"
        className="mt-10 inline-block font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
      >
        ← 返回账户
      </Link>
    </div>
  )
}
