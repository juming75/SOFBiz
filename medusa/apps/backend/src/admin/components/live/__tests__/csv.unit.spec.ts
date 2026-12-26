import { buildCsv } from "../csv"

describe("buildCsv", () => {
  it("输出 UTF-8 BOM、CRLF 行分隔并按 RFC4180 转义双引号", () => {
    const csv = buildCsv(["消息ID", "内容", "数量"], [["M1", '含"引号"与,逗号', 2], ["M2", null, undefined]])
    expect(csv.startsWith("\ufeff")).toBe(true)
    const lines = csv.slice(1).split("\r\n")
    expect(lines).toEqual([
      '"消息ID","内容","数量"',
      '"M1","含""引号""与,逗号","2"',
      '"M2","",""',
    ])
  })
})
