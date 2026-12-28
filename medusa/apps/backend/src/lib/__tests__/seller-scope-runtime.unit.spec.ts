import {
  parsePublicScopeAllowlist,
  resolveAdminScopeId,
  resolveDefaultScopeId,
  resolvePublicWriteScope,
} from "../seller/scope-runtime"

describe("resolveDefaultScopeId", () => {
  const original = process.env.GROWTH_DEFAULT_SCOPE_ID
  afterEach(() => {
    if (original === undefined) delete process.env.GROWTH_DEFAULT_SCOPE_ID
    else process.env.GROWTH_DEFAULT_SCOPE_ID = original
  })

  it("缺省/空白/非法值回落 default", () => {
    delete process.env.GROWTH_DEFAULT_SCOPE_ID
    expect(resolveDefaultScopeId()).toBe("default")
    expect(resolveDefaultScopeId("   ")).toBe("default")
    expect(resolveDefaultScopeId("bad scope!")).toBe("default")
  })

  it("合法自定义默认 scope 生效", () => {
    expect(resolveDefaultScopeId("store-9001")).toBe("store-9001")
    process.env.GROWTH_DEFAULT_SCOPE_ID = "env-scope"
    expect(resolveDefaultScopeId()).toBe("env-scope")
  })
})

describe("resolveAdminScopeId", () => {
  it("query 优先于 body 与 header，全部缺省回落默认 scope", () => {
    expect(
      resolveAdminScopeId({ queryScope: "store_a", bodyScope: "store_b", headerScope: "store_c" })
    ).toEqual({ ok: true, scopeId: "store_a" })
    expect(resolveAdminScopeId({ bodyScope: "store_b" })).toEqual({ ok: true, scopeId: "store_b" })
    expect(resolveAdminScopeId({})).toEqual({ ok: true, scopeId: "default" })
  })

  it("非法 scope 返回失败而非静默回落（防止脏查询）", () => {
    const result = resolveAdminScopeId({ queryScope: "a b" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain("scope_id")
  })
})

describe("parsePublicScopeAllowlist", () => {
  it("始终包含默认 scope，忽略非法/空白项", () => {
    const list = parsePublicScopeAllowlist("store_a, bad scope, ,store_b", "default")
    expect([...list.allowed].sort()).toEqual(["default", "store_a", "store_b"])
  })

  it("未配置时仅默认 scope", () => {
    expect(parsePublicScopeAllowlist(undefined, "default").allowed).toEqual(new Set(["default"]))
  })
})

describe("resolvePublicWriteScope", () => {
  it("无 scope 提交时写入默认 scope", () => {
    expect(resolvePublicWriteScope({})).toEqual({ ok: true, scopeId: "default" })
  })

  it("白名单内 scope（含 header）放行", () => {
    const allowlist = parsePublicScopeAllowlist("store_a,store_b")
    expect(resolvePublicWriteScope({ bodyScope: "store_a", allowlist })).toEqual({
      ok: true,
      scopeId: "store_a",
    })
    expect(resolvePublicWriteScope({ headerScope: "store_b", allowlist })).toEqual({
      ok: true,
      scopeId: "store_b",
    })
  })

  it("白名单外 scope 返回 403/40303（防匿名跨店铺写入）", () => {
    const allowlist = parsePublicScopeAllowlist("store_a")
    const result = resolvePublicWriteScope({ bodyScope: "store_evil", allowlist })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.statusCode).toBe(403)
      expect(result.code).toBe(40303)
    }
  })

  it("非法格式返回 400/40003", () => {
    const result = resolvePublicWriteScope({ bodyScope: "bad/id" })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.statusCode).toBe(400)
      expect(result.code).toBe(40003)
    }
  })

  it("单商户默认部署下客户端伪造其他 scope 被拒", () => {
    const result = resolvePublicWriteScope({ bodyScope: "store-9001" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.statusCode).toBe(403)
  })
})
