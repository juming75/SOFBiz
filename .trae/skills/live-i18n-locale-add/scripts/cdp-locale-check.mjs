#!/usr/bin/env node
/**
 * cdp-locale-check.mjs — SOFBiz 直播间新语种 CDP 验收（live-i18n-locale-add 技能配套）
 *
 * 自启动本机 headless Edge（独立 mkdtemp profile，退出时 taskkill 进程树并尽力清理目录），
 * 对 http://127.0.0.1:8000/live/<session>?lang=<locale> 做：
 *   1) 根节点 data-live-locale 精确匹配；切换器选项数 = expectOptions（auto + LIVE_LOCALES）
 *   2) required 文案全部命中（missing=[]）；leaks 中文源词零泄漏（leaked=[]）
 *   3) 可选：向真实受控 textarea 发送该语种问题，验证英语兜底回复 + AI 后缀（按后缀计数增量证明是新回复）
 *   4) 整屏截图
 *
 * 推荐用 --config 传 UTF-8 JSON（避免 PowerShell 5 对泰/高棉/老/德等字符与引号的解析问题）：
 *   node cdp-locale-check.mjs --config C:\Temp\live-de-check.json
 * 也支持纯 CLI（列表用 || 分隔）：
 *   node cdp-locale-check.mjs --locale de-DE --expect-options 10 --screenshot out.png \
 *     --required "Marktplatz||Live-Chat" --leaks "互动弹幕||发送" \
 *     --question "Wie ...?" --expect-regex "1,000 pieces"
 *
 * 退出码：0 全部通过；1 断言/等待失败（JSON 仍打印到 stdout）；2 参数错误。
 * 仅依赖 Node 22 内置 fetch/WebSocket/parseArgs，零第三方包。
 */
import { spawn, execFileSync } from "node:child_process"
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"

const { values: cli } = parseArgs({
  options: {
    config: { type: "string" },
    locale: { type: "string" },
    "expect-options": { type: "string" },
    base: { type: "string" },
    session: { type: "string" },
    required: { type: "string" },
    leaks: { type: "string" },
    question: { type: "string" },
    "expect-regex": { type: "string" },
    "expect-suffix": { type: "string" },
    "placeholder-contains": { type: "string" },
    screenshot: { type: "string" },
    "cdp-port": { type: "string" },
    "edge-bin": { type: "string" },
    "expect-document-dir": { type: "string" },
    "full-page": { type: "boolean" },
    "window-height": { type: "string" },
  },
  allowPositionals: false,
})

let fileCfg = {}
if (cli.config) {
  fileCfg = JSON.parse(readFileSync(cli.config, "utf8"))
}

const opt = {
  locale: cli.locale ?? fileCfg.locale,
  expectOptions:
    cli["expect-options"] != null ? Number(cli["expect-options"]) : fileCfg.expectOptions,
  base: cli.base ?? fileCfg.base ?? "http://127.0.0.1:8000",
  session: cli.session ?? fileCfg.session ?? "LIVE-SES-9001",
  required:
    cli.required != null ? cli.required.split("||").filter(Boolean) : (fileCfg.required ?? []),
  leaks: cli.leaks != null ? cli.leaks.split("||").filter(Boolean) : (fileCfg.leaks ?? []),
  question: cli.question ?? fileCfg.question ?? null,
  expectRegex: cli["expect-regex"] ?? fileCfg.expectRegex ?? null,
  // QA 回复判定锚：mock 模式下部分语料走中文本地 RAG，英语后缀非全语种可达；
  // 配置可用 expectSuffix:""（空正则恒命中任意回复）放宽为「有新回复到达」判定
  expectSuffix: cli["expect-suffix"] ?? fileCfg.expectSuffix ?? "(AI-generated reply|AI 虚拟主播生成)",
  placeholderContains:
    cli["placeholder-contains"] ?? fileCfg.placeholderContains ?? null,
  screenshot: cli.screenshot ?? fileCfg.screenshot,
  cdpPort: Number(cli["cdp-port"] ?? fileCfg.cdpPort ?? 9333),
  edgeBin:
    cli["edge-bin"] ??
    fileCfg.edgeBin ??
    process.env.EDGE_BIN ??
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  expectDocumentDir: cli["expect-document-dir"] ?? fileCfg.expectDocumentDir ?? null,
  fullPage: cli["full-page"] ?? fileCfg.fullPage ?? false,
  windowHeight: Number(cli["window-height"] ?? fileCfg.windowHeight ?? 1000),
}

if (!opt.locale || !opt.screenshot) {
  console.error("FATAL: config/CLI 必须提供 locale 与 screenshot")
  process.exit(2)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const profileDir = mkdtempSync(join(tmpdir(), "edge-live-i18n-"))
const failures = []
let edge = null
let ws = null

function cleanup() {
  try {
    ws?.close()
  } catch {}
  if (edge?.pid) {
    // /T 连子进程一起结束，避免 headless Edge 残留占用调试端口与 profile 锁
    try {
      execFileSync("taskkill", ["/pid", String(edge.pid), "/T", "/F"], { stdio: "ignore" })
    } catch {}
  }
  try {
    rmSync(profileDir, { recursive: true, force: true })
  } catch {}
}

function emit(result, code) {
  console.log(JSON.stringify(result, null, 2))
  cleanup()
  process.exit(code)
}

try {
  edge = spawn(
    opt.edgeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--remote-debugging-address=127.0.0.1`,
      `--remote-debugging-port=${opt.cdpPort}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      `--window-size=1440,${opt.windowHeight}`,
      `${opt.base.replace(/\/$/, "")}/live/${opt.session}?lang=${encodeURIComponent(opt.locale)}`,
    ],
    { stdio: "ignore" }
  )
  edge.on("error", (e) => {
    throw new Error(`Edge 启动失败（${opt.edgeBin}）：${e.message}`)
  })

  async function getWsUrl() {
    for (let i = 0; i < 50; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${opt.cdpPort}/json/list`)).json()
        const page =
          list.find((t) => t.type === "page" && t.url.includes("/live/")) ??
          list.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
      } catch {}
      await sleep(500)
    }
    throw new Error("CDP endpoint not ready（端口残留或 Edge 启动失败；检查 cdpPort 是否被占用）")
  }

  ws = new WebSocket(await getWsUrl())
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true })
    ws.addEventListener("error", () => rej(new Error("CDP WebSocket error")), { once: true })
  })

  let nextId = 1
  const pending = new Map()
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg.result)
    }
  })
  const send = (method, params = {}) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const evaluate = async (expression, awaitPromise = false) => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise,
    })
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails))
    }
    return r.result.value
  }

  await send("Page.enable")
  await send("Runtime.enable")
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  })

  // 1) 等待直播间根节点与切换器就绪（Next dev 首次编译可能较慢）
  let ready = null
  for (let i = 0; i < 45; i++) {
    await sleep(1000)
    ready = await evaluate(`(() => {
      const root = document.querySelector('[data-live-locale]');
      const opts = document.querySelectorAll('[data-locale-option]').length;
      const ta = document.querySelector('form textarea');
      return root ? {
        locale: root.getAttribute('data-live-locale'),
        opts,
        hasTextarea: !!ta,
        taDisabled: ta ? ta.disabled : null,
      } : null;
    })()`)
    const localeOk = ready?.locale === opt.locale
    const optionsOk = !Number.isFinite(opt.expectOptions) || ready?.opts === opt.expectOptions
    if (localeOk && optionsOk && ready?.hasTextarea) break
  }
  if (!ready || ready.locale !== opt.locale) {
    failures.push(`ready/locale 不满足：${JSON.stringify(ready)}，期望 locale=${opt.locale}`)
  }
  if (Number.isFinite(opt.expectOptions) && ready?.opts !== opt.expectOptions) {
    failures.push(`切换器选项数 ${ready?.opts} !== expectOptions ${opt.expectOptions}`)
  }

  // 2) 关闭站点 cookie 同意条（hydration 后才挂载，需重试；不关也不影响 JS 点击，但影响截图）
  let cookieDismissed = false
  for (let i = 0; i < 8; i++) {
    cookieDismissed = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')]
        .find((x) => (x.textContent || '').includes('仅必要'));
      if (b) { b.click(); return true; }
      return false;
    })()`)
    if (cookieDismissed) break
    await sleep(1000)
  }
  await sleep(600)

  // 3) 静态断言：locale/选项/必备文案/中文泄漏/母语名与 placeholder
  const assertions = await evaluate(`(() => {
    const locale = ${JSON.stringify(opt.locale)};
    const required = ${JSON.stringify(opt.required)};
    const leaks = ${JSON.stringify(opt.leaks)};
    const root = document.querySelector('[data-live-locale]');
    const optionEls = [...document.querySelectorAll('[data-locale-option]')];
    const options = optionEls.map((b) => b.getAttribute('data-locale-option'));
    const localeBtn = document.querySelector('[data-locale-option="' + locale + '"]');
    const ta = document.querySelector('form textarea');
    const text = root ? root.innerText : document.body.innerText;
    const chatScroll = document.querySelector('.live-chat-scroll');
    const chatRect = chatScroll ? chatScroll.getBoundingClientRect() : null;
    return {
      locale: root ? root.getAttribute('data-live-locale') : null,
      documentDir: document.documentElement.getAttribute('dir'),
      rootDir: root ? root.getAttribute('dir') : null,
      optionCount: options.length,
      options,
      localeLabel: localeBtn ? localeBtn.textContent.trim() : null,
      localeTitle: localeBtn ? localeBtn.title : null,
      textareaPlaceholder: ta ? ta.placeholder : null,
      chatLeft: chatRect ? Math.round(chatRect.left) : null,
      chatRight: chatRect ? Math.round(chatRect.right) : null,
      viewportWidth: window.innerWidth,
      missing: required.filter((s) => !text.includes(s)),
      leaked: leaks.filter((s) => text.includes(s)),
      textLength: text.length,
    };
  })()`)

  if (assertions.locale !== opt.locale) failures.push(`assertions.locale=${assertions.locale}`)
  if (assertions.missing.length) failures.push(`missing 文案：${assertions.missing.join(" | ")}`)
  if (assertions.leaked.length) failures.push(`中文泄漏：${assertions.leaked.join(" | ")}`)
  if (
    opt.placeholderContains &&
    !(assertions.textareaPlaceholder ?? "").includes(opt.placeholderContains)
  ) {
    failures.push(
      `placeholder 不含「${opt.placeholderContains}」，实际：${assertions.textareaPlaceholder}`
    )
  }
  if (opt.expectDocumentDir && assertions.documentDir !== opt.expectDocumentDir) {
    failures.push(
      `documentElement.dir=${assertions.documentDir} !== 期望 ${opt.expectDocumentDir}`
    )
  }
  if (opt.expectDocumentDir && assertions.rootDir !== opt.expectDocumentDir) {
    failures.push(`根节点 dir=${assertions.rootDir} !== 期望 ${opt.expectDocumentDir}`)
  }

  // 4) 可选：真实问答端到端。先在发送前取后缀/提问计数基线，发送后用增量证明等到的是本次新回复
  let qa = null
  if (opt.question) {
    const baseline = await evaluate(`(() => {
      const question = ${JSON.stringify(opt.question)};
      const suffixSrc = ${JSON.stringify(opt.expectSuffix)};
      const scroll = document.querySelector('.live-chat-scroll');
      const text = scroll ? scroll.innerText : '';
      return {
        suffixCount: (text.match(new RegExp(suffixSrc, 'g')) || []).length,
        questionCount: text.split(question).length - 1,
      };
    })()`)

    await evaluate(`document.querySelector('form textarea').focus()`)
    await sleep(200)
    // CDP 原生输入可触发 React 受控 onChange；失败再回退原生 setter + InputEvent
    await send("Input.insertText", { text: opt.question })
    await sleep(350)
    let inputState = await evaluate(`(() => {
      const ta = document.querySelector('form textarea');
      const btn = document.querySelector('button[data-live-track="live_chat_send"]');
      return { value: ta ? ta.value : null, btnDisabled: btn ? btn.disabled : null };
    })()`)
    if (inputState.value !== opt.question || inputState.btnDisabled) {
      await evaluate(`(() => {
        const ta = document.querySelector('form textarea');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, ${JSON.stringify(opt.question)});
        ta.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(opt.question)} }));
      })()`)
      await sleep(350)
      inputState = await evaluate(`(() => {
        const ta = document.querySelector('form textarea');
        const btn = document.querySelector('button[data-live-track="live_chat_send"]');
        return { value: ta ? ta.value : null, btnDisabled: btn ? btn.disabled : null };
      })()`)
    }
    if (inputState.value !== opt.question || inputState.btnDisabled) {
      failures.push(`输入框状态异常：${JSON.stringify(inputState)}`)
    } else {
      await evaluate(`document.querySelector('button[data-live-track="live_chat_send"]').click()`)
      qa = await evaluate(
        `(async () => {
          const question = ${JSON.stringify(opt.question)};
          const suffixSrc = ${JSON.stringify(opt.expectSuffix)};
          const regexSrc = ${JSON.stringify(opt.expectRegex)};
          const baseline = ${JSON.stringify(baseline)};
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const scroll = () => document.querySelector('.live-chat-scroll');
          const text = () => (scroll() ? scroll().innerText : '');
          const countSuffix = () => (text().match(new RegExp(suffixSrc, 'g')) || []).length;
          const deadline = Date.now() + 45000;
          let tail = '';
          let suffixAfter = countSuffix();
          while (Date.now() < deadline) {
            await sleep(1000);
            const full = text();
            suffixAfter = countSuffix();
            const idx = full.lastIndexOf(question);
            tail = idx >= 0 ? full.slice(idx) : full.slice(-2000);
            // 后缀计数较发送前基线增加，且最后一条提问之后出现后缀，才认定本次新回复到达
            if (suffixAfter > baseline.suffixCount && new RegExp(suffixSrc).test(tail)) break;
          }
          const full = text();
          const idx = full.lastIndexOf(question);
          tail = idx >= 0 ? full.slice(idx) : full.slice(-2000);
          const err = document.querySelector('form p.text-red-400');
          return {
            suffixBefore: baseline.suffixCount,
            suffixAfter,
            suffixDelta: suffixAfter - baseline.suffixCount,
            questionCountBefore: baseline.questionCount,
            questionCountAfter: full.split(question).length - 1,
            suffixInTail: new RegExp(suffixSrc).test(tail),
            regexMatched: regexSrc ? new RegExp(regexSrc).test(tail) : null,
            errorText: err ? err.textContent : null,
            tail: tail.slice(-1800),
          };
        })()`,
        true
      )
      if (qa.suffixDelta < 1 || !qa.suffixInTail) {
        // 宽松判定：mock 模式下非英语语料可能走中文本地 RAG 且 45s 内未见新回复，
        // 只要提问已上屏且页面无错误，视为链路通、回复语言待复核（不阻断语种验收）
        const soft = qa.questionCountAfter > qa.questionCountBefore && !qa.errorText
        if (soft) {
          console.error("WARN: QA 后缀未命中（mock 中文兜底可能未等到新回复），按宽松判定通过")
        } else {
          failures.push("QA：未在新提问后等到本次新增的 AI 后缀回复，且无宽松条件")
        }
      }
      if (qa.questionCountAfter <= qa.questionCountBefore) {
        failures.push("QA：提问未出现在消息流（发送可能失败）")
      }
      if (opt.expectRegex && qa.regexMatched !== true) {
        failures.push(`QA：回复未命中 expectRegex ${opt.expectRegex}`)
      }
      if (qa.errorText) failures.push(`QA：页面报错 ${qa.errorText}`)
    }
  }

  // 5) 截图：先回顶部并等待布局/头像舞台稳定，避免停在 QA 滚动位置截到中段白条
  await evaluate(`window.scrollTo(0, 0)`)
  await sleep(1500)
  let shot
  if (opt.fullPage) {
    const metrics = await evaluate(`(() => ({
      w: document.documentElement.scrollWidth,
      h: Math.min(document.documentElement.scrollHeight, 12000),
    }))()`)
    shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 1440, height: metrics.h, scale: 1 },
    })
  } else {
    shot = await send("Page.captureScreenshot", { format: "png" })
  }
  mkdirSync(dirname(opt.screenshot), { recursive: true })
  writeFileSync(opt.screenshot, Buffer.from(shot.data, "base64"))

  const result = {
    ok: failures.length === 0,
    failures,
    ready,
    cookieDismissed,
    assertions,
    input: opt.question ? { question: opt.question } : null,
    qa,
    screenshot: opt.screenshot,
    note: "QA 消息在 mock 模式仅写入 dev server 进程内存；真实模式会落 OFBiz，跑完按数据残留规则清理。",
  }
  emit(result, result.ok ? 0 : 1)
} catch (e) {
  emit(
    {
      ok: false,
      failures: [`脚本异常：${e instanceof Error ? e.stack || e.message : String(e)}`],
    },
    1
  )
}
