import type { MedusaRequest } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { STORE_PROFILE_MODULE } from "../../modules/store-profile"

/** OFBiz provisionRef 中的建议投影载荷（CarpaiMerchantOnboardingServices.storeProfileHint）。 */
type StoreProfileHint = {
  code?: string
  ofbizStoreId?: string
  ofbizPartyId?: string
  name?: string
  currencyCode?: string
  status?: string
}

interface StoreProfileServiceLike {
  listStoreProfiles(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<Array<{ id: string; code: string }>>
  createStoreProfiles(input: Record<string, unknown>): Promise<unknown>
  updateStoreProfiles(input: Record<string, unknown>): Promise<unknown>
}

/**
 * 审核通过/开通重试成功后，把 OFBiz provisionRef 的 storeProfileHint 幂等投影到
 * Medusa store_profile（验收 §11.2）。不新建 Medusa 原生 store。
 * 投影失败只记日志，不回滚 OFBiz 开店结果（OFBiz 为权威，后续 approve/retry 会补齐）。
 */
export async function projectStoreProfile(
  scope: MedusaRequest["scope"],
  provisionRefJson: string | null | undefined
): Promise<void> {
  if (!provisionRefJson) return
  let hint: StoreProfileHint | null = null
  try {
    const refs = JSON.parse(provisionRefJson) as { storeProfileHint?: StoreProfileHint }
    hint = refs.storeProfileHint ?? null
  } catch {
    return
  }
  if (!hint?.code) return

  try {
    const service = scope.resolve(STORE_PROFILE_MODULE) as unknown as StoreProfileServiceLike
    const payload = {
      code: hint.code,
      name: hint.name ?? hint.code,
      ofbiz_store_id: hint.ofbizStoreId ?? null,
      ofbiz_party_id: hint.ofbizPartyId ?? null,
      currency_code: hint.currencyCode ?? "CNY",
      status: hint.status ?? "active",
      metadata: { source: "merchant-onboarding", application_provision: true },
    }
    const [existing] = await service.listStoreProfiles({ code: payload.code }, { take: 1 })
    if (existing) {
      await service.updateStoreProfiles({ id: existing.id, ...payload })
    } else {
      await service.createStoreProfiles(payload)
    }
    scope.resolve(ContainerRegistrationKeys.LOGGER).info(
      `[merchant-onboarding] store_profile ${existing ? "updated" : "created"} code=${payload.code} party=${payload.ofbiz_party_id}`
    )
  } catch (error) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[merchant-onboarding] store_profile 投影失败 code=${hint.code}: ${String(error)}`)
  }
}
