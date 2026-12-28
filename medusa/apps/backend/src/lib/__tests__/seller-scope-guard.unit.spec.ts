import {
  evaluateSellerScopeAccess,
  parseScopePartyMap,
} from "../seller/scope-guard"

describe("parseScopePartyMap", () => {
  it("未配置/空白/非法 JSON/非对象均返回 null（单商户模式）", () => {
    expect(parseScopePartyMap(undefined)).toBeNull()
    expect(parseScopePartyMap(null)).toBeNull()
    expect(parseScopePartyMap("   ")).toBeNull()
    expect(parseScopePartyMap("{not-json")).toBeNull()
    expect(parseScopePartyMap("[1,2]")).toBeNull()
    expect(parseScopePartyMap('{"a":1}')).toBeNull()
  })

  it("合法映射去除空白键值并丢弃空值", () => {
    expect(parseScopePartyMap('{" default ": " PartyA ", "empty": "  "}')).toEqual({
      default: "PartyA",
    })
  })
})

describe("evaluateSellerScopeAccess (Task 10 P1-1)", () => {
  const partyMap = { default: "PartyA", "store-9001": "PartyB" }

  it("未配置映射时单商户模式放行（reason=single_tenant_unconfigured）", () => {
    const decision = evaluateSellerScopeAccess({
      roleTypeId: "MERCHANT",
      partyId: "Anyone",
      scopeId: "anything",
      partyMap: null,
    })
    expect(decision.allowed).toBe(true)
    expect(decision.reason).toBe("single_tenant_unconfigured")
  })

  it("FACTORY 平台角色可访问任意已登记 scope", () => {
    const decision = evaluateSellerScopeAccess({
      roleTypeId: "FACTORY",
      partyId: null,
      scopeId: "store-9001",
      partyMap,
    })
    expect(decision.allowed).toBe(true)
    expect(decision.reason).toBe("factory_platform")
  })

  it("MERCHANT party 匹配时放行", () => {
    const decision = evaluateSellerScopeAccess({
      roleTypeId: "MERCHANT",
      partyId: "PartyB",
      scopeId: "store-9001",
      partyMap,
    })
    expect(decision.allowed).toBe(true)
    expect(decision.reason).toBe("party_match")
  })

  it("MERCHANT 访问其他主体 scope 返回 403/40303 cross_scope", () => {
    const decision = evaluateSellerScopeAccess({
      roleTypeId: "MERCHANT",
      partyId: "PartyA",
      scopeId: "store-9001",
      partyMap,
    })
    expect(decision.allowed).toBe(false)
    expect(decision.statusCode).toBe(403)
    expect(decision.code).toBe(40303)
    expect(decision.reason).toBe("cross_scope")
  })

  it("配置映射后未知 scope fail-closed（防止任意 scope_id 探测）", () => {
    const decision = evaluateSellerScopeAccess({
      roleTypeId: "FACTORY",
      partyId: null,
      scopeId: "evil-scope",
      partyMap,
    })
    // FACTORY 在映射检查之前放行，平台角色允许；未知 scope 对商户拒绝
    expect(decision.allowed).toBe(true)
    const merchant = evaluateSellerScopeAccess({
      roleTypeId: "MERCHANT",
      partyId: "PartyA",
      scopeId: "evil-scope",
      partyMap,
    })
    expect(merchant.allowed).toBe(false)
    expect(merchant.reason).toBe("unknown_scope")
  })

  it("MERCHANT 未绑定 party 或角色缺失时 fail-closed", () => {
    const noParty = evaluateSellerScopeAccess({
      roleTypeId: "MERCHANT",
      partyId: null,
      scopeId: "default",
      partyMap,
    })
    expect(noParty.allowed).toBe(false)
    expect(noParty.reason).toBe("missing_party")

    const noRole = evaluateSellerScopeAccess({
      roleTypeId: null,
      partyId: "PartyA",
      scopeId: "default",
      partyMap,
    })
    expect(noRole.allowed).toBe(false)
    expect(noRole.reason).toBe("missing_role")
  })
})
