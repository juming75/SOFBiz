import type { HttpTypes } from "@medusajs/types"

type AddressLike = {
  first_name?: string | null
  last_name?: string | null
  company?: string | null
  phone?: string | null
  address_1?: string | null
  address_2?: string | null
  city?: string | null
  province?: string | null
  postal_code?: string | null
  country_code?: string | null
}

export function AddressFields({
  address,
  countries,
  defaultCountry = "cn",
}: {
  address?: AddressLike | null
  countries: HttpTypes.StoreRegionCountry[]
  defaultCountry?: string
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="label" htmlFor="first_name">收货人 *</label>
        <input
          id="first_name"
          name="first_name"
          required
          defaultValue={address?.first_name ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="last_name">姓氏</label>
        <input
          id="last_name"
          name="last_name"
          defaultValue={address?.last_name ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="company">公司</label>
        <input
          id="company"
          name="company"
          defaultValue={address?.company ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="phone">电话</label>
        <input
          id="phone"
          name="phone"
          defaultValue={address?.phone ?? ""}
          className="field"
        />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="address_1">详细地址 *</label>
        <input
          id="address_1"
          name="address_1"
          required
          defaultValue={address?.address_1 ?? ""}
          className="field"
        />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="address_2">地址补充</label>
        <input
          id="address_2"
          name="address_2"
          defaultValue={address?.address_2 ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="city">城市 *</label>
        <input
          id="city"
          name="city"
          required
          defaultValue={address?.city ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="province">省 / 州</label>
        <input
          id="province"
          name="province"
          defaultValue={address?.province ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="postal_code">邮编 *</label>
        <input
          id="postal_code"
          name="postal_code"
          required
          defaultValue={address?.postal_code ?? ""}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="country">国家 / 地区 *</label>
        <select
          id="country"
          name="country"
          required
          defaultValue={address?.country_code?.toLowerCase() ?? defaultCountry}
          className="field"
        >
          {countries.map((country) => (
            <option key={country.iso_2} value={country.iso_2}>
              {country.display_name ?? country.name ?? country.iso_2}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
