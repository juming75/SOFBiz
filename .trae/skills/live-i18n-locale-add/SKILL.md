---
name: live-i18n-locale-add
description: Add a viewer language to SOFBiz live i18n — locale registry, full-key dictionary, CUE/product/message translations, suffix/TTS/agent wiring, tsc and CDP evidence. Use when 用户要求直播间新增/扩展语种、推进下一语种或添加某语言（德/缅/阿等）. Not for 数字人视频返工（用 live-avatar-rework）或后端契约改动.
---

# 直播间新语种扩展（live i18n locale slice）

把「新增一个直播间观众端语种」做成固定闭环：**确认语种 → 注册 locale → 全量字典 → 稳定 ID 演示译文 → 后缀正则 → TTS 白名单 → Agent 意图词 → tsc → CDP 断言截图 → 方案文档回写 → 清理**。

已落地语种以 `locale.ts` 的 `LIVE_LOCALES` 为唯一权威（2026-12-30 第九轮后为 21 语：zh-CN/en-US/fr-FR/ru-RU/vi-VN/th-TH/km-KH/lo-LA/de-DE/my-MM/ar/sw/kk/ky/tg/tk/uz/az/mn/hy/fa；`ar` 为裸语言码且是首个 RTL 语种，`fa` 为第二个 RTL 语种（`LIVE_RTL_LOCALES=["ar","fa"]`，复用 ar 的 dir 同步套件与 CDP `expectDocumentDir:"rtl"` 断言），`sw` 为裸语言码且是首个拉丁字母非洲语种，`kk/ky/tg/tk/uz` 五个中亚裸码按现网主力文字 kk/ky/tg 西里尔、tk/uz 拉丁，`az` 拉丁、`mn` 西里尔、`hy` 自有字母、`fa` RTL 波斯语）。CDP 配置注意：`locale` 字段必须用**裸码**（根节点 `data-live-locale` 存裸码）；`expectOptions = auto + 21 = 22`；语言切换器标签不在 innerText 不能进 `required`；共享 CDP 端口下勿并发跑多个 locale。本技能只服务 `medusa/apps/storefront` 直播域的零依赖自建 i18n，不引入 next-intl/i18next。

## 0. 先确认目标语种，不要猜

- 用户已点名语种 → 直接做（先 `AskUserQuestion` 仅在仍有歧义时）。
- 用户只说「继续推进下一语种」→ **必须先问**：该仓库没有冻结的语种顺序，方案文档 `docs/research/live-avatar-multilingual-plan.md` §5.2/§12 把后续语种列为按客户订单排期。用 `AskUserQuestion` 给 2–4 个候选并把推荐项放第一、label 加「(推荐)」，选项要带工程风险说明：
  - 拉丁/西里尔字母 + 空格分词语种（如 de-DE）路径最顺，复用本技能全套件。
  - `my-MM` 曾在 2026-12-28 被明确暂缓（缅甸文 shaping/无空格分词/字体）；**2026-12-29 用户显式指令「继续推进缅甸语」后已落地（§17）**。规则不变：不要替用户翻转暂缓决定，但用户点名时直接做，并按 §6 做 shaping/豆腐块目检（本轮 Windows Myanmar Text + headless Edge 通过，无空格长词换行仍需更多真实内容目检）。
  - `ar` 已于 2026-12-29 第六轮落地（§18）：裸码 `ar` + `LIVE_RTL_LOCALES/isRtlLiveLocale`，Provider 同步 `<html dir>`（卸载还原），房间根节点 SSR 直出 `dir`。后续再做 RTL 语种（如 he）复用同一套件；`/live` 广场/回放/切片页已于 2026-12-30 补验收并接入 `lib/live/i18n/live-dir-sync.tsx` 的 `LiveDirSync`（仅同步 `<html>` lang/dir，不做字典翻译）；物理方向类与图标未迁移逻辑属性。验收 dir 前先确认 SSR HTML 无 `LiveServiceUnavailable`（:8000 可能以 `OFBIZ_LIVE_MOCK=false` 运行而 OFBiz 未启动，页面落错误态），且须等 hydration 后读 dir（SSR 阶段 html 无 dir 属性）。
  - 中亚五语 kk/ky/tg/tk/uz 已于 2026-12-30 第八轮落地（§20）：按现网主力文字 kk/ky/tg 西里尔、tk/uz 拉丁，五个裸码一次切片；哈语拉丁化改革与 uz 双文字并存是长期策略待决策项，若客户点名第二套文字体系再开增量切片。
  - 剩余小语种 az/mn/hy/fa 已于 2026-12-30 第九轮落地（§21）：az 拉丁、mn 西里尔、hy 自有字母、**fa 为第二个 RTL 语种**（入 `LIVE_RTL_LOCALES`，复用 ar 的 dir 同步套件，CDP 断言 `expectDocumentDir:"rtl"`）。写西里尔语字典/内容时严禁词内混入拉丁字母（写完跑「拉丁-西里尔相邻」正则扫描验证）。
  - 日/韩按 §5 明确**不做**，除非用户出示真实客户订单驱动。
- 动手前读方案文档最新一章（当前 §21）与 `locale.ts`、`dictionaries.ts`、一个最近语种字典（如 `locales/fa.ts`、`locales/az.ts`、`locales/ar.ts` 或 `locales/uz.ts`）作为复制模板。

## 1. 固定触点地图（7 个代码/配置文件，缺一 tsc 或运行时会暴露）

所有路径相对 `medusa/apps/storefront/src/`。

| # | 文件 | 必改内容 |
| --- | --- | --- |
| 1 | `lib/live/i18n/locale.ts` | `LiveLocale` 联合类型加 `"xx-XX"`；`LIVE_LOCALES` 数组追加；`parseLiveLocale` 的 `prefixMap` 加两字母前缀（含国家码误用，如 `kh→km-KH`、`la→lo-LA`、`de→de-DE` 自动覆盖 de-AT/de-CH）；`LIVE_LOCALE_SHORT_LABELS`（如 `DE`）与 `LIVE_LOCALE_NATIVE_NAMES`（如 `Deutsch`）两个 `Record<LiveLocale,string>` 必须补全，TS 会强制；顶部注册注释更新语种数与日期 |
| 2 | `lib/live/i18n/locales/<locale>.ts` | 新建 `export const xxDict: Record<LiveI18nKey, string>`。`LiveI18nKey = keyof typeof enDict`（在 `dictionaries.ts`），以 **tsc 报缺键为准**（de 轮为 97 key，不要照抄旧数字）。插值占位 `{n}/{name}/{id}/{views}/{peak}/{code}` 必须原样保留 |
| 3 | `lib/live/i18n/dictionaries.ts` | `import { xxDict } from "./locales/<locale>"` 并在 `dictionaries: Record<LiveLocale, Record<LiveI18nKey,string>>` 注册 |
| 4 | `lib/live/i18n/content.ts`（或语种簇文件如 `content-sea.ts`） | 三个 `Partial<Record<LiveLocale, TextMap>>` 按稳定 ID 补译文：`CUE_TEXT` 的 `LIVE-CUE-9001..9004`（4 条）、`PRODUCT_NAME_TEXT` 的 `CTN-001/STL-001/CBL-001`（3 个）、`MESSAGE_TEXT` 的 `LIVE-MSG-9001..9005`（5 条，含两条合规 AI 回复与系统券消息）。新语种若建独立 content 文件，记得在 `content.ts` import 并 `...SPREAD` 进三个 map |
| 5 | `lib/live/speech-player.ts` | 加 `AI_SUFFIX_XX_RE`（匹配第 4 步历史弹幕里的本地语 AI 披露后缀，兼容中英文括号与大小写），并接入 `normalize()` 的 `.replace(...)` 链，否则朗读会读出括号里的披露后缀 |
| 6 | `app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 加 locale；`normalizeTtsLang` 的 `prefixMap` 加前缀；更新顶部契约注释。上游 Piper 当前仅 zh_CN 音色，非中文实际走浏览器 SpeechSynthesis，白名单只做归一化与未来路由 |
| 7 | `lib/live/agent/local-en-provider.ts` | 给英语确定性兜底 Agent 加该语种的**意图/品类关键词**（见 §3）。回复文案保持英语不变；`lib/live/agent/index.ts` 的 `nonChinese = input.locale !== "zh-CN"` 会自动把新 locale 路由进 `localEnglishReply`，一般不用改 |

通常**不需要**改组件：语言切换器由 `LIVE_LOCALES` 动态渲染，根节点自动输出 `data-live-locale`；`speech-player` 的 `pickBrowserVoice` 直接用 locale 做 BCP-47 前缀匹配。改完用全局搜索旧语种码（如 `lo-LA|km-KH`）确认没有遗漏的硬编码列表。

## 2. 字典与翻译规则（红线）

- 以 `enDict` 的 key 顺序逐条翻译；UI 风格参考同语族最近语种（拉丁语参考 fr/de，西里尔参考 ru，东南亚参考 vi/th/km/lo）。
- **不译/保护结构**：型号 `CTN-001/STL-001/CBL-001`、牌号 `Q235B`、楞型 `A/B flute`（可译 flute 通名但保留 A/B 字母）、单位 `mm/kg/m/Stück`、金额数字与 `CNY`、占位符 `{...}`、品牌 `CarpAI/Xiao C`（或沿用目标语既有音译，如俄语 Сяо C）。
- 数字格式可按目标语习惯（de 用逗号小数 `2,35`、千分位点 `1.000`），但数值本身不得改变。
- 所有译文（含 de 这种人工核对过术语的）在文档与汇报中统一标注：**机器初翻（可加「术语人工核对」），待母语及工业品业务审核**；审核前不得对客户宣称专业翻译完成。记录口吻决策（如 de 用 `du` 还是 `Sie`）为待母语定夺项。
- 零新增 npm 依赖；只动 storefront 前端 + mock 演示链路与 docs；**不改** OFBiz/Medusa 后端契约、错误码、实体、REST。
- 不主动 `git add`/commit：该仓库工作区常有大量并行改动，`i18n/` 目录或 agent 文件可能整体仍是未跟踪 `??`。用户明确要求提交时，只暂存本次语种切片文件，禁止 `git add -A`。

## 3. Agent 关键词加法（只加「听懂问题」的词，不做本地语生成）

`local-en-provider.ts` 的规则顺序固定：型号最高优先级（`findProduct` 内 explicit productId）→ 品类词族 → 问候 → 券 → 发货/库存（内含 steel/cable/carton 三个分支正则）→ MOQ/定制 → 价格 → 规格兜底 → 通用兜底。

- 三族品类数组各加目标语词：纸箱（参照 de：`karton/wellpappe/faltkarton/schachtel/verpackung/welle`）、钢板（`stahl/stahlblech/blech/warmgewalzt`）、电缆（`kabel/kupfer/leitung/draht`）。
- 五个意图正则各加目标语词：问候、券/优惠、发货/库存/到货、MOQ/起订量/定制/印刷、价格/报价。
- 发货分支内的 `/steel|.../`、`/cable|.../`、`/carton|.../` 三个内联正则也要同步加品类词（否则 `findProduct` 因 state 缺商品返回 null 时分支内识别失效）。
- 匹配前 `q = question.toLowerCase()`：关键词一律小写；变音/带调字符直接写原字符（如 `verfügbar` 同时加无变音 `verfuegbar`；泰/高棉/老/西里尔/阿拉伯文不要依赖 `\b`，用非锚定子串）。
- **回复文本一个字都不要翻译**：非中文 locale 的自由问答在阶段 2 契约 `live_guide_reply(locale)` 前统一英语兜底，运行时新回复由 `agent/index.ts` 统一追加英语后缀 `(AI-generated reply)`。

## 4. 质量门禁

### 4.1 tsc（必须 0）

PowerShell 5（用 `;` 不用 `&&`），Node 路径前缀按本机实际安装：

```powershell
$env:PATH = "D:\studying\Carpfamily\tools\node-v22.23.5-win-x64;$env:PATH"
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
"TSC_EXIT=$LASTEXITCODE"
```

cwd = `D:\studying\Carpfamily\SOFBiz\medusa\apps\storefront`。必须看到 `TSC_EXIT=0`；缺 key/Record 漏项会在这里暴露，逐个补齐。

### 4.2 CDP 实机验收（必须拿运行时证据，不能只靠 tsc）

优先使用本技能自带脚本 [scripts/cdp-locale-check.mjs](scripts/cdp-locale-check.mjs)：零依赖（Node 22 内置 fetch/WebSocket/parseArgs），**自启动本机 headless Edge**（独立 mkdtemp profile，结束自动 taskkill 进程树并清理），完成 locale/选项数/必备文案/中文泄漏断言、可选的真实问答 E2E、整屏截图，输出 JSON 并以退出码表达成败（0 全过 / 1 有失败）。

推荐用 **UTF-8 JSON 配置文件**（Write 到 `%TEMP%`，避免 PowerShell 5 对泰/高棉/老/德等字符与长引号串的解析问题），配置字段：

```json
{
  "locale": "de-DE",
  "expectOptions": 10,
  "base": "http://127.0.0.1:8000",
  "session": "LIVE-SES-9001",
  "required": ["Marktplatz", "Live-Chat", "Senden"],
  "leaks": ["互动弹幕", "讲解脚本", "加入购物车"],
  "placeholderContains": "Frag den KI-Host",
  "question": "Wie hoch ist die Mindestbestellmenge für CTN-001?",
  "expectRegex": "single pieces are available for samples",
  "expectSuffix": "\\(AI-generated reply\\)",
  "screenshot": "D:\\studying\\Carpfamily\\SOFBiz\\docs\\research\\poc\\live-2d-video\\live-i18n-de-DE-YYYYMMDD.png",
  "cdpPort": 9333
}
```

运行（Shell 工具前台调用，timeout 给 180000ms 以上；脚本内部最长等待约 90s）：

```powershell
$env:PATH = "D:\studying\Carpfamily\tools\node-v22.23.5-win-x64;$env:PATH"
node "D:\studying\Carpfamily\SOFBiz\.trae\skills\live-i18n-locale-add\scripts\cdp-locale-check.mjs" --config "C:\Users\巨明\AppData\Local\Temp\live-<locale>-check.json"
"CDP_EXIT=$LASTEXITCODE"
```

可选字段：`expectDocumentDir`（RTL 语种传 `"rtl"`，断言 `<html>` 与 `[data-live-locale]` 根节点的 dir，并输出 `chatLeft/chatRight` 镜像证据）、`fullPage`（布尔，全页 clip 截图）、`windowHeight`（默认 1000，全页时建议 1600）。

也可用纯 CLI（列表用 `||` 分隔），但含非 ASCII 或空格长串时优先 config。

**前置检查**：`Invoke-WebRequest "http://127.0.0.1:8000/live/LIVE-SES-9001?lang=<locale>" -UseBasicParsing -TimeoutSec 20` 应 200；若 8000 无监听，在 storefront 目录后台启动 mock dev server（`$env:OFBIZ_LIVE_MOCK="true"; $env:NEXT_PUBLIC_LIVE_MOCK="true"; npm.cmd run dev -- -p 8000`，用 Shell `run_in_background`），等端口 LISTENING 且首次编译完成。若 8000 已被既有共享 dev server 占用（查 `Get-CimInstance Win32_Process` 与命令行），**复用，不要盲目杀 PID**。

**通过标准（全部满足）**：

- 退出码 0，JSON `ok=true`、`failures=[]`；`assertions.locale === "<locale>"`。
- `optionCount === expectOptions`（= `LIVE_LOCALES.length + 1`，auto 一项；de 轮 9 语时为 10），`options` 数组末尾是新 locale；`localeLabel/localeTitle` 正确（如 `DE/Deutsch`）。
- `missing=[]`（required 至少覆盖：广场/聊天/发送、一条 CUE 特征词、一条商品名、一条历史弹幕提问或其 AI 后缀、券、加购、脚本标题，约 10 条；注意 textarea 的 **placeholder 不在 innerText**，用独立的 `placeholderContains` 字段断言，不要放进 required）。
- `leaked=[]`（选 8–10 个本轮已翻译的中文源 UI 词，如 互动弹幕/向 AI 主播提问/讲解脚本/加入购物车/直播购物袋/本场切片/观看回放/主播形象选择/直播语言；只在 `[data-live-locale]` 根节点 innerText 内检查，根外的全局导航/页脚/cookie 条不算泄漏）。
- 配了 `question` 时：`qa.suffixDelta >= 1`（发送前后英语后缀计数必须有增量，证明等到的是本次新回复而非历史消息）、`qa.suffixInTail=true`、`questionCountAfter > questionCountBefore`（证明真实发送并回显）、`regexMatched=true`（该语种问题确实路由进预期英语分支）、`errorText=null`。若该场次内存中已有同后缀历史，增量判定仍有效。
- 用 Read 打开截图目检：切换器新语种按钮在列、主区域无豆腐块/明显排版溢出；截图前脚本会重试关闭「仅必要」cookie 条。
- 官方证据截图命名 `docs/research/poc/live-2d-video/live-i18n-<locale>-YYYYMMDD.png`（与 vi/th/km/lo/de 惯例一致）；技能脚本自测产物放 `%TEMP%` 并在跑完删除。

**数据残留**：先查 8089（OFBiz）/9000（Medusa）是否监听——都没有而页面有完整 LIVE-SES-9001 数据时，:8000 是 mock 模式，QA 消息只进 dev server 进程内存（重启即净），在文档与汇报中如实写明。真实模式（8089 在线）会经 server action 落 OFBiz，按当时冒烟脚本的清理规则处理测试消息，不得伪造清理结果。

## 5. 文档回写与收尾

1. 在 `docs/research/live-avatar-multilingual-plan.md` 末尾（附录 A 之前）追加新一轮章节（沿用 §15/§16 结构）：需求与 AskUserQuestion 决策、沿用约束、翻译口径与待审核声明、变更文件表、tsc/CDP 证据（真实数字与关键英语回复原文）、截图相对链接、数据残留说明、边界与剩余路线图。
2. 同步文档中的「当前状态」位置：L91 附近的已注册语种计数行、§5.1 国家矩阵对应行（标 ✅ 与章节号）、§5.2 分层表行（📋→✅）、§12.1 待决策项。**历史章节（如 §15.x 里「de 仍在路线图」的当时表述）不要回改**，新状态写新章节。
3. 用 DeleteFile 删除 `%TEMP%` 临时 config/探针/自测截图（技能自带脚本保留在 `.trae/skills/` 内，不属于临时文件）。
4. 可在项目记忆的语种台账行追加本轮 locale、证据与关键坑；不存密钥/原始日志。
5. 最终中文汇报：语种与文件链接（代码用 `file:///` 绝对链接、截图/报告用 `computer:///`）、tsc 与 CDP 真实结果、待母语审核边界、mock/真实数据残留、未提交 git 状态、下一候选语种。

## 6. 复杂语种预警（超出普通切片时升级为独立任务）

- **阿拉伯语 `ar`（已落地，§18）/ 后续 RTL 语种**：RTL 不只是字典——`dir="rtl"` 挂载点用 `locale.ts` 的 `LIVE_RTL_LOCALES/isRtlLiveLocale`（Provider effect 同步 `document.documentElement` 并在卸载还原，房间根节点 SSR 直出 `dir/lang`）；CDP 配置加 `"expectDocumentDir": "rtl"`（脚本同时断言 html 与根节点 dir，输出 `chatLeft/chatRight` 可量化侧栏镜像），必要时 `"fullPage": true, "windowHeight": 1600` 拍全页。仍需人工评估：flex/物理类镜像死角、阿拉伯字体 shaping、阿拉伯-印度数字格式、字幕方向、方向性图标翻转、形象着装文化适配；全页 clip 中 `h-screen` 嵌套产生的白色横带是既有截图伪影（LTR 对照可复现），不要误判为 RTL 回归。
- **缅甸语 `my-MM`**：Myanmar 字体、复杂 shaping、无空格词边界换行（`Intl.Segmenter` 支持度需实测，不足要接分词），CDP 截图必须目检无豆腐块/断行错误。
- **中亚国语**：先确认西里尔还是拉丁字母（kk/ky/tg 以西里尔为主，uz 拉丁/西里尔并存），复用 ru 或 de 的分词假设但字典独立。
- 任何需要改公共音轨策略、TTS 供应商接入、`live_guide_reply(locale)` 契约、OFBiz 实体/错误码的需求，**超出本技能范围**，应另开后端/契约切片并走 ofbiz-contract-check。

## 7. 排障速查（均为本仓库实测）

- `TSC_EXIT` 非 0：99% 是新字典缺 key 或两个 Record 漏语种；按报错逐键补，不要用 `as any` 绕过类型。
- CDP `CDP endpoint not ready`：多为上次 headless Edge 残留占用 9333。脚本用独立 mkdtemp profile 且退出 taskkill /T；手动排查用 `netstat -ano | findstr :9333`（无 LISTENING 即正常，TIME_WAIT 等几秒），只按 CommandLine 匹配 `edge-live-i18n-`/`edge-cdp-` 清理临时 Edge，**不要杀用户正常 Edge**。
- React 受控 textarea 用原生 setter + `input` 事件在部分版本不生效（按钮仍 disabled）：脚本已优先用 CDP `Input.insertText`（先 `focus()`），原生 setter + `InputEvent` 仅作回退；不要用 `el.value=...` 后直接 click。
- cookie 同意条（`GrowthConsentBanner`）在 hydration 后才挂载，立即查找会得到 null：脚本内置 8 次重试；它不遮挡 JS 发送，但会影响首屏截图。
- 刚改完文件就跑 CDP 可能撞上 Next 热更新重编译（`Execution context was destroyed`、元素短暂缺失）：先 HTTP 200 探活或在脚本 ready 循环中等齐根节点/选项/textarea；必要时重跑一次。
- PowerShell 5 无 BOM 的 UTF-8 `.ps1` 含中文会按 GBK 误解析：不要把含非 ASCII 的长逻辑写成临时 `.ps1`；用 Write 工具落 UTF-8 JSON config 给 Node 脚本，或直接在 Shell 命令行传参。
- 终端默认 Node 版本若过旧（无全局 WebSocket/parseArgs），显式把 `D:\studying\Carpfamily\tools\node-v22.23.5-win-x64` 或 `C:\Users\巨明\.workbuddy\binaries\node\versions\22.23.4-6` 前置到 PATH。
- 截图中文泄漏只在直播根节点判定；站点导航、搜索、登录注册、购物车、页脚、cookie 条、房间名 `CarpAI 工业品直播厅`、形象名（小C 等）、`/live` 广场/回放页、AI 导购悬浮钮属于历轮已声明的范围外中文，不要为消除它们扩大改动面。
