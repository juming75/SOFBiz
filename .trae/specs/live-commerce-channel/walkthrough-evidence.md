# 直播频道走查证据（P2-11）

> 本文件归档可重放的走查脚本、命令与实测结果，替代仅存在于临时目录的走查证据。所有脚本均不内置凭据，需通过环境变量传入。

## 1. 可重放脚本（已入库）

| 脚本 | 覆盖 | 运行前提 |
| --- | --- | --- |
| `plugins/carpai-erp-bridge/smoke/live-sse-catchup.cjs` | 弹幕落库 → 消息列表 `total` 字段 → SSE `lastMessageId=0` 断线补拉（`limit=500`、`catchUp=true`）→ 自动清理测试消息 | `OFBIZ_REST_USER`、`OFBIZ_REST_PASSWORD`、`SMOKE_ALLOW_WRITES=1`、`SMOKE_STOREFRONT_BASE`、`OFBIZ_DATABASE_URL`（清理用，可选） |
| `plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs` | 管理端多店隔离、资源归属、限流、合规、审核留痕（46 项） | 见 [security-load-report.md](security-load-report.md) §5 |
| `plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs` | 直播 REST 主链路回归（32 项） | 同上 |
| `gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpailivesvc"` | 直播服务关键路径单测（5 项，事务回滚） | OFBiz 8089 空闲 + 本地 security.properties |

## 2. 本轮实测结果（2026-12-26）

- `live-sse-catchup.cjs`：**3/3 PASS**
  - 发送测试弹幕 HTTP 201（msgId=10775）
  - 消息列表返回 `total=26`、`returned=1`
  - SSE 补拉收到测试消息且 `catchUp=true`
  - 测试消息已删除，演示场次恢复 32 条 seed 消息
- `live-security-smoke.cjs`：**46/46 PASS**（含管理端隔离 14 项、公开写限流、点击限流）
- `live-api-smoke.cjs`：**32/32 PASS**
- Groovy 单测 `carpailivesvc`：**5/5 PASS**
- CSV 导出逻辑单测（`medusa/apps/backend/src/admin/components/live/__tests__/csv.unit.spec.ts`）：**1/1 PASS**
  - 验证 `buildCsv` 输出 UTF-8 BOM、CRLF 行分隔、RFC4180 双引号/逗号/空值转义
  - 运行：`cd medusa/apps/backend && TEST_TYPE=unit NODE_OPTIONS=--experimental-vm-modules npx jest src/admin/components/live/__tests__/csv.unit.spec.ts`（Windows PowerShell 需先 `$env:TEST_TYPE="unit"`、`$env:NODE_OPTIONS="--experimental-vm-modules"`）
  - 导出数据源 `GET /admin/live/sessions/{id}/messages?auditStatusId=ALL&limit=500` 已由安全冒烟 #41（`liveMessageId` 精确过滤）与 API 冒烟覆盖；`exportMessages/exportCoupons/exportAttributions` 均调用同一 `downloadCsv`

## 3. 管理端 UI 走查记录（CSV 导出实测 PASS）

- **根因与本地走查方式**：生产模式（`NODE_ENV=production`）下 Medusa session cookie 为 `Secure` + `proxy: true`，经本地 HTTP 访问时浏览器拿不到 `connect.sid`（`POST /auth/session` 200 但无 `Set-Cookie`），页面停留 `/app/login`。本地 HTTP 走查通过环境变量 `MEDUSA_COOKIE_SECURE=false` 覆盖为 `cookieOptions.secure=false`（仅本地联调/走查使用，生产环境禁止设置），其余配置不变。
- **注意**：不要用 `NODE_ENV=development` 走查管理端——dev 模式 admin 入口仅加载内置插件，不含 `src/admin/routes/live/*` 自定义路由（会 404）；应使用生产构建 `.medusa/server` + `MEDUSA_COOKIE_SECURE=false`。
- **实测步骤与结果（2026-12-26）**：
  1. `npm run build`（medusa/apps/backend）成功：Backend 21.61s / Frontend 26.32s（M3/M4 模型阻塞已解除）；
  2. 以 `MEDUSA_COOKIE_SECURE=false` 启动生产构建，`POST /auth/session` 返回 `Set-Cookie: connect.sid=...; Path=/; HttpOnly; SameSite=Lax`；
  3. 浏览器访问 `http://localhost:9000/app/live/analytics`，以 `admin@sofbiz.local` 登录成功（左下角显示账号）；
  4. 查询 `storeId=9000` 选中场次 `LIVE-SES-9001`（直播中），点击「导出弹幕审计 CSV」；
  5. 页面底部出现 toast「弹幕审计 CSV 已导出」（快照确认），流程 **PASS**。
- **截图证据**：[p2-11-admin-csv-export.jpg](evidence/p2-11-admin-csv-export.jpg)（归档自走查截图 `export_success.jpg`）。
- 因此 P2-11 关闭：走查脚本/证据入库、SSE 3/3 实测、CSV 生成逻辑单测 1/1、真实浏览器点击导出实测 PASS。
