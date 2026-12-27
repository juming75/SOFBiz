import {
  computeUnifiedMigrationPlan,
  type MigrationPlanInput,
} from "../unified-auth-migration"

function baseInput(): MigrationPlanInput {
  return {
    accounts: [],
    users: [],
    authIdentities: [],
    providerIdentities: [],
  }
}

describe("unified auth phase 3 account migration planner", () => {
  it("plans email-hash matches, skips BUYER/disabled/unmatched and is deterministic", () => {
    const input: MigrationPlanInput = {
      ...baseInput(),
      accounts: [
        {
          userLoginId: "merchant_b",
          roleTypeId: "MERCHANT",
          partyId: "PartyM",
          enabled: true,
          emailMasked: "b***@shop.local",
          emailHash: "hash-merchant",
        },
        {
          userLoginId: "factory_a",
          roleTypeId: "FACTORY",
          partyId: "PartyF",
          enabled: true,
          emailMasked: "a***@factory.local",
          emailHash: "hash-factory",
        },
        { userLoginId: "buyer_a", roleTypeId: "BUYER", enabled: true },
        {
          userLoginId: "disabled_a",
          roleTypeId: "MERCHANT",
          enabled: false,
          emailHash: "hash-disabled",
        },
        {
          userLoginId: "unmatched_a",
          roleTypeId: "FACTORY",
          enabled: true,
          emailHash: "hash-unmatched",
        },
        {
          userLoginId: "noemail_a",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailMasked: null,
          emailHash: null,
        },
      ],
      users: [
        { id: "user_m", emailMasked: "b***@shop.local", emailHash: "hash-merchant" },
        { id: "user_f", emailMasked: "a***@factory.local", emailHash: "hash-factory" },
      ],
      authIdentities: [
        { id: "auth_m", userId: "user_m" },
        { id: "auth_f", userId: "user_f" },
      ],
      providerIdentities: [],
    }

    const plan = computeUnifiedMigrationPlan(input)
    expect(plan.items.map((item) => item.userLoginId)).toEqual([
      "buyer_a",
      "disabled_a",
      "factory_a",
      "merchant_b",
      "noemail_a",
      "unmatched_a",
    ])
    const byId = new Map(plan.items.map((item) => [item.userLoginId, item]))
    expect(byId.get("merchant_b")).toMatchObject({
      action: "MIGRATE",
      medusaUserId: "user_m",
      authIdentityId: "auth_m",
      medusaEmailMasked: "b***@shop.local",
      reason: "email_hash_matched",
    })
    expect(byId.get("factory_a")).toMatchObject({
      action: "MIGRATE",
      medusaUserId: "user_f",
      authIdentityId: "auth_f",
    })
    expect(byId.get("buyer_a")?.action).toBe("EXCLUDED_BUYER")
    expect(byId.get("disabled_a")?.action).toBe("SKIP_DISABLED")
    expect(byId.get("unmatched_a")).toMatchObject({ action: "SKIP_NO_MATCH", reason: "no_medusa_user" })
    expect(byId.get("noemail_a")).toMatchObject({ action: "SKIP_NO_MATCH", reason: "missing_email" })
    expect(plan.summary).toEqual({
      totalAccounts: 6,
      migrate: 2,
      alreadyBound: 0,
      excludedBuyer: 1,
      skippedDisabled: 1,
      skippedNoMatch: 2,
      conflicts: 0,
    })
  })

  it("reports already-bound accounts as idempotent skip", () => {
    const plan = computeUnifiedMigrationPlan({
      ...baseInput(),
      accounts: [
        {
          userLoginId: "admin",
          roleTypeId: "FACTORY",
          enabled: true,
          emailHash: "hash-admin",
        },
      ],
      users: [{ id: "user_admin", emailHash: "hash-admin" }],
      authIdentities: [{ id: "auth_admin", userId: "user_admin" }],
      providerIdentities: [
        { id: "p1", provider: "sofbiz", entityId: "admin", authIdentityId: "auth_admin" },
      ],
    })
    expect(plan.items[0]).toMatchObject({
      userLoginId: "admin",
      action: "ALREADY_BOUND",
      medusaUserId: "user_admin",
      reason: "provider_identity_exists",
    })
    expect(plan.summary.alreadyBound).toBe(1)
  })

  it("reports conflicts without overwriting", () => {
    const plan = computeUnifiedMigrationPlan({
      ...baseInput(),
      accounts: [
        {
          userLoginId: "dup_a1",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailHash: "hash-dup",
        },
        {
          userLoginId: "dup_a2",
          roleTypeId: "FACTORY",
          enabled: true,
          emailHash: "hash-dup",
        },
        {
          userLoginId: "no_identity",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailHash: "hash-no-identity",
        },
        {
          userLoginId: "user_already_bound",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailHash: "hash-bound-user",
        },
        {
          userLoginId: "orphan_provider",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailHash: "hash-orphan",
        },
        {
          userLoginId: "map_without_provider",
          roleTypeId: "MERCHANT",
          enabled: true,
          emailHash: "hash-map-only",
          medusaUserId: "user_map_only",
        },
      ],
      users: [
        { id: "user_no_identity", emailHash: "hash-no-identity" },
        { id: "user_bound", emailHash: "hash-bound-user" },
        { id: "user_other", emailHash: "hash-other" },
      ],
      authIdentities: [
        { id: "auth_bound", userId: "user_bound" },
        { id: "auth_other", userId: "user_other" },
      ],
      providerIdentities: [
        { id: "p_other", provider: "sofbiz", entityId: "existing_owner", authIdentityId: "auth_other" },
        { id: "p_bound_user", provider: "sofbiz", entityId: "other_login_user", authIdentityId: "auth_bound" },
        { id: "p_orphan", provider: "sofbiz", entityId: "orphan_provider", authIdentityId: "auth_missing" },
      ],
    })

    const byId = new Map(plan.items.map((item) => [item.userLoginId, item]))
    expect(byId.get("dup_a1")).toMatchObject({
      action: "CONFLICT",
      conflictType: "duplicate_ofbiz_email",
    })
    expect(byId.get("dup_a2")).toMatchObject({
      action: "CONFLICT",
      conflictType: "duplicate_ofbiz_email",
    })
    expect(byId.get("no_identity")).toMatchObject({
      action: "CONFLICT",
      conflictType: "missing_auth_identity",
    })
    expect(byId.get("user_already_bound")).toMatchObject({
      action: "CONFLICT",
      conflictType: "user_already_bound",
    })
    expect(byId.get("orphan_provider")).toMatchObject({
      action: "CONFLICT",
      conflictType: "orphan_provider_identity",
    })
    expect(byId.get("map_without_provider")).toMatchObject({
      action: "CONFLICT",
      conflictType: "identity_map_bound_without_provider",
    })
    expect(plan.summary.conflicts).toBe(6)
  })

  it("reports duplicate Medusa emails as conflicts", () => {
    const plan = computeUnifiedMigrationPlan({
      ...baseInput(),
      accounts: [{ userLoginId: "m1", roleTypeId: "MERCHANT", enabled: true, emailHash: "h1" }],
      users: [
        { id: "u1", emailHash: "h1" },
        { id: "u2", emailHash: "h1" },
      ],
      authIdentities: [
        { id: "a1", userId: "u1" },
        { id: "a2", userId: "u2" },
      ],
      providerIdentities: [],
    })
    expect(plan.items[0]).toMatchObject({
      action: "CONFLICT",
      conflictType: "duplicate_medusa_email",
    })
  })
})
