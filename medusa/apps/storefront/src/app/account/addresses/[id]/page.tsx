import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { AddressFields } from "@/components/address-fields"
import { updateAddress } from "@/lib/actions/auth"
import { getCustomer, getCustomerAddresses } from "@/lib/auth"
import { listCountries } from "@/lib/data/regions"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "编辑地址",
  robots: { index: false, follow: false },
}

type Params = Promise<{ id: string }>
type SearchParams = Promise<{ error?: string }>

export default async function EditAddressPage({
  params,
  searchParams,
}: {
  params: Params
  searchParams: SearchParams
}) {
  const customer = await getCustomer()
  if (!customer) {
    redirect("/login?redirect=/account/addresses")
  }

  const { id } = await params
  const { error } = await searchParams
  const [addresses, countries] = await Promise.all([
    getCustomerAddresses(),
    listCountries(),
  ])
  const address = addresses.find((item) => item.id === id)
  if (!address) {
    notFound()
  }

  return (
    <div className="shell py-14">
      <div className="border-b border-line pb-6">
        <p className="eyebrow">账户 / Addresses</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">编辑收货地址</h1>
      </div>

      {error ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {error}
        </p>
      ) : null}

      <form action={updateAddress} className="mt-8 max-w-2xl">
        <input type="hidden" name="address_id" value={address.id} />
        <AddressFields address={address} countries={countries} />
        <div className="mt-6 flex items-center gap-6">
          <button type="submit" className="btn-primary">
            保存修改
          </button>
          <Link
            href="/account/addresses"
            className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
          >
            取消
          </Link>
        </div>
      </form>
    </div>
  )
}
