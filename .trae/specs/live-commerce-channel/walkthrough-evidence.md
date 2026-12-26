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

## 3. 管理端 UI 走查记录与已知阻塞

- 尝试通过浏览器在 `http://localhost:9000/app` 登录 `admin@sofbiz.local` 并点击「导出弹幕审计 CSV」：
  - `POST /auth/user/emailpass` 200、`POST /auth/session` 200，但响应未下发 session cookie（`connect.sid`），随后 `GET /admin/modules`、`GET /admin/users/me` 均 401，页面停留 `/app/login`。
  - 该现象属管理端登录会话配置问题（与直播 CSV 导出代码无关）；已用 Bearer token 直连 `/admin/users/me` 200、`/admin/live/*` 正常验证接口层，并用 `csv.unit.spec.ts` 验证 CSV 生成逻辑。
- 因此 P2-11 的「走查脚本入库 + SSE 实测 + CSV 生成逻辑单测」已闭环；「真实浏览器点击下载文件」待管理端会话 cookie 问题修复后补走查（不阻断直播演示与单实例上线）。
