import {
  autoPublishJobKey,
  buildRequestFingerprint,
  outboxJobCreatedKey,
  outboxJobRetryKey,
  outboxListingUpdatedKey,
  sameRequestFingerprint,
  summarizePublishTasks,
  truncateError,
  validatePublishJobRequest,
} from "../channel-hub/publish"

describe("channel-hub publish rules (Task 3)", () => {
  describe("validatePublishJobRequest", () => {
    it("rejects non-object body with 42241", () => {
      const result = validatePublishJobRequest(null)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.code).toBe(42241)
        expect(result.errors[0].field).toBe("body")
      }
    })

    it("requires valid action and target scope", () => {
      const result = validatePublishJobRequest({ action: "DELETE" })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.code).toBe(42241)
        expect(result.errors.map((item) => item.field)).toEqual(
          expect.arrayContaining(["action", "scope"])
        )
      }
      const noTarget = validatePublishJobRequest({ action: "PUBLISH" })
      expect(noTarget.ok).toBe(false)
      if (!noTarget.ok) {
        expect(noTarget.errors.some((item) => item.field === "scope")).toBe(true)
      }
    })

    it("normalizes valid request with productIds only to PRODUCT scope", () => {
      const result = validatePublishJobRequest(
        { action: "PUBLISH", productIds: ["prod_1"], channelCodes: ["park"] },
        { headerIdempotencyKey: "IDEM-1", requestedBy: "admin_1" }
      )
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.value.action).toBe("PUBLISH")
        expect(result.value.scope).toBe("PRODUCT")
        expect(result.value.productIds).toEqual(["prod_1"])
        expect(result.value.channelCodes).toEqual(["PARK"])
        expect(result.value.idempotencyKey).toBe("IDEM-1")
        expect(result.value.requestedBy).toBe("admin_1")
      }
    })

    it("derives VARIANT scope for a single variant target and BATCH for multiple", () => {
      const single = validatePublishJobRequest({ action: "PUBLISH", variantIds: ["v1"] })
      expect(single.ok && single.value.scope).toBe("VARIANT")
      const batch = validatePublishJobRequest({ action: "PUBLISH", variantIds: ["v1", "v2"] })
      expect(batch.ok && batch.value.scope).toBe("BATCH")
      const explicit = validatePublishJobRequest({
        action: "UNPUBLISH",
        listingIds: ["l1"],
        scope: "BATCH",
      })
      expect(explicit.ok && explicit.value.scope).toBe("BATCH")
    })

    it("rejects invalid channel code, empty arrays and mismatched idempotency keys", () => {
      const badCode = validatePublishJobRequest({
        action: "PUBLISH",
        listingIds: ["l1"],
        channelCodes: ["bad code!"],
      })
      expect(badCode.ok).toBe(false)
      if (!badCode.ok) expect(badCode.errors.some((item) => item.field === "channelCodes")).toBe(true)

      const emptyArray = validatePublishJobRequest({ action: "PUBLISH", listingIds: [] })
      expect(emptyArray.ok).toBe(false)

      const mismatch = validatePublishJobRequest(
        { action: "PUBLISH", listingIds: ["l1"], idempotencyKey: "A" },
        { headerIdempotencyKey: "B" }
      )
      expect(mismatch.ok).toBe(false)
      if (!mismatch.ok) expect(mismatch.message).toContain("不一致")
    })

    it("allows idempotencyKey only from header", () => {
      const result = validatePublishJobRequest(
        { action: "PUBLISH", listingIds: ["l1"] },
        { headerIdempotencyKey: "  KEY-9  " }
      )
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.value.idempotencyKey).toBe("KEY-9")
    })
  })

  describe("summarizePublishTasks", () => {
    it("returns SUCCEEDED when all succeeded (skipped allowed)", () => {
      const summary = summarizePublishTasks([
        { status: "SUCCEEDED" },
        { status: "SKIPPED", last_error: "disabled" },
      ])
      expect(summary.status).toBe("SUCCEEDED")
      expect(summary.succeeded).toBe(1)
      expect(summary.skipped).toBe(1)
      expect(summary.failed).toBe(0)
      expect(summary.errorSummary).toBeNull()
    })

    it("returns PARTIAL when some succeeded and some failed", () => {
      const summary = summarizePublishTasks([
        { status: "SUCCEEDED" },
        { status: "FAILED", last_error: "adapter timeout" },
        { status: "REJECTED", last_error: "platform rejected" },
      ])
      expect(summary.status).toBe("PARTIAL")
      expect(summary.succeeded).toBe(1)
      expect(summary.failed).toBe(2)
      expect(summary.errorSummary).toContain("adapter timeout")
      expect(summary.errorSummary).toContain("platform rejected")
    })

    it("returns FAILED when none succeeded (including all skipped or empty)", () => {
      expect(summarizePublishTasks([{ status: "FAILED", last_error: "x" }]).status).toBe("FAILED")
      expect(summarizePublishTasks([{ status: "SKIPPED", last_error: "disabled" }]).status).toBe(
        "FAILED"
      )
      expect(summarizePublishTasks([]).status).toBe("FAILED")
    })

    it("returns RUNNING while tasks are pending/submitting", () => {
      const summary = summarizePublishTasks([{ status: "PENDING" }, { status: "SUBMITTING" }])
      expect(summary.status).toBe("RUNNING")
      expect(summary.pending).toBe(2)
    })
  })

  describe("fingerprint and key helpers", () => {
    it("compares fingerprints ignoring listing order and duplicates", () => {
      const a = buildRequestFingerprint({
        action: "PUBLISH",
        scope: "BATCH",
        channelAccountId: "ca_1",
        listingIds: ["l2", "l1", "l1"],
      })
      const b = buildRequestFingerprint({
        action: "PUBLISH",
        scope: "BATCH",
        channelAccountId: "ca_1",
        listingIds: ["l1", "l2"],
      })
      const c = buildRequestFingerprint({
        action: "PUBLISH",
        scope: "BATCH",
        channelAccountId: "ca_1",
        listingIds: ["l1"],
      })
      expect(sameRequestFingerprint(a, b)).toBe(true)
      expect(sameRequestFingerprint(a, c)).toBe(false)
    })

    it("builds deterministic outbox/idempotency keys", () => {
      expect(outboxJobCreatedKey("job_1")).toBe("publish.job.created:job_1")
      expect(outboxJobRetryKey("job_1", 2)).toBe("publish.job.retry:job_1:2")
      expect(outboxListingUpdatedKey("lst_1", 3)).toBe("listing.updated:lst_1:v3")
      expect(autoPublishJobKey("lst_1", 3)).toBe("auto:listing:lst_1:v3")
    })

    it("truncates long errors", () => {
      const long = "x".repeat(30)
      expect(truncateError(long, 10)).toBe(`${"x".repeat(10)}…`)
      expect(truncateError(new Error("boom"))).toBe("boom")
      expect(truncateError("")).toBe("未知错误")
    })
  })
})
