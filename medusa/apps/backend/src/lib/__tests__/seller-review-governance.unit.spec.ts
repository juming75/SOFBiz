import { resolveGovernedReviewer } from "../seller/review-governance"

describe("resolveGovernedReviewer (Task 10 P1-2)", () => {
  it("优先使用统一登录绑定的 OFBiz userLoginId，并标记与请求体不同的冒名值", () => {
    const result = resolveGovernedReviewer({
      sessionUserLoginId: "ops-finance",
      sessionActorId: "mem_01",
      bodyReviewer: "admin",
    })
    expect(result.reviewer).toBe("ops-finance")
    expect(result.reviewerSource).toBe("sofbiz_session")
    expect(result.overridden).toBe(true)
    expect(result.clientSupplied).toBe("admin")
  })

  it("缺少 userLoginId 时回退 Medusa actorId，仍不采信请求体", () => {
    const result = resolveGovernedReviewer({
      sessionUserLoginId: null,
      sessionActorId: "user_admin_1",
      bodyReviewer: "fake-finance",
    })
    expect(result.reviewer).toBe("user_admin_1")
    expect(result.reviewerSource).toBe("medusa_actor")
    expect(result.overridden).toBe(true)
  })

  it("请求体 reviewer 与会话一致时 overridden=false", () => {
    const result = resolveGovernedReviewer({
      sessionUserLoginId: "admin",
      sessionActorId: "user_admin_1",
      bodyReviewer: "admin",
    })
    expect(result.reviewer).toBe("admin")
    expect(result.overridden).toBe(false)
    expect(result.clientSupplied).toBe("admin")
  })

  it("空白/非字符串身份归一为 null，客户端空值不产生覆盖标记", () => {
    const result = resolveGovernedReviewer({
      sessionUserLoginId: "   ",
      sessionActorId: null,
      bodyReviewer: 42,
    })
    expect(result.reviewer).toBeNull()
    expect(result.reviewerSource).toBeNull()
    expect(result.clientSupplied).toBeNull()
    expect(result.overridden).toBe(false)
  })

  it("超长身份截断到 64 字符，防止字段溢出", () => {
    const longId = "u".repeat(100)
    const result = resolveGovernedReviewer({
      sessionUserLoginId: longId,
      sessionActorId: null,
    })
    expect(result.reviewer).toHaveLength(64)
  })
})
