import {
  evaluateModuleAccess,
  evaluateStoreScope,
  getCapabilityLevel,
  hasCapability,
  pickPrimaryRole,
  resolveAdminModuleRule,
  ROLE_PERMISSION_MATRIX,
} from "../authz"

describe("unified auth phase 3 role guard rules", () => {
  it("mirrors the storefront capability matrix", () => {
    expect(ROLE_PERMISSION_MATRIX.FACTORY["erp.access"]).toBe("conditional")
    expect(ROLE_PERMISSION_MATRIX.MERCHANT["merchant.admin"]).toBe("allow")
    expect(ROLE_PERMISSION_MATRIX.BUYER["merchant.admin"]).toBe("deny")
    expect(getCapabilityLevel("BUYER", "merchant.admin")).toBe("deny")
    expect(hasCapability("BUYER", "merchant.admin")).toBe(false)
    expect(hasCapability("FACTORY", "erp.access")).toBe(true)
    expect(hasCapability("MERCHANT", "erp.access")).toBe(true)
    expect(getCapabilityLevel("MERCHANT", "unknown.capability" as never)).toBe("deny")
  })

  it("resolves admin route modules and keeps bootstrap bind unguarded", () => {
    expect(resolveAdminModuleRule("/admin/erp/sso/bind")).toBeNull()
    expect(resolveAdminModuleRule("/admin/erp/sso/bind/")).toBeNull()
    expect(resolveAdminModuleRule("/admin/erp/orders?limit=1")).toEqual({
      module: "erp",
      capability: "erp.access",
    })
    expect(resolveAdminModuleRule("/admin/erp/authz/me")).toEqual({
      module: "erp",
      capability: "erp.access",
    })
    expect(resolveAdminModuleRule("/admin/channels/abc")).toEqual({
      module: "merchant-admin",
      capability: "merchant.admin",
    })
    expect(resolveAdminModuleRule("/admin/live/rooms/1")).toEqual({
      module: "merchant-admin",
      capability: "merchant.admin",
    })
    expect(resolveAdminModuleRule("/admin/growth/rfq")).toEqual({
      module: "merchant-admin",
      capability: "merchant.admin",
    })
    expect(resolveAdminModuleRule("/store/products")).toBeNull()
  })

  it("evaluates module access with fail-closed default", () => {
    const factoryErp = evaluateModuleAccess("FACTORY", "erp.access")
    expect(factoryErp.allowed).toBe(true)
    expect(factoryErp.level).toBe("conditional")

    const merchantAdmin = evaluateModuleAccess("MERCHANT", "merchant.admin")
    expect(merchantAdmin.allowed).toBe(true)
    expect(merchantAdmin.level).toBe("allow")

    const buyerErp = evaluateModuleAccess("BUYER", "erp.access")
    expect(buyerErp.allowed).toBe(false)
    expect(buyerErp.statusCode).toBe(403)
    expect(buyerErp.code).toBe(40303)

    const buyerAdmin = evaluateModuleAccess("BUYER", "merchant.admin")
    expect(buyerAdmin.allowed).toBe(false)
    expect(buyerAdmin.reason).toBe("role_capability_denied")

    const missing = evaluateModuleAccess(null, "erp.access")
    expect(missing.allowed).toBe(false)
    expect(missing.reason).toBe("missing_or_invalid_role")

    const invalid = evaluateModuleAccess("SUPER", "erp.access")
    expect(invalid.allowed).toBe(false)
    expect(invalid.reason).toBe("missing_or_invalid_role")

    const unknownCap = evaluateModuleAccess("MERCHANT", "unknown.capability" as never)
    expect(unknownCap.allowed).toBe(false)
  })

  it("evaluates store scope with cross-tenant denial", () => {
    expect(evaluateStoreScope("MERCHANT", "StoreA", null).allowed).toBe(true)
    expect(evaluateStoreScope("MERCHANT", "StoreA", "StoreA").allowed).toBe(true)
    const cross = evaluateStoreScope("MERCHANT", "StoreB", "StoreA")
    expect(cross.allowed).toBe(false)
    expect(cross.statusCode).toBe(403)
    expect(cross.code).toBe(40303)
    // FACTORY with no party acts as platform-level operator for seeded global resources
    expect(evaluateStoreScope("FACTORY", null, "StoreA").allowed).toBe(true)
    // MERCHANT with no party is denied for tenant-owned resources
    expect(evaluateStoreScope("MERCHANT", null, "StoreA").allowed).toBe(false)
    expect(evaluateStoreScope(null, "StoreA", "StoreA").allowed).toBe(false)
  })

  it("picks primary business role by MERCHANT > FACTORY > BUYER", () => {
    expect(pickPrimaryRole(["BUYER", "FACTORY", "MERCHANT"])).toBe("MERCHANT")
    expect(pickPrimaryRole(["BUYER", "FACTORY"])).toBe("FACTORY")
    expect(pickPrimaryRole(["BUYER"])).toBe("BUYER")
    expect(pickPrimaryRole([])).toBeNull()
    expect(pickPrimaryRole(["SUPER"])).toBeNull()
  })
})
