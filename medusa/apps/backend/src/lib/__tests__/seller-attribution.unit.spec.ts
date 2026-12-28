import {
  buildLoginIdentityLink,
  buildOrderIdentityLink,
  buildTouchDedupeKey,
  buildTouchFromEvent,
  deriveAttributionSource,
  formatMoneyAmount,
  isValidScopeId,
  isValidVisitorId,
  normalizeReferrerHost,
  parseOrderMetadataAttribution,
  validateClickIds,
  validateConversionInput,
  validateTouchInput,
} from "../growth/attribution"
import type { NormalizedEventInput } from "../growth/validation"

const NOW = new Date("2026-12-27T12:00:00.000Z")
const VISITOR = "visitor12345678"

describe("seller attribution: click ids & source", () => {
  it("accepts whitelisted click ids and picks by priority", () => {
    expect(validateClickIds(undefined)).toEqual({ ok: true, value: null })
    expect(validateClickIds({ fbclid: "fbclid_12345678", gclid: "gclid_12345678" })).toEqual({
      ok: true,
      value: { type: "gclid", value: "gclid_12345678" },
    })
    const unknown = validateClickIds({ foo: "bar", ttclid: "ttclid_12345678" })
    expect(unknown).toEqual({ ok: true, value: { type: "ttclid", value: "ttclid_12345678" } })
  })

  it("rejects malformed click ids and non-object input", () => {
    expect(validateClickIds("gclid").ok).toBe(false)
    expect(validateClickIds({ gclid: "short" }).ok).toBe(false)
    expect(validateClickIds({ gclid: 123456789 }).ok).toBe(false)
    expect(validateClickIds({ fbclid: "bad value with spaces" }).ok).toBe(false)
  })

  it("derives source with priority utm > click > referrer > direct", () => {
    expect(
      deriveAttributionSource({
        utmSource: "newsletter",
        clickIdType: "gclid",
        referrer: "https://www.google.com/search?q=x",
      })
    ).toBe("newsletter")
    expect(
      deriveAttributionSource({
        clickIdType: "fbclid",
        referrer: "https://www.google.com/",
      })
    ).toBe("facebook")
    expect(deriveAttributionSource({ clickIdType: "msclkid" })).toBe("bing")
    expect(deriveAttributionSource({ referrer: "https://Shop.Example.com/a?b=1" })).toBe("shop.example.com")
    expect(deriveAttributionSource({})).toBe("direct")
  })

  it("normalizes referrer host safely", () => {
    expect(normalizeReferrerHost("https://www.google.com/search")).toBe("www.google.com")
    expect(normalizeReferrerHost("example.com")).toBe("example.com")
    expect(normalizeReferrerHost("not a url")).toBeNull()
    expect(normalizeReferrerHost(undefined)).toBeNull()
  })

  it("validates visitor and scope ids", () => {
    expect(isValidVisitorId(VISITOR)).toBe(true)
    expect(isValidVisitorId("short")).toBe(false)
    expect(isValidScopeId("store_01")).toBe(true)
    expect(isValidScopeId("bad scope")).toBe(false)
  })
})

describe("seller attribution: touch dedupe & validation", () => {
  it("builds stable dedupe keys and changes on material change", () => {
    const parts = {
      visitor_id: VISITOR,
      session_id: "session1234",
      landing_path: "/products/a",
      utm_source: "google",
      utm_campaign: "winter",
      click_id_type: "gclid",
      click_id_value: "gclid_12345678",
    }
    const first = buildTouchDedupeKey(parts)
    expect(first).toBe(buildTouchDedupeKey({ ...parts }))
    expect(first.startsWith("gt_")).toBe(true)
    expect(first.length).toBe(35)
    expect(buildTouchDedupeKey({ ...parts, utm_campaign: "spring" })).not.toBe(first)
    expect(buildTouchDedupeKey({ ...parts, landing_path: "/products/b" })).not.toBe(first)
  })

  it("validates touch input and rejects bad fields", () => {
    const ok = validateTouchInput(
      {
        visitor_id: VISITOR,
        session_id: "session1234",
        path: "/products/a?email=a@b.com",
        referrer: "https://www.google.com/search",
        utm: { source: "google", campaign: "winter" },
        click_ids: { gclid: "gclid_12345678" },
        occurred_at: "2026-12-27T11:00:00.000Z",
      },
      NOW
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.utm_source).toBe("google")
      expect(ok.value.click_id_type).toBe("gclid")
      expect(ok.value.referrer).toBe("www.google.com")
      expect(ok.value.consent).toBe(true)
      expect(ok.value.landing_path).not.toContain("a@b.com")
      expect(ok.value.dedupe_key.startsWith("gt_")).toBe(true)
    }
    expect(validateTouchInput({ visitor_id: "bad", path: "/" }, NOW).ok).toBe(false)
    expect(validateTouchInput({ visitor_id: VISITOR, path: "products" }, NOW).ok).toBe(false)
    expect(validateTouchInput({ visitor_id: VISITOR, path: "/" , occurred_at: "2026-12-20T00:00:00.000Z" }, NOW).ok).toBe(false)
    expect(validateTouchInput({ visitor_id: VISITOR, path: "/", click_ids: { gclid: "short" } }, NOW).ok).toBe(false)
    expect(validateTouchInput(null, NOW).ok).toBe(false)
  })

  it("builds touch from event only when attribution signal exists", () => {
    const base: NormalizedEventInput = {
      event_name: "page_view",
      visitor_id: VISITOR,
      session_id: "session1234",
      path: "/products/a",
      referrer: null,
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_term: null,
      utm_content: null,
      object_type: null,
      object_id: null,
      metadata: null,
      occurred_at: new Date("2026-12-27T11:00:00.000Z"),
    }
    expect(buildTouchFromEvent(base, null)).toBeNull()
    const withUtm = buildTouchFromEvent({ ...base, utm_source: "google" }, null)
    expect(withUtm?.utm_source).toBe("google")
    expect(withUtm?.dedupe_key).toBe(
      buildTouchFromEvent({ ...base, utm_source: "google" }, null)?.dedupe_key
    )
    const withClick = buildTouchFromEvent(base, { type: "fbclid", value: "fbclid_12345678" })
    expect(withClick?.click_id_type).toBe("fbclid")
    expect(withClick?.click_id_value).toBe("fbclid_12345678")
  })
})

describe("seller attribution: identity link & conversion", () => {
  it("builds login identity link from server customer id", () => {
    const result = buildLoginIdentityLink(VISITOR, "cus_123", NOW)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.idempotency_key).toBe(`login:${VISITOR}:cus_123`)
      expect(result.value.link_type).toBe("LOGIN")
      expect(result.value.order_id).toBeNull()
      expect(result.value.linked_at).toBe(NOW)
    }
    expect(buildLoginIdentityLink("bad", "cus_123").ok).toBe(false)
    expect(buildLoginIdentityLink(VISITOR, "").ok).toBe(false)
  })

  it("builds order identity link with deterministic key", () => {
    const result = buildOrderIdentityLink({
      orderId: "order_123",
      visitorId: VISITOR,
      customerId: "cus_123",
      channelOrderId: "SDABC123",
      ofbizOrderId: "10001",
      now: NOW,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.idempotency_key).toBe("order:order_123")
      expect(result.value.link_type).toBe("ORDER")
      expect(result.value.channel_order_id).toBe("SDABC123")
      expect(result.value.ofbiz_order_id).toBe("10001")
    }
    const withoutVisitor = buildOrderIdentityLink({ orderId: "order_456", visitorId: "bad" })
    expect(withoutVisitor.ok).toBe(true)
    if (withoutVisitor.ok) expect(withoutVisitor.value.visitor_id).toBeNull()
    expect(buildOrderIdentityLink({ orderId: "" }).ok).toBe(false)
  })

  it("validates conversion input and money formatting", () => {
    expect(formatMoneyAmount(12.345)).toBe("12.35")
    expect(formatMoneyAmount("0")).toBe("0.00")
    expect(formatMoneyAmount(-1)).toBeNull()
    expect(formatMoneyAmount("abc")).toBeNull()

    const ok = validateConversionInput(
      {
        order_id: "order_123",
        visitor_id: VISITOR,
        customer_id: "cus_123",
        channel_order_id: "SDABC123",
        amount: 199.9,
        currency_code: "CNY",
        item_count: 2,
        attribution_source: "google",
        occurred_at: "2026-12-27T11:30:00.000Z",
      },
      NOW
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.amount).toBe("199.90")
      expect(ok.value.currency_code).toBe("cny")
      expect(ok.value.item_count).toBe(2)
      expect(ok.value.status).toBe("PLACED")
      expect(ok.value.visitor_id).toBe(VISITOR)
    }
    expect(validateConversionInput({ order_id: "o1", amount: -5, currency_code: "cny" }, NOW).ok).toBe(false)
    expect(validateConversionInput({ order_id: "o1", amount: 10, currency_code: "RMB1" }, NOW).ok).toBe(false)
    expect(validateConversionInput({ order_id: "o1", amount: 10, currency_code: "cny", item_count: -1 }, NOW).ok).toBe(false)
    expect(validateConversionInput({ order_id: "o1", amount: 10, currency_code: "cny", occurred_at: "bad" }, NOW).ok).toBe(false)
    expect(validateConversionInput(null, NOW).ok).toBe(false)
  })

  it("parses order metadata attribution and ignores invalid values", () => {
    const parsed = parseOrderMetadataAttribution({
      visitor_id: VISITOR,
      growth_utm: { source: "google", campaign: "winter" },
      growth_click_id_type: "gclid",
      growth_click_id_value: "gclid_12345678",
      growth_landing_path: "/products/a",
    })
    expect(parsed).toEqual({
      visitorId: VISITOR,
      utm: { source: "google", campaign: "winter" },
      clickIdType: "gclid",
      clickIdValue: "gclid_12345678",
      landingPath: "/products/a",
    })
    const invalid = parseOrderMetadataAttribution({
      visitor_id: "bad",
      growth_click_id_type: "unknown",
      growth_click_id_value: "gclid_12345678",
      growth_landing_path: "https://evil.example",
    })
    expect(invalid.visitorId).toBeNull()
    expect(invalid.clickIdType).toBeNull()
    expect(invalid.landingPath).toBeNull()
    expect(parseOrderMetadataAttribution(null).visitorId).toBeNull()
  })
})
