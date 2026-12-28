import { resolveLiveEffectiveQuota, validateLiveQuotaRequest } from "../live-atp-quota"

describe("live ATP quota", () => {
  it("keeps independent quota behavior by default", () => {
    const quota = resolveLiveEffectiveQuota({ independentQuota: 12 })
    expect(quota.source).toBe("INDEPENDENT")
    expect(quota.effectiveQuota).toBe(12)
    expect(validateLiveQuotaRequest(quota, 12).ok).toBe(true)
    expect(validateLiveQuotaRequest(quota, 13)).toMatchObject({ ok: false, code: "LIVE_QUOTA_EXCEEDED" })
  })

  it("uses ATP minus safety stock and soft reservations and min with manual quota", () => {
    const quota = resolveLiveEffectiveQuota({
      stockSourceTypeId: "FACILITY_ATP",
      independentQuota: 20,
      atpAvailable: 15,
      safetyStock: 2,
      softReserved: 3,
    })
    expect(quota.effectiveQuota).toBe(10)
    expect(validateLiveQuotaRequest(quota, 10).ok).toBe(true)
    expect(validateLiveQuotaRequest(quota, 11).ok).toBe(false)
  })

  it("does not allow negative ATP-derived quota", () => {
    const quota = resolveLiveEffectiveQuota({
      stockSourceTypeId: "FACILITY_ATP",
      atpAvailable: 1,
      safetyStock: 5,
    })
    expect(quota.effectiveQuota).toBe(0)
  })

  it("degrades to manual quota when ATP is unavailable and marks degraded", () => {
    const quota = resolveLiveEffectiveQuota({
      stockSourceTypeId: "FACILITY_ATP",
      independentQuota: 8,
      atpAvailable: null,
    })
    expect(quota).toMatchObject({
      source: "FACILITY_ATP",
      effectiveQuota: 8,
      degraded: true,
      reason: "OFBIZ_ATP_UNAVAILABLE_FALLBACK_INDEPENDENT",
    })
  })

  it("reports not configured when no effective quota exists", () => {
    const quota = resolveLiveEffectiveQuota({ stockSourceTypeId: "FACILITY_ATP", atpAvailable: null })
    expect(validateLiveQuotaRequest(quota, 1)).toMatchObject({ ok: false, code: "LIVE_QUOTA_NOT_CONFIGURED" })
  })
})
