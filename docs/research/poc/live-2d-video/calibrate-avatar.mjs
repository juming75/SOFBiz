// 数字人主播图嘴部锚点校准/冒烟工具（Windows + 本机 Edge/Chrome，Node 22 内置 fetch/WebSocket）。
// 用法：
//   node calibrate-avatar.mjs "<直播间URL>" "<输出截图.png>"
//   EDGE_BIN="/path/to/chrome" node calibrate-avatar.mjs <url> out.png
// 校准锚点时在 URL 上加：&mx=50&my=59&msx=185&msy=105&mouthcal=A:0.9
import { spawn } from "node:child_process"
import { writeFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const EDGE = process.env.EDGE_BIN || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
const URL = process.argv[2] || "http://localhost:8000/live/LIVE-SES-9001"
const OUT = process.argv[3] || "./_cdp-shot.png"
// 可选：采样前点击的选择器（验证形象切换条等交互），如 [data-avatar-preset="host-003"]
const CLICK = process.argv[4] || process.env.CLICK_SELECTOR || ""
const PORT = 9333
const udd = mkdtempSync(join(tmpdir(), "edge-cdp-"))

const edge = spawn(EDGE, [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${udd}`,
  "--window-size=1440,1000",
  URL,
], { stdio: "ignore" })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === "page" && t.url.includes("localhost:8000"))
        || list.find((t) => t.type === "page")
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {}
    await sleep(500)
  }
  throw new Error("CDP endpoint not ready")
}

const wsUrl = await getWsUrl()
const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })

let id = 0
const pending = new Map()
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
  }
}
function send(method, params = {}) {
  const mid = ++id
  return new Promise((resolve, reject) => {
    pending.set(mid, { resolve, reject })
    ws.send(JSON.stringify({ id: mid, method, params }))
  })
}

await send("Page.enable")
await send("Runtime.enable")
await sleep(9000) // 等编译/图片解码/口型动画

// 可选交互：点击形象切换按钮等，然后等待 React 切换 + 新图片解码
let clicked = null
if (CLICK) {
  const clickRes = await send("Runtime.evaluate", {
    expression: `(() => { const el = document.querySelector(${JSON.stringify(CLICK)}); if (!el) return 'NOT_FOUND'; el.click(); return 'CLICKED'; })()`,
    returnByValue: true,
  })
  clicked = clickRes.result?.value ?? null
  console.log("CLICK:", CLICK, "=>", clicked)
  await sleep(2200)
}

const evalExpr = `(async () => {
  const sample = () => {
    const c = document.querySelector('canvas[data-avatar-engine]') || document.querySelector('canvas');
    return c ? {
      engine: c.getAttribute('data-avatar-engine'),
      state: c.getAttribute('data-state'),
      viseme: c.getAttribute('data-viseme'),
      mouthOpen: c.getAttribute('data-mouth-open'),
      lipSync: c.getAttribute('data-lip-sync'),
      w: c.width, h: c.height,
      rect: (() => { const r = c.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } })(),
    } : null;
  };
  const s1 = sample();
  await new Promise(r => setTimeout(r, 1400));
  const s2 = sample();
  const pressed = Array.from(document.querySelectorAll('[data-avatar-preset]')).map(b => ({
    id: b.getAttribute('data-avatar-preset'),
    pressed: b.getAttribute('aria-pressed'),
  }));
  return JSON.stringify({
    canvasCount: document.querySelectorAll('canvas').length,
    title: document.title,
    clicked: ${JSON.stringify(CLICK ? "yes" : "no")},
    pressed,
    s1, s2,
    avatarImgLoaded: (() => { const i = new Image(); return true; })(),
  });
})()`

const evalRes = await send("Runtime.evaluate", {
  expression: evalExpr,
  awaitPromise: true,
  returnByValue: true,
})
console.log("EVAL:", evalRes.result?.value)

const info = JSON.parse(evalRes.result.value)
const r = info.s1.rect

// 整页截图
const shot = await send("Page.captureScreenshot", { format: "png" })
writeFileSync(OUT, Buffer.from(shot.data, "base64"))
console.log("SCREENSHOT:", OUT)

// canvas 区域 3x 裁剪放大，连续两帧（间隔 700ms）
for (const i of [1, 2]) {
  const clip = await send("Page.captureScreenshot", {
    format: "png",
    clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 3 },
  })
  const zoomOut = OUT.replace(/\.png$/, `-mouth${i}.png`)
  writeFileSync(zoomOut, Buffer.from(clip.data, "base64"))
  console.log("ZOOM:", zoomOut)
  await sleep(700)
}

ws.close()
edge.kill()
process.exit(0)
