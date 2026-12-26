# growth 独立评审记录（2026-12-26）

- **评审对象**：`.trae/specs/medusa-growth/spec.md` / `tasks.md` 对应实现（Medusa growth 模块、Store/Admin API、storefront 独立站页面与同源代理、growth-smoke 与 CI）。
- **评审方式**：独立只读评审（独立上下文评审代理，不参与实现），对照 spec 的 FR-G1–G9、AC-G1–G8 与安全约束逐项检查；评审人未修改任何文件。
- **评审基线**：本机 PostgreSQL 17 + Redis 8 + Medusa 9000 + storefront 8123；growth 迁移已执行，种子 6 篇已写入。
- **结论**：**CONDITIONAL PASS**（无 P0；2 项 P1 已在评审后修复并复测，P2 部分修复/记录为后续项）。

## 一、发现与处置

| 编号 | 级别 | 发现（证据） | 影响 | 处置 |
|---|---|---|---|---|
| R-1 | P1 | 同源代理未透传真实客户端 IP；`clientIp` 优先信任 `x-forwarded-for`，直连 9000 可伪造 | events 全站共用 60 次/分钟桶；RFQ/助手可通过轮换 visitor 绕过限流 | **已修复**：代理透传真实 IP；后端仅当连接来自本机回环时才信任反代头（`http.ts#clientIp`） |
| R-2 | P1 | 事件 `path` 使用 `pathname + search`，搜索词/助手转询价摘要可能含手机号/邮箱明文 | 违反 A6/FR-G8“不存明文联系方式” | **已修复**：客户端只上报 pathname；服务端入库前 `maskSensitiveText(path)`；助手转询价 summary 脱敏（`assistant.ts#buildRfqHref`） |
| R-3 | P2 | RFQ 状态/备注为读改写，非原子 | 并发 PATCH 可能丢备注 | 接受为当前 P0 风险：单实例演示可接受；多实例前改乐观锁/备注独立表（已记录） |
| R-4 | P2 | `sendGrowthUnexpected` 将内部 `error.message` 拼入 500 响应 | 可能泄露约束名/列名 | **已修复**：响应固定泛化文案，详细错误仅写服务端日志 |
| R-5 | P2 | sitemap 切片仅取最新 24 条；直播场次未过滤取消态 | 部分切片不收录；取消场次可能入 sitemap | 已修复取消场次过滤；切片 24 条上限受 Store API 限制，记录为后续（需分页契约） |
| R-6 | P2 | `review.md` 缺失；CI 使用固定管理员测试口令 | 交付物/“无硬编码密钥”表述不完整 | 本文件补齐；CI 口令仅用于临时容器测试账号，已在 workflow 注释与本文说明，生产不使用 |

复核通过项：Admin 路由依赖 Medusa `/admin/*` 默认鉴权；同源代理白名单为精确段匹配且仅导出 POST；Markdown 先转义再白名单链接（`javascript:`、`//` 被拦）；JSON-LD 转义 `<`；RFQ 列表脱敏、详情仅管理员；草稿内容/切片 Store 侧统一 404。

## 二、评审后复测证据（2026-12-26）

- 后端 growth 单测：50 passed。
- backend `tsc --noEmit -p tsconfig.json`：exit 0；storefront `tsc --noEmit`：exit 0；storefront `next build`：exit 0。
- 重建并重启 Medusa（growth 迁移已执行）+ storefront 后执行 `growth-smoke.cjs`：**47/47 passed**（含 RFQ 正负例、去重、429 限流、内容发布/草稿 404、切片发布/下架、助手 provider=local、事件白名单、Admin 401、清理）。
- 浏览器走查：
  - `/products?sort=price_asc`：4 个商品、排序激活；商品详情面包屑、「获取批量报价」、「规格参数」可见；控制台无 error。
  - `/guides`：6 条内容；详情标题与「提交询价」可见；`/quote` 联系人/需求描述/提交询价字段可见；控制台无 error。
  - `/assistant`：提问后返回回复，provider=本地知识库、AI 标识、转询价入口可见；控制台无 error。
- 走查中发现并修复：前端调用路径拼接错误导致 `/api/growth/store/growth/...` 404（修正为 `/api/growth/assistant/chat` 等）与 Medusa `STORE_CORS` 拦截（改用同源代理）。
- Task 4 回归：`platform-m3-multi-store-smoke.cjs` 18/18 PASS；`platform-m4-smoke.cjs` 33 PASS / 0 FAIL / 1 BLOCKED（未知订单行 fail-closed 使差异注入被设计性阻断）。购物车、结账、多店拆单、售后与对账均未回归。
- Task 8 真实场次：`SMOKE_LIVE_SESSION_ID=LIVE-SES-9001` 重跑 `growth-smoke.cjs` **53/53 passed**，切片公开页与回放页均输出 VideoObject/OG/canonical；切片删除清理成功；场次状态与录制地址未变化，Admin 无残留 smoke 数据。

## 三、残余风险与未闭环项

1. 直播切片/回放页依赖 storefront 运行时的有效 `OFBIZ_SERVICE_TOKEN`（约 30 分钟）；令牌过期时页面降级为 200“回放不可用”且不输出 VideoObject。生产需服务凭证自动续期或改用服务账号换票。
2. 限流为进程内滑动窗口，仅单实例有效；多实例需迁移 Redis。
3. M3/M4 回归已完成（见上）；后续若改动拆单/售后逻辑仍需重跑这两支冒烟。
4. RFQ 状态/备注原子性（R-3）与切片 sitemap 全量分页（R-5）为后续项，未在本期扩大范围。
