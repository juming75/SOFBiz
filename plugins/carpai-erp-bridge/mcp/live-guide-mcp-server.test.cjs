/* eslint-disable */
/**
 * 自研直播导购 MCP Server 单元回归（node --test）。
 * 覆盖：initialize 协议版本与会话头、notifications/initialized 202、tools/list、
 *      tools/call 价格/库存/券/极限词清洗/未知工具、Bearer 鉴权 fail-closed。
 */
const test = require("node:test")
const assert = require("node:assert/strict")
const path = require("node:path")
const { spawn } = require("node:child_process")

const { createServer, TOOL_NAME, PROTOCOL_VERSION } = require("./live-guide-mcp-server.cjs")

const FACTS = {
  products: [
    { productId: "CTN-001", productName: "纸箱 400x300x250", livePrice: "2.35", stockRemaining: 880 },
    { productId: "STL-001", productName: "钢板 12mm", livePrice: "3.95", stockRemaining: 4140 },
    { productId: "CBL-001", productName: "电缆 3x2.5", livePrice: "58.00", stockRemaining: 465 },
  ],
  cues: [
    {
      cueType: "COUPON",
      actionPayload: JSON.stringify({ couponCode: "LIVE9001", thresholdAmount: 5000, discountAmount: 200 }),
    },
  ],
}

async function startServer() {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address()
  return { server, base: `http://127.0.0.1:${port}` }
}

async function rpc(base, body, headers = {}) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, session: response.headers.get("mcp-session-id"), json: text ? JSON.parse(text) : null }
}

test("MCP initialize 返回协议版本并下发会话", async () => {
  const { server, base } = await startServer()
  try {
    const res = await rpc(base, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "test", version: "0" } },
    })
    assert.equal(res.status, 200)
    assert.equal(res.json.result.protocolVersion, PROTOCOL_VERSION)
    assert.equal(res.json.result.serverInfo.name, "sofbiz-live-guide-mcp")
    assert.ok(res.session && res.session.length >= 8)
  } finally {
    server.close()
  }
})

test("notifications/initialized 返回 202 且不产生响应体", async () => {
  const { server, base } = await startServer()
  try {
    const init = await rpc(base, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
    const res = await rpc(
      base,
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      { "mcp-session-id": init.session }
    )
    assert.equal(res.status, 202)
    assert.equal(res.json, null)
  } finally {
    server.close()
  }
})

test("tools/list 暴露 live_guide_reply", async () => {
  const { server, base } = await startServer()
  try {
    const res = await rpc(base, { jsonrpc: "2.0", id: 2, method: "tools/list" })
    assert.equal(res.status, 200)
    const tools = res.json.result.tools
    assert.equal(tools.length, 1)
    assert.equal(tools[0].name, TOOL_NAME)
    assert.deepEqual(tools[0].inputSchema.required, ["question"])
  } finally {
    server.close()
  }
})

test("tools/call 价格问答只使用传入事实并返回 productId", async () => {
  const { server, base } = await startServer()
  try {
    const res = await rpc(base, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: TOOL_NAME, arguments: { sessionId: "LIVE-SES-T", question: "CTN-001 多少钱", context: FACTS } },
    })
    assert.equal(res.status, 200)
    const result = res.json.result
    assert.equal(result.productId, "CTN-001")
    assert.match(result.content[0].text, /2\.35/)
    assert.doesNotMatch(result.content[0].text, /3\.95|58\.00/)
    assert.equal(result.structuredContent.provider, "sofbiz-live-guide-mcp")
  } finally {
    server.close()
  }
})

test("tools/call 库存与优惠券问答命中本场事实", async () => {
  const { server, base } = await startServer()
  try {
    const stock = await rpc(base, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: TOOL_NAME, arguments: { question: "STL-001 库存还剩多少", context: FACTS } },
    })
    assert.match(stock.json.result.content[0].text, /4140/)

    const coupon = await rpc(base, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: TOOL_NAME, arguments: { question: "有什么券", context: FACTS } },
    })
    const text = coupon.json.result.content[0].text
    assert.match(text, /LIVE9001/)
    assert.doesNotMatch(text, /LIVE8888|LIVE0000/)
  } finally {
    server.close()
  }
})

test("tools/call 清洗极限词且未知工具返回 -32602", async () => {
  const { server, base } = await startServer()
  try {
    const res = await rpc(base, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: TOOL_NAME,
        arguments: { question: "CTN-001 是不是全网第一最先进国家级顶级100%最好", context: FACTS },
      },
    })
    const text = res.json.result.content[0].text
    for (const word of ["第一", "最先进", "国家级", "顶级", "100%", "最好"]) {
      assert.ok(!text.includes(word), `应答不应包含极限词: ${word}`)
    }

    const unknown = await rpc(base, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    })
    assert.equal(unknown.json.error.code, -32602)
  } finally {
    server.close()
  }
})

test("设置 CARPAI_MCP_API_KEY 后缺 Bearer 返回 401", async () => {
  const port = 19000 + Math.floor(Math.random() * 500)
  const child = spawn(process.execPath, [path.join(__dirname, "live-guide-mcp-server.cjs")], {
    env: { ...process.env, CARPAI_MCP_PORT: String(port), CARPAI_MCP_API_KEY: "test-key" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("MCP server 启动超时")), 8000)
      child.stdout.on("data", (chunk) => {
        if (String(chunk).includes("listening")) {
          clearTimeout(timer)
          resolve()
        }
      })
      child.on("exit", (code) => reject(new Error(`MCP server 提前退出: ${code}`)))
    })
    const base = `http://127.0.0.1:${port}`
    const denied = await rpc(base, { jsonrpc: "2.0", id: 1, method: "ping" })
    assert.equal(denied.status, 401)

    const allowed = await rpc(base, { jsonrpc: "2.0", id: 2, method: "ping" }, { Authorization: "Bearer test-key" })
    assert.equal(allowed.status, 200)
  } finally {
    child.kill()
  }
})
