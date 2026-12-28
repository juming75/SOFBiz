import type { MedusaResponse } from "@medusajs/framework/http"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import { pickStockingFields, sendStockingError } from "../seller/stocking-proxy"

function mockResponse() {
  const state = { statusCode: 0, body: undefined as unknown }
  const res = {
    status(code: number) {
      state.statusCode = code
      return res
    },
    json(payload: unknown) {
      state.body = payload
      return res
    },
  }
  return { res: res as unknown as MedusaResponse, state }
}

describe("seller stocking proxy helpers", () => {
  it("picks whitelisted fields and drops empty values", () => {
    const payload = pickStockingFields(
      {
        paramType: "LEAD_TIME_DAYS",
        paramValue: 0,
        note: "",
        warehouseId: null,
        extra: "ignored",
      },
      ["paramType", "paramValue", "note", "warehouseId"]
    )
    expect(payload).toEqual({ paramType: "LEAD_TIME_DAYS", paramValue: 0 })
  })

  it("maps OFBiz business errors to the upstream status and code", () => {
    const { res, state } = mockResponse()
    sendStockingError(res, new OfbizApiError(40911, "规则版本状态不允许激活", 409))
    expect(state.statusCode).toBe(409)
    expect(state.body).toEqual({ code: 40911, message: "规则版本状态不允许激活" })
  })

  it("maps unknown errors to 502/50202", () => {
    const { res, state } = mockResponse()
    sendStockingError(res, new Error("connection refused"))
    expect(state.statusCode).toBe(502)
    expect(state.body).toEqual({ code: 50202, message: "connection refused" })
  })
})
