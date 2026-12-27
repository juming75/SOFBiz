import {
  ChannelHubRuleError,
  deriveConsumeKey,
  deriveReleaseKey,
  deriveTaskIdempotencyKey,
  isAllowedUrl,
  planPublishTasks,
  resolveSellableQty,
} from "../channel-hub/rules"
import {
  validateAttributeOverrides,
  validateChannelAccountCreate,
  validateChannelAccountUpdate,
  validateListingCreateInput,
  validateListingSnapshot,
  validateListingUpdateInput,
  validateMediaOverride,
  validatePriceOverride,
} from "../channel-hub/validation"
import {
  UnknownAdapterError,
  createParkAdapter,
  createSelfSiteAdapter,
  resolveAdapter,
  type QueryGraphFn,
} from "../channel-hub/adapters"
import {
  ADAPTER_KEYS,
  type ChannelAccountRecord,
  type ChannelListingRecord,
  type ChannelListingSnapshot,
} from "../channel-hub/types"
import { CHANNEL_ACCOUNT_SEEDS } from "../channel-hub/seed-accounts"

function baseAccount(overrides: Partial<ChannelAccountRecord> = {}): ChannelAccountRecord {
  return {
    id: "chacc_storefront",
    code: "STOREFRONT",
    name: "自营站",
    platform_type: "SELF_SITE",
    adapter_key: "self-site",
    status: "ACTIVE",
    sales_channel_id: "sc_1",
    store_profile_id: null,
    ofbiz_store_id: null,
    ofbiz_channel_code: "STOREFRONT",
    inventory_mode: "SHARED",
    config: null,
    credentials_ref: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  }
}

function baseListing(overrides: Partial<ChannelListingRecord> = {}): ChannelListingRecord {
  return {
    id: "chlist_1",
    channel_account_id: "chacc_storefront",
    product_id: "prod_1",
    variant_id: "variant_1",
    ofbiz_product_id: "OFB-P1",
    external_product_id: null,
    external_sku: "SKU-001",
    category_path: null,
    title_override: null,
    description_override: null,
    media_override: null,
    attribute_overrides: null,
    price_override: null,
    status: "DRAFT",
    listing_version: 1,
    last_published_version: null,
    last_error: null,
    external_status: null,
    published_at: null,
    last_synced_at: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  }
}

function baseSnapshot(overrides: Partial<ChannelListingSnapshot> = {}): ChannelListingSnapshot {
  return {
    id: "chlist_1",
    channelAccountId: "chacc_storefront",
    channelCode: "STOREFRONT",
    platformType: "SELF_SITE",
    adapterKey: "self-site",
    productId: "prod_1",
    variantId: "variant_1",
    ofbizProductId: "OFB-P1",
    externalSku: "SKU-001",
    externalProductId: null,
    categoryPath: null,
    titleOverride: null,
    descriptionOverride: null,
    mediaOverride: null,
    attributeOverrides: null,
    priceOverride: null,
    listingVersion: 1,
    channelConfig: null,
    ...overrides,
  }
}

function expectRuleError(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ChannelHubRuleError)
    expect((error as ChannelHubRuleError).code).toBe(code)
    return
  }
  throw new Error(`expected ChannelHubRuleError(${code})`)
}

// ---------------------------------------------------------------------------
// resolveSellableQty
// ---------------------------------------------------------------------------

describe("resolveSellableQty", () => {
  it("DEDICATED 使用 remaining 并扣减 buffer", () => {
    expect(resolveSellableQty({ inventoryMode: "DEDICATED", remaining: 10, buffer: 3 })).toBe(7)
    expect(resolveSellableQty({ inventoryMode: "DEDICATED", remaining: 10 })).toBe(10)
  })

  it("SHARED 使用 freeToAllocate 并扣减 buffer，忽略 remaining", () => {
    expect(
      resolveSellableQty({
        inventoryMode: "SHARED",
        freeToAllocate: 25,
        remaining: 1,
        buffer: 5,
      })
    ).toBe(20)
  })

  it("buffer 大于可用量时下限为 0", () => {
    expect(resolveSellableQty({ inventoryMode: "SHARED", freeToAllocate: 2, buffer: 5 })).toBe(0)
    expect(resolveSellableQty({ inventoryMode: "DEDICATED", remaining: 0, buffer: 1 })).toBe(0)
  })

  it("支持数字字符串输入", () => {
    expect(resolveSellableQty({ inventoryMode: "SHARED", freeToAllocate: "12.5", buffer: "2.5" })).toBe(10)
  })

  it("负数库存抛错", () => {
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "DEDICATED", remaining: -1 }),
      "negative_stock"
    )
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "SHARED", freeToAllocate: -0.1 }),
      "negative_stock"
    )
  })

  it("NaN/Infinity 抛错", () => {
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "SHARED", freeToAllocate: Number.NaN }),
      "invalid_number"
    )
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "DEDICATED", remaining: Number.POSITIVE_INFINITY }),
      "invalid_number"
    )
  })

  it("负数 buffer 抛错", () => {
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "SHARED", freeToAllocate: 5, buffer: -1 }),
      "negative_buffer"
    )
  })

  it("非法库存模式或缺失数量抛错", () => {
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "UNKNOWN", freeToAllocate: 5 }),
      "invalid_inventory_mode"
    )
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "DEDICATED" }),
      "missing_remaining"
    )
    expectRuleError(
      () => resolveSellableQty({ inventoryMode: "SHARED" }),
      "missing_free_to_allocate"
    )
  })
})

// ---------------------------------------------------------------------------
// 幂等键
// ---------------------------------------------------------------------------

describe("幂等键派生", () => {
  it("任务幂等键稳定为 jobId:listingId:action:listingVersion", () => {
    expect(
      deriveTaskIdempotencyKey({
        jobId: "chjob_1",
        listingId: "chlist_1",
        action: "PUBLISH",
        listingVersion: 2,
      })
    ).toBe("chjob_1:chlist_1:PUBLISH:2")
    expect(
      deriveTaskIdempotencyKey({
        jobId: "chjob_1",
        listingId: "chlist_1",
        action: "PUBLISH",
        listingVersion: 2,
      })
    ).toBe("chjob_1:chlist_1:PUBLISH:2")
  })

  it("缺少 jobId 时仍生成稳定键", () => {
    expect(
      deriveTaskIdempotencyKey({ listingId: "chlist_1", action: "UPDATE", listingVersion: 3 })
    ).toBe("chlist_1:UPDATE:3")
  })

  it("特殊字符会转义，不产生分隔符歧义", () => {
    const key = deriveTaskIdempotencyKey({
      jobId: "job:1",
      listingId: "list ing",
      action: "UNPUBLISH",
      listingVersion: 1,
    })
    expect(key).toBe("job%3A1:list%20ing:UNPUBLISH:1")
  })

  it("非法 action / listingVersion 抛错", () => {
    expectRuleError(
      () =>
        deriveTaskIdempotencyKey({
          jobId: "j",
          listingId: "l",
          action: "DELETE",
          listingVersion: 1,
        }),
      "invalid_action"
    )
    expectRuleError(
      () =>
        deriveTaskIdempotencyKey({
          jobId: "j",
          listingId: "l",
          action: "PUBLISH",
          listingVersion: 0,
        }),
      "invalid_listing_version"
    )
  })

  it("分配消耗/释放幂等键符合 OFBiz 契约格式", () => {
    expect(
      deriveConsumeKey({ orderId: "ORDER-1", orderItemSeqId: 1, allocationId: "alloc_1" })
    ).toBe("ORDER-1:1:alloc_1")
    expect(deriveReleaseKey({ allocationId: "alloc_1", requestId: "req_9" })).toBe(
      "release:alloc_1:req_9"
    )
  })

  it("缺失分段或超长抛错", () => {
    expectRuleError(
      () => deriveConsumeKey({ orderId: "", orderItemSeqId: 1, allocationId: "a" }),
      "missing_key_part"
    )
    expectRuleError(
      () => deriveReleaseKey({ allocationId: "a".repeat(120), requestId: "r" }),
      "idempotency_key_too_long"
    )
  })
})

// ---------------------------------------------------------------------------
// planPublishTasks
// ---------------------------------------------------------------------------

describe("planPublishTasks", () => {
  const accounts = [
    { id: "acc_store", code: "STOREFRONT", status: "ACTIVE", adapterKey: "self-site" },
    { id: "acc_park", code: "PARK", status: "ACTIVE", adapterKey: "park" },
    { id: "acc_disabled", code: "DOUYIN", status: "DISABLED", adapterKey: "mock" },
  ]

  it("按 Listing 稳定拆分任务并生成幂等键", () => {
    const result = planPublishTasks({
      jobId: "chjob_1",
      jobAction: "PUBLISH",
      channelAccounts: accounts,
      listings: [
        { id: "list_b", channelAccountId: "acc_park", listingVersion: 1 },
        { id: "list_a", channelAccountId: "acc_store", listingVersion: 2 },
      ],
    })
    expect(result.failed).toBe(false)
    expect(result.message).toBeNull()
    expect(result.tasks).toHaveLength(2)
    expect(result.tasks.map((task) => task.idempotencyKey)).toEqual([
      "chjob_1:list_a:PUBLISH:2",
      "chjob_1:list_b:PUBLISH:1",
    ])
    expect(result.tasks.every((task) => task.status === "PENDING")).toBe(true)
  })

  it("DISABLED 渠道跳过并标记 SKIPPED，其余渠道仍可执行", () => {
    const result = planPublishTasks({
      jobId: "chjob_2",
      jobAction: "UPDATE",
      channelAccounts: accounts,
      listings: [
        { id: "list_ok", channelAccountId: "acc_store", listingVersion: 1 },
        { id: "list_disabled", channelAccountId: "acc_disabled", listingVersion: 1 },
      ],
    })
    expect(result.failed).toBe(false)
    expect(result.tasks).toHaveLength(1)
    expect(result.skipped).toHaveLength(1)
    expect(result.skipped[0].status).toBe("SKIPPED")
    expect(result.skipped[0].skipReason).toContain("DISABLED")
  })

  it("全部渠道 DISABLED 时返回空任务与 failed 说明", () => {
    const result = planPublishTasks({
      jobId: "chjob_3",
      jobAction: "PUBLISH",
      channelAccounts: accounts,
      listings: [{ id: "list_disabled", channelAccountId: "acc_disabled", listingVersion: 1 }],
    })
    expect(result.tasks).toEqual([])
    expect(result.skipped).toHaveLength(1)
    expect(result.failed).toBe(true)
    expect(result.message).toContain("DISABLED")
  })

  it("无匹配 Listing 返回空任务与 failed 说明", () => {
    const result = planPublishTasks({
      jobId: "chjob_4",
      jobAction: "PUBLISH",
      channelAccounts: accounts,
      listings: [],
    })
    expect(result.tasks).toEqual([])
    expect(result.failed).toBe(true)
    expect(result.message).toContain("无匹配 Listing")
  })

  it("重复 Listing 去重、未知渠道标记 skipped", () => {
    const result = planPublishTasks({
      jobId: "chjob_5",
      jobAction: "PUBLISH",
      channelAccounts: accounts,
      listings: [
        { id: "list_a", channelAccountId: "acc_store", listingVersion: 1 },
        { id: "list_a", channelAccountId: "acc_store", listingVersion: 1 },
        { id: "list_x", channelAccountId: "acc_missing", listingVersion: 1 },
      ],
    })
    expect(result.tasks).toHaveLength(1)
    expect(result.skipped).toHaveLength(1)
    expect(result.skipped[0].skipReason).toContain("渠道档案不存在")
  })

  it("非法 jobAction 抛错", () => {
    expectRuleError(
      () => planPublishTasks({ jobId: "j", jobAction: "DELETE", channelAccounts: accounts, listings: [] }),
      "invalid_action"
    )
  })
})

// ---------------------------------------------------------------------------
// 渠道档案校验
// ---------------------------------------------------------------------------

describe("validateChannelAccountCreate / Update", () => {
  const validInput = {
    code: "storefront",
    name: "自营站",
    platformType: "SELF_SITE",
    adapterKey: "self-site",
  }

  it("合法输入规范化默认值与大写 code", () => {
    const result = validateChannelAccountCreate(validInput)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.code).toBe("STOREFRONT")
    expect(result.value.status).toBe("ACTIVE")
    expect(result.value.inventory_mode).toBe("SHARED")
    expect(result.value.config).toBeNull()
  })

  it("缺必填字段返回 42201", () => {
    const result = validateChannelAccountCreate({ name: "x" })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe(42201)
    expect(result.errors.map((item) => item.field)).toEqual(
      expect.arrayContaining(["code", "platformType", "adapterKey"])
    )
  })

  it("platformType/adapterKey/code 非法返回 42241", () => {
    const platform = validateChannelAccountCreate({ ...validInput, platformType: "AMAZON" })
    expect(platform.ok).toBe(false)
    if (!platform.ok) expect(platform.code).toBe(42241)
    const adapter = validateChannelAccountCreate({ ...validInput, adapterKey: "unknown-adapter" })
    expect(adapter.ok).toBe(false)
    if (!adapter.ok) expect(adapter.code).toBe(42241)
    const longCode = validateChannelAccountCreate({ ...validInput, code: "A".repeat(21) })
    expect(longCode.ok).toBe(false)
    if (!longCode.ok) expect(longCode.code).toBe(42241)
  })

  it("config 中疑似密钥字段被拒绝，credentialsRef 引用允许", () => {
    const withSecret = validateChannelAccountCreate({
      ...validInput,
      config: { apiToken: "abc", nested: { privateKey: "k" } },
    })
    expect(withSecret.ok).toBe(false)
    if (!withSecret.ok) {
      expect(withSecret.code).toBe(42241)
      expect(withSecret.errors.some((item) => item.message.includes("credentialsRef"))).toBe(true)
    }
    const withRef = validateChannelAccountCreate({
      ...validInput,
      config: { autoPublishUpdates: true, stockBuffer: 2 },
      credentialsRef: "CHANNEL_PARK_",
    })
    expect(withRef.ok).toBe(true)
    if (withRef.ok) expect(withRef.value.credentials_ref).toBe("CHANNEL_PARK_")
    const badRef = validateChannelAccountCreate({ ...validInput, credentialsRef: "sk-live-secret" })
    expect(badRef.ok).toBe(false)
    if (!badRef.ok) expect(badRef.code).toBe(42241)
  })

  it("config 字段类型与 ofbizChannelCode 格式校验", () => {
    const badConfig = validateChannelAccountCreate({
      ...validInput,
      config: { stockBuffer: -1, autoPublishUpdates: "yes" },
    })
    expect(badConfig.ok).toBe(false)
    if (!badConfig.ok) expect(badConfig.code).toBe(42241)
    const badOfbiz = validateChannelAccountCreate({ ...validInput, ofbizChannelCode: "bad code!" })
    expect(badOfbiz.ok).toBe(false)
    if (!badOfbiz.ok) expect(badOfbiz.code).toBe(42241)
    const good = validateChannelAccountCreate({
      ...validInput,
      ofbizChannelCode: "park",
      config: { requiredCategory: true, requiredAttributes: ["color"], minMedia: 1, maxMedia: 5 },
    })
    expect(good.ok).toBe(true)
    if (good.ok) expect(good.value.ofbiz_channel_code).toBe("PARK")
  })

  it("PATCH 不允许修改 code/platformType/adapterKey", () => {
    const existing = baseAccount()
    const codeChange = validateChannelAccountUpdate(existing, { code: "NEWCODE" })
    expect(codeChange.ok).toBe(false)
    if (!codeChange.ok) {
      expect(codeChange.code).toBe(42241)
      expect(codeChange.errors[0].message).toContain("code")
    }
    const sameCode = validateChannelAccountUpdate(existing, { code: "storefront", name: "新名称" })
    expect(sameCode.ok).toBe(true)
    if (sameCode.ok) expect(sameCode.value).toEqual({ name: "新名称" })
    const platformChange = validateChannelAccountUpdate(existing, { platformType: "PARK_PLATFORM" })
    expect(platformChange.ok).toBe(false)
    const adapterChange = validateChannelAccountUpdate(existing, { adapterKey: "park" })
    expect(adapterChange.ok).toBe(false)
  })

  it("PATCH 更新状态/库存模式/映射并拒绝 config 密钥", () => {
    const existing = baseAccount()
    const ok = validateChannelAccountUpdate(existing, {
      status: "DISABLED",
      inventoryMode: "DEDICATED",
      ofbizChannelCode: "park_1",
      salesChannelId: "sc_2",
      config: { autoPublishUpdates: false },
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.status).toBe("DISABLED")
      expect(ok.value.inventory_mode).toBe("DEDICATED")
      expect(ok.value.ofbiz_channel_code).toBe("PARK_1")
      expect(ok.value.sales_channel_id).toBe("sc_2")
    }
    const secret = validateChannelAccountUpdate(existing, { config: { webhookSecret: "x" } })
    expect(secret.ok).toBe(false)
    if (!secret.ok) expect(secret.code).toBe(42241)
    const empty = validateChannelAccountUpdate(existing, {})
    expect(empty.ok).toBe(true)
    if (empty.ok) expect(empty.value).toEqual({})
  })
})

// ---------------------------------------------------------------------------
// Listing 覆盖与输入校验
// ---------------------------------------------------------------------------

describe("Listing 覆盖字段校验", () => {
  it("URL 白名单仅允许 http(s):// 与站内绝对路径", () => {
    expect(isAllowedUrl("https://cdn.example.com/a.jpg")).toBe(true)
    expect(isAllowedUrl("http://cdn.example.com/a.jpg")).toBe(true)
    expect(isAllowedUrl("/static/a.jpg")).toBe(true)
    expect(isAllowedUrl("javascript:alert(1)")).toBe(false)
    expect(isAllowedUrl("data:image/png;base64,xxx")).toBe(false)
    expect(isAllowedUrl("//evil.example.com/a.jpg")).toBe(false)
    expect(isAllowedUrl("ftp://example.com/a.jpg")).toBe(false)
  })

  it("mediaOverride 校验 URL/类型/未知字段/数量上限", () => {
    const ok = validateMediaOverride([
      "https://cdn.example.com/1.jpg",
      { url: "/static/2.mp4", type: "video", alt: "演示", position: 1 },
    ])
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.value).toHaveLength(2)
    const badUrl = validateMediaOverride([{ url: "javascript:alert(1)" }])
    expect(badUrl.ok).toBe(false)
    const badKey = validateMediaOverride([{ url: "https://a.com/1.jpg", price: 1 }])
    expect(badKey.ok).toBe(false)
    const tooMany = validateMediaOverride(
      Array.from({ length: 21 }, (_, index) => `https://a.com/${index}.jpg`),
      20
    )
    expect(tooMany.ok).toBe(false)
    const objectForm = validateMediaOverride({
      images: ["https://a.com/1.jpg"],
      videos: ["https://a.com/2.mp4"],
    })
    expect(objectForm.ok).toBe(true)
    if (objectForm.ok) expect(objectForm.value?.map((item) => item.type)).toEqual(["image", "video"])
  })

  it("priceOverride 白名单与结构校验，禁止基础价/成本/库存字段", () => {
    const ok = validatePriceOverride({
      markupRate: 0.2,
      promoPrice: 99,
      currencyCode: "cny",
      startsAt: "2026-12-01T00:00:00Z",
      endsAt: "2026-12-31T00:00:00Z",
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.value?.currencyCode).toBe("CNY")
    const basePrice = validatePriceOverride({ basePrice: 10 })
    expect(basePrice.ok).toBe(false)
    const price = validatePriceOverride({ price: 10 })
    expect(price.ok).toBe(false)
    const badDiscount = validatePriceOverride({ discountRate: 1.5 })
    expect(badDiscount.ok).toBe(false)
    const badRange = validatePriceOverride({
      startsAt: "2026-12-31T00:00:00Z",
      endsAt: "2026-12-01T00:00:00Z",
    })
    expect(badRange.ok).toBe(false)
  })

  it("attributeOverrides 拒绝基础价/成本/库存键与嵌套对象", () => {
    const ok = validateAttributeOverrides({
      color: "红色",
      size: ["S", "M"],
      material: "纸板",
      waterproof: true,
    })
    expect(ok.ok).toBe(true)
    const forbidden = validateAttributeOverrides({ cost: 10, stockQty: 5, basePrice: 1 })
    expect(forbidden.ok).toBe(false)
    if (!forbidden.ok) expect(forbidden.errors.length).toBeGreaterThanOrEqual(3)
    const nested = validateAttributeOverrides({ detail: { price: 1 } })
    expect(nested.ok).toBe(false)
  })
})

describe("validateListingCreateInput", () => {
  const validInput = {
    productId: "prod_1",
    variantId: "variant_1",
    externalSku: "SKU-001",
    ofbizProductId: "OFB-P1",
    titleOverride: "渠道标题",
    mediaOverride: ["https://cdn.example.com/1.jpg"],
    attributeOverrides: { color: "红色" },
    priceOverride: { markupRate: 0.1 },
  }

  it("合法输入规范化为数据库字段", () => {
    const result = validateListingCreateInput(validInput)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.product_id).toBe("prod_1")
    expect(result.value.external_sku).toBe("SKU-001")
    expect(result.value.ofbiz_product_id).toBe("OFB-P1")
    expect(result.value.media_override).toEqual([
      { url: "https://cdn.example.com/1.jpg", type: "image" },
    ])
  })

  it("缺必填返回 42242 与 errors 列表", () => {
    const result = validateListingCreateInput({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe(42242)
    expect(result.errors.map((item) => item.field)).toEqual(
      expect.arrayContaining(["productId", "variantId", "externalSku"])
    )
  })

  it("顶层禁止 basePrice/cost/price/inventory/stock，priceOverride 允许", () => {
    for (const key of ["basePrice", "cost", "price", "inventory", "stock"]) {
      const result = validateListingCreateInput({ ...validInput, [key]: 1 })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.code).toBe(42242)
    }
    const withPolicy = validateListingCreateInput({
      ...validInput,
      priceOverride: { channelPrice: 88 },
    })
    expect(withPolicy.ok).toBe(true)
  })

  it("mediaOverride 非法 URL 或超过渠道上限返回 42242", () => {
    const badUrl = validateListingCreateInput({
      ...validInput,
      mediaOverride: ["javascript:alert(1)"],
    })
    expect(badUrl.ok).toBe(false)
    if (!badUrl.ok) expect(badUrl.code).toBe(42242)
    const tooMany = validateListingCreateInput(
      { ...validInput, mediaOverride: ["https://a.com/1.jpg", "https://a.com/2.jpg"] },
      { maxMedia: 1 }
    )
    expect(tooMany.ok).toBe(false)
  })
})

describe("validateListingUpdateInput", () => {
  const existing = baseListing()

  it("可发布字段变更时 listingVersion+1 并清理 last_error", () => {
    const result = validateListingUpdateInput(
      { expectedVersion: 1, titleOverride: "新标题" },
      existing
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.publishableChanged).toBe(true)
    expect(result.value.updates).toEqual({
      title_override: "新标题",
      listing_version: 2,
      last_error: null,
    })
  })

  it("值未变化时不递增版本", () => {
    const result = validateListingUpdateInput(
      { expectedVersion: 1, externalSku: "SKU-001", titleOverride: null },
      existing
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.publishableChanged).toBe(false)
    expect(result.value.updates).toEqual({})
  })

  it("expectedVersion 非法、修改身份字段或直接改 status 返回 42242", () => {
    const badVersion = validateListingUpdateInput({ expectedVersion: 0 }, existing)
    expect(badVersion.ok).toBe(false)
    if (!badVersion.ok) expect(badVersion.code).toBe(42242)
    const identity = validateListingUpdateInput({ variantId: "variant_2" }, existing)
    expect(identity.ok).toBe(false)
    const status = validateListingUpdateInput({ status: "ONLINE" }, existing)
    expect(status.ok).toBe(false)
    const forbidden = validateListingUpdateInput({ basePrice: 1 }, existing)
    expect(forbidden.ok).toBe(false)
  })

  it("externalSku 变更进入 updates 供路由做唯一预检", () => {
    const result = validateListingUpdateInput({ expectedVersion: 1, externalSku: "SKU-002" }, existing)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.updates.external_sku).toBe("SKU-002")
    expect(result.value.updates.listing_version).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// validateListingSnapshot（A7 预检）
// ---------------------------------------------------------------------------

describe("validateListingSnapshot", () => {
  it("完整快照通过", () => {
    const result = validateListingSnapshot(baseSnapshot(), {})
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("缺 externalSku / ofbizProductId 报错", () => {
    const result = validateListingSnapshot(
      baseSnapshot({ externalSku: null, ofbizProductId: null }),
      {}
    )
    expect(result.ok).toBe(false)
    expect(result.errors.map((item) => item.field)).toEqual(
      expect.arrayContaining(["externalSku", "ofbizProductId"])
    )
  })

  it("禁止基础价/成本/库存顶层字段", () => {
    const snapshot = { ...baseSnapshot(), basePrice: 99, stock: 5 } as unknown as ChannelListingSnapshot
    const result = validateListingSnapshot(snapshot, {})
    expect(result.ok).toBe(false)
    expect(result.errors.some((item) => item.field === "basePrice")).toBe(true)
    expect(result.errors.some((item) => item.field === "stock")).toBe(true)
  })

  it("按渠道 config 校验必填类目/属性/图片数量/长度", () => {
    const config = {
      requiredCategory: true,
      requiredAttributes: ["color"],
      minMedia: 1,
      maxTitleLength: 5,
    }
    const result = validateListingSnapshot(
      baseSnapshot({ titleOverride: "超长标题内容", mediaOverride: [] }),
      config
    )
    expect(result.ok).toBe(false)
    const fields = result.errors.map((item) => item.field)
    expect(fields).toEqual(
      expect.arrayContaining([
        "categoryPath",
        "attributeOverrides.color",
        "mediaOverride",
        "titleOverride",
      ])
    )
    const ok = validateListingSnapshot(
      baseSnapshot({
        categoryPath: "纸箱/标准箱",
        titleOverride: "短标题",
        mediaOverride: ["https://cdn.example.com/1.jpg"],
        attributeOverrides: { color: "红色" },
      }),
      config
    )
    expect(ok.ok).toBe(true)
  })

  it("非法媒体 URL 与非法 priceOverride 报错", () => {
    const result = validateListingSnapshot(
      baseSnapshot({
        mediaOverride: ["//evil.example.com/a.jpg"],
        priceOverride: { price: 1 },
      }),
      {}
    )
    expect(result.ok).toBe(false)
    expect(result.errors.some((item) => item.field.startsWith("mediaOverride"))).toBe(true)
    expect(result.errors.some((item) => item.field.startsWith("priceOverride"))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 适配器与注册表
// ---------------------------------------------------------------------------

describe("适配器注册表", () => {
  it("已注册 self-site/park/mock，未知 key 抛错不默认成功", () => {
    expect(ADAPTER_KEYS).toEqual(["self-site", "park", "mock"])
    expect(resolveAdapter("self-site").key).toBe("self-site")
    expect(resolveAdapter("park").key).toBe("park")
    expect(resolveAdapter("mock").key).toBe("mock")
    expect(() => resolveAdapter("douyin")).toThrow(UnknownAdapterError)
    expect(() => resolveAdapter("")).toThrow(UnknownAdapterError)
  })
})

describe("self-site 适配器", () => {
  function fakeQueryGraph(overrides: {
    variant?: Record<string, unknown> | null
    product?: Record<string, unknown> | null
    salesChannels?: Array<{ id: string }>
  }): QueryGraphFn {
    return async (input) => {
      if (input.entity === "variant") {
        return { data: overrides.variant ? [overrides.variant] : [] }
      }
      if (input.entity === "product") {
        if (input.fields.includes("sales_channels.id")) {
          return {
            data: overrides.product
              ? [{ ...overrides.product, sales_channels: overrides.salesChannels ?? [] }]
              : [],
          }
        }
        return { data: overrides.product ? [overrides.product] : [] }
      }
      return { data: [] }
    }
  }

  const variant = {
    id: "variant_1",
    product_id: "prod_1",
    sku: "V-SKU-1",
    metadata: { external_sku: "SKU-001" },
  }
  const product = {
    id: "prod_1",
    title: "五层纸箱",
    metadata: { ofbiz_product_id: "OFB-P1" },
  }

  it("validateListing 通过 query.graph 校验商品/变体/ofbizProductId/externalSku", async () => {
    const adapter = createSelfSiteAdapter({ queryGraph: fakeQueryGraph({ variant, product }) })
    const result = await adapter.validateListing(baseSnapshot())
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("validateListing 在变体/商品缺失或 metadata 不一致时报错", async () => {
    const missing = createSelfSiteAdapter({ queryGraph: fakeQueryGraph({ variant: null, product: null }) })
    const missingResult = await missing.validateListing(baseSnapshot())
    expect(missingResult.ok).toBe(false)
    expect(missingResult.errors.map((item) => item.field)).toEqual(
      expect.arrayContaining(["variantId", "productId"])
    )

    const mismatch = createSelfSiteAdapter({
      queryGraph: fakeQueryGraph({
        variant: { ...variant, metadata: { external_sku: "OTHER" } },
        product: { ...product, metadata: { ofbiz_product_id: "OFB-OTHER" } },
      }),
    })
    const mismatchResult = await mismatch.validateListing(baseSnapshot())
    expect(mismatchResult.ok).toBe(false)
    expect(mismatchResult.errors.map((item) => item.field)).toEqual(
      expect.arrayContaining(["externalSku", "ofbizProductId"])
    )
  })

  it("缺少 query.graph 依赖时返回错误而非成功", async () => {
    const adapter = createSelfSiteAdapter({})
    const result = await adapter.validateListing(baseSnapshot())
    expect(result.ok).toBe(false)
    expect(result.errors[0].field).toBe("adapter")
  })

  it("publishListing 校验 Sales Channel 关联，未关联返回 50203", async () => {
    const linked = createSelfSiteAdapter({
      queryGraph: fakeQueryGraph({ variant, product, salesChannels: [{ id: "sc_1" }] }),
      now: () => new Date("2026-12-27T00:00:00Z"),
    })
    const okResult = await linked.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:1",
      channelAccount: {
        id: "chacc_storefront",
        code: "STOREFRONT",
        platformType: "SELF_SITE",
        adapterKey: "self-site",
        status: "ACTIVE",
        salesChannelId: "sc_1",
        ofbizChannelCode: "STOREFRONT",
        inventoryMode: "SHARED",
        config: null,
        credentialsRef: null,
      },
      listing: baseSnapshot(),
    })
    expect(okResult.ok).toBe(true)
    expect(okResult.externalProductId).toBe("prod_1")

    const unlinked = createSelfSiteAdapter({
      queryGraph: fakeQueryGraph({ variant, product, salesChannels: [{ id: "sc_other" }] }),
    })
    const failResult = await unlinked.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:1",
      channelAccount: {
        id: "chacc_storefront",
        code: "STOREFRONT",
        platformType: "SELF_SITE",
        adapterKey: "self-site",
        status: "ACTIVE",
        salesChannelId: "sc_1",
        ofbizChannelCode: "STOREFRONT",
        inventoryMode: "SHARED",
        config: null,
        credentialsRef: null,
      },
      listing: baseSnapshot(),
    })
    expect(failResult.ok).toBe(false)
    expect(failResult.errorCode).toBe(50203)
  })
})

describe("park 适配器占位", () => {
  it("未配置时预检/发布均失败，不伪造成功", async () => {
    const adapter = createParkAdapter({ env: {} })
    const validate = await adapter.validateListing(baseSnapshot())
    expect(validate.ok).toBe(false)
    expect(validate.errors[0].message).toContain("CHANNEL_PARK_API_BASE")
    const publish = await adapter.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:1",
      channelAccount: {
        id: "chacc_park",
        code: "PARK",
        platformType: "PARK_PLATFORM",
        adapterKey: "park",
        status: "ACTIVE",
        salesChannelId: null,
        ofbizChannelCode: "PARK",
        inventoryMode: "DEDICATED",
        config: null,
        credentialsRef: "CHANNEL_PARK_",
      },
      listing: baseSnapshot(),
    })
    expect(publish.ok).toBe(false)
    expect(publish.errorCode).toBe(50203)
  })

  it("配置基址但园区接口不可达时失败，不伪造成功", async () => {
    const adapter = createParkAdapter({
      env: { CHANNEL_PARK_API_BASE: "https://park.example.com" },
      fetchImpl: (async () => {
        throw new Error("connect ECONNREFUSED")
      }) as unknown as typeof fetch,
    })
    const publish = await adapter.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:1",
      channelAccount: {
        id: "chacc_park",
        code: "PARK",
        platformType: "PARK_PLATFORM",
        adapterKey: "park",
        status: "ACTIVE",
        salesChannelId: null,
        ofbizChannelCode: "PARK",
        inventoryMode: "DEDICATED",
        config: null,
        credentialsRef: "CHANNEL_PARK_",
      },
      listing: baseSnapshot(),
    })
    expect(publish.ok).toBe(false)
    expect(publish.errorCode).toBe(50203)
    expect(publish.errorMessage).toContain("不可达")
  })

  it("园区接口可达时按响应映射成功/拒绝，不臆造结果", async () => {
    const account = {
      id: "chacc_park",
      code: "PARK",
      platformType: "PARK_PLATFORM",
      adapterKey: "park",
      status: "ACTIVE",
      salesChannelId: null,
      ofbizChannelCode: "PARK",
      inventoryMode: "DEDICATED",
      config: null,
      credentialsRef: "CHANNEL_PARK_",
    }
    const success = createParkAdapter({
      env: { CHANNEL_PARK_API_BASE: "https://park.example.com" },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            externalProductId: "park_prod_1",
            externalTaskId: "park_task_1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as unknown as typeof fetch,
    })
    const okResult = await success.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:2",
      channelAccount: account,
      listing: baseSnapshot(),
    })
    expect(okResult.ok).toBe(true)
    expect(okResult.externalProductId).toBe("park_prod_1")
    expect(okResult.externalTaskId).toBe("park_task_1")

    const rejected = createParkAdapter({
      env: { CHANNEL_PARK_API_BASE: "https://park.example.com" },
      fetchImpl: (async () =>
        new Response(JSON.stringify({ ok: false, rejected: true, message: "类目不匹配" }), {
          status: 422,
          headers: { "Content-Type": "application/json" },
        })) as unknown as typeof fetch,
    })
    const rejectResult = await rejected.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:3",
      channelAccount: account,
      listing: baseSnapshot(),
    })
    expect(rejectResult.ok).toBe(false)
    expect(rejectResult.rejected).toBe(true)
    expect(rejectResult.errorMessage).toContain("类目不匹配")
  })

  it("webhook 验签：缺密钥失败，正确 HMAC 通过，错误签名失败", async () => {
    const { createHmac } = await import("crypto")
    const rawBody = JSON.stringify({ eventId: "evt_1", eventType: "order.created" })
    const secret = "test-secret"
    const goodSig = createHmac("sha256", secret).update(rawBody).digest("hex")
    const missing = createParkAdapter({ env: {} })
    expect((await missing.verifyWebhook({ headers: {}, rawBody })).valid).toBe(false)
    const configured = createParkAdapter({ env: { CHANNEL_PARK_WEBHOOK_SECRET: secret } })
    expect(
      (await configured.verifyWebhook({ headers: { "x-park-signature": goodSig }, rawBody })).valid
    ).toBe(true)
    expect(
      (
        await configured.verifyWebhook({
          headers: { "x-park-signature": "deadbeef" },
          rawBody,
        })
      ).valid
    ).toBe(false)
    const parsed = await configured.parseWebhook({ headers: {}, rawBody })
    expect(parsed.eventId).toBe("evt_1")
    expect(parsed.eventType).toBe("order.created")
  })
})

describe("mock 适配器（仅非生产/测试）", () => {
  const account = {
    id: "chacc_mock",
    code: "MOCK",
    platformType: "SELF_SITE" as const,
    adapterKey: "mock",
    status: "ACTIVE",
    salesChannelId: null,
    ofbizChannelCode: "MOCK",
    inventoryMode: "SHARED",
    config: null as Record<string, unknown> | null,
    credentialsRef: null,
  }

  it("validateListing 确定性结果并读取 mockValidate 开关", async () => {
    const adapter = resolveAdapter("mock", { nodeEnv: "test" })
    expect((await adapter.validateListing(baseSnapshot({ channelConfig: {} }))).ok).toBe(true)
    const failed = await adapter.validateListing(
      baseSnapshot({ channelConfig: { mockValidate: false, mockError: "模拟预检失败" } })
    )
    expect(failed.ok).toBe(false)
    expect(failed.errors[0].message).toBe("模拟预检失败")
  })

  it("publishListing 按 mockPublish 输出确定性成功/拒绝/失败", async () => {
    const adapter = resolveAdapter("mock", { nodeEnv: "test" })
    const baseInput = {
      action: "PUBLISH" as const,
      idempotencyKey: "chjob_1:chlist_1:PUBLISH:1",
      listing: baseSnapshot(),
    }
    const ok = await adapter.publishListing({ ...baseInput, channelAccount: account })
    expect(ok.ok).toBe(true)
    expect(ok.externalProductId).toBe("mock_variant_1")
    expect(ok.externalTaskId).toMatch(/^mocktask_/)
    expect(ok.externalStatus).toMatchObject({ mock: true, outcome: "success" })

    const rejected = await adapter.publishListing({
      ...baseInput,
      channelAccount: { ...account, config: { mockPublish: "rejected" } },
    })
    expect(rejected.ok).toBe(false)
    expect(rejected.rejected).toBe(true)

    const failed = await adapter.publishListing({
      ...baseInput,
      channelAccount: { ...account, config: { mockPublish: "timeout" } },
    })
    expect(failed.ok).toBe(false)
    expect(failed.rejected).toBe(false)
  })

  it("生产环境拒绝 mock，不返回成功", async () => {
    const adapter = resolveAdapter("mock", { nodeEnv: "production", env: {} })
    const validate = await adapter.validateListing(baseSnapshot())
    expect(validate.ok).toBe(false)
    const publish = await adapter.publishListing({
      action: "PUBLISH",
      idempotencyKey: "j:l:PUBLISH:1",
      channelAccount: account,
      listing: baseSnapshot(),
    })
    expect(publish.ok).toBe(false)
    expect(publish.errorMessage).toContain("非生产")
    const stock = await adapter.pushStock({
      channelAccount: account,
      variantId: "variant_1",
      qty: 5,
      version: 1,
    })
    expect(stock.ok).toBe(false)
  })

  it("pushStock/unpublish 支持 mockStock/mockUnpublish 失败开关", async () => {
    const adapter = resolveAdapter("mock", { nodeEnv: "test" })
    const ok = await adapter.pushStock({
      channelAccount: account,
      variantId: "variant_1",
      qty: 8,
      version: 2,
    })
    expect(ok).toEqual(
      expect.objectContaining({ ok: true, pushedQty: 8, version: 2 })
    )
    const fail = await adapter.pushStock({
      channelAccount: { ...account, config: { mockStock: "failed" } },
      variantId: "variant_1",
      qty: 8,
      version: 2,
    })
    expect(fail.ok).toBe(false)
    const unpublishFail = await adapter.unpublishListing({
      action: "UNPUBLISH",
      idempotencyKey: "j:l:UNPUBLISH:1",
      channelAccount: { ...account, config: { mockUnpublish: "failed" } },
      listing: baseSnapshot(),
    })
    expect(unpublishFail.ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 种子数据
// ---------------------------------------------------------------------------

describe("渠道种子数据", () => {
  it("STOREFRONT/PARK 字段符合契约且不含明文密钥", () => {
    const storefront = CHANNEL_ACCOUNT_SEEDS.find((seed) => seed.code === "STOREFRONT")
    const park = CHANNEL_ACCOUNT_SEEDS.find((seed) => seed.code === "PARK")
    expect(storefront).toMatchObject({
      platform_type: "SELF_SITE",
      adapter_key: "self-site",
      inventory_mode: "SHARED",
    })
    expect(park).toMatchObject({
      platform_type: "PARK_PLATFORM",
      adapter_key: "park",
      inventory_mode: "DEDICATED",
      ofbiz_channel_code: "PARK",
    })
    for (const seed of CHANNEL_ACCOUNT_SEEDS) {
      expect(seed.code.length).toBeLessThanOrEqual(20)
      expect(JSON.stringify(seed.config)).not.toMatch(/secret|password|token|privateKey/i)
    }
  })
})
