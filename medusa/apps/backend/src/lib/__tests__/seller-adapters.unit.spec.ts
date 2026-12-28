import {
  AdapterNotConfiguredError,
  ADAPTER_PROVIDERS,
  buildFixtureObservations,
  getTrafficAdapter,
  listTrafficAdapters,
} from "../seller/adapters"

const NOW = new Date("2026-12-27T12:00:00.000Z")

describe("seller traffic adapters: fixture", () => {
  it("generates deterministic fixture observations marked as fixture", () => {
    const first = buildFixtureObservations(3, NOW)
    const second = buildFixtureObservations(3, NOW)
    expect(first).toEqual(second)
    expect(first.length).toBe(12)
    for (const row of first) {
      expect(row.provider).toBe("fixture")
      expect(row.data_origin).toBe("fixture")
      expect(row.dedupe_key.startsWith("fixture:")).toBe(true)
      expect(typeof row.sessions).toBe("number")
    }
    expect(new Set(first.map((row) => row.dedupe_key)).size).toBe(first.length)
    const paid = first.filter((row) => row.channel === "paid_social")
    expect(paid.every((row) => row.spend_amount !== null)).toBe(true)
    expect(paid.every((row) => row.currency_code === "usd")).toBe(true)
    const organic = first.filter((row) => row.channel === "organic_search")
    expect(organic.every((row) => row.spend_amount === null)).toBe(true)
  })

  it("clamps days to 1-90", () => {
    expect(buildFixtureObservations(0, NOW).length).toBe(4)
    expect(buildFixtureObservations(999, NOW).length).toBe(90 * 4)
  })

  it("fixture adapter is configured and returns marked data", async () => {
    const adapter = getTrafficAdapter("fixture")
    expect(adapter).not.toBeNull()
    expect(adapter?.isConfigured()).toBe(true)
    const health = await adapter!.healthCheck(NOW)
    expect(health.status).toBe("ok")
    expect(health.provider).toBe("fixture")
    const pull = await adapter!.pullTraffic({ days: 2, now: NOW })
    expect(pull.data_origin).toBe("fixture")
    expect(pull.observations.length).toBe(8)
    const pushed = await adapter!.pushConversion({
      order_id: "order_123",
      amount: "10.00",
      currency_code: "cny",
    })
    expect(pushed).toEqual({
      provider: "fixture",
      status: "accepted",
      data_origin: "fixture",
      message: expect.stringContaining("order_123"),
    })
  })
})

describe("seller traffic adapters: placeholder providers", () => {
  const envKeys = ["GA4_CREDENTIALS_JSON", "GTM_CONTAINER_ID", "META_CAPI_TOKEN"]
  const original: Record<string, string | undefined> = {}

  beforeAll(() => {
    for (const key of envKeys) {
      original[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterAll(() => {
    for (const key of envKeys) {
      if (original[key] === undefined) delete process.env[key]
      else process.env[key] = original[key]
    }
  })

  it("returns not_configured without credentials and never fakes success", async () => {
    for (const provider of ["ga4", "gtm", "meta"]) {
      const adapter = getTrafficAdapter(provider)
      expect(adapter).not.toBeNull()
      expect(adapter?.isConfigured()).toBe(false)
      const health = await adapter!.healthCheck(NOW)
      expect(health.status).toBe("not_configured")
      await expect(adapter!.pullTraffic({ days: 1, now: NOW })).rejects.toBeInstanceOf(
        AdapterNotConfiguredError
      )
      await expect(adapter!.pullSpend({ days: 1, now: NOW })).rejects.toBeInstanceOf(
        AdapterNotConfiguredError
      )
      try {
        await adapter!.pullTraffic({ days: 1, now: NOW })
      } catch (error) {
        expect((error as AdapterNotConfiguredError).code).toBe(42246)
      }
      const pushed = await adapter!.pushConversion({
        order_id: "order_123",
        amount: "10.00",
        currency_code: "cny",
      })
      expect(pushed.status).toBe("not_configured")
      expect(pushed.data_origin).toBeNull()
    }
  })

  it("lists providers without leaking credential values", () => {
    process.env.META_CAPI_TOKEN = "super-secret-token-value"
    try {
      const list = listTrafficAdapters(NOW)
      expect(list.map((item) => item.provider)).toEqual([...ADAPTER_PROVIDERS])
      const meta = list.find((item) => item.provider === "meta")
      expect(meta?.configured).toBe(true)
      expect(JSON.stringify(list)).not.toContain("super-secret-token-value")
      expect(list.find((item) => item.provider === "ga4")?.configured).toBe(false)
    } finally {
      delete process.env.META_CAPI_TOKEN
    }
  })

  it("returns null for unknown provider", () => {
    expect(getTrafficAdapter("unknown")).toBeNull()
  })
})
