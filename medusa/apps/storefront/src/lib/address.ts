import type { HttpTypes } from "@medusajs/types"

export type AddressInput = {
  first_name: string
  last_name?: string
  company?: string
  phone?: string
  address_1: string
  address_2?: string
  city: string
  province?: string
  postal_code: string
  country_code: string
}

export function readAddressBody(formData: FormData): AddressInput {
  return {
    first_name: String(formData.get("first_name") ?? "").trim(),
    last_name: String(formData.get("last_name") ?? "").trim() || undefined,
    company: String(formData.get("company") ?? "").trim() || undefined,
    phone: String(formData.get("phone") ?? "").trim() || undefined,
    address_1: String(formData.get("address_1") ?? "").trim(),
    address_2: String(formData.get("address_2") ?? "").trim() || undefined,
    city: String(formData.get("city") ?? "").trim(),
    province: String(formData.get("province") ?? "").trim() || undefined,
    postal_code: String(formData.get("postal_code") ?? "").trim(),
    country_code: String(formData.get("country") ?? "cn").trim().toLowerCase(),
  }
}

export function validateAddress(body: AddressInput) {
  return Boolean(body.first_name && body.address_1 && body.city && body.postal_code)
}

export function toCustomerAddress(
  body: AddressInput
): HttpTypes.StoreCreateCustomerAddress {
  return body as HttpTypes.StoreCreateCustomerAddress
}
