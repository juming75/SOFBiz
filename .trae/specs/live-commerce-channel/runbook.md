# M14 直播频道上线与运维 Runbook（T30 / R-06）

- 适用版本：直播电商频道一期（T1–T30 已完成部分；T23/T24 小程序、T25 MOS、T28 多音色/商用模型、T29 RTC 视频数字人为外部依赖项，见 tasks.md）
- 关联文档：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/spec.md) · [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/tasks.md) · [admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) · [compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md) · [security-load-report.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/security-load-report.md)
- 角色：平台运维（环境/备份/发布）、店铺运营（建间/排品/开播）、合规审核（资质/审核模式）、客服/值班（应急）

---

## 1. 环境与依赖

| 组件 | 端口 | 作用 | 关键配置 |
|---|---|---|---|
| PostgreSQL 17 | 5432 | OFBiz（`ofbiz`）、Medusa（`medusa_cn`）、`ofbizolap`、`ofbiztenant` | 直播业务表 `carpai_live_*`、`order_attribute` 在 OFBiz 库 |
| Redis 8 | 6379 | SSE 扇出、在线人数、弹幕共享限流（跨实例必需） | storefront `LIVE_REDIS_URL`（或 `REDIS_URL`）；OFBiz `CARPAI_LIVE_REDIS_URI`（弹幕限流，未配置/不可用时回退进程内）；Redis 不可用时 SSE 自动降级本机广播 + 2s 状态轮询，不丢消息（消息以 OFBiz 落库为准） |
| OFBiz | 8089 | 直播领域服务 `/rest/carpai/live/*` | 环境变量：`CARPAI_API_KEY`、`CARPAI_API_SECRET`（token 换取）、`CARPAI_PARK_WEBHOOK_SECRET`、`CARPAI_PARK_SSO_SECRET`、`CARPAI_PARK_BASE_URL`；可选 `CARPAI_MCP_ENDPOINT/API_KEY/TOOL`（未配置时机器人本地降级应答并仍追加 AI 标识）；`CARPAI_LIVE_REDIS_URI`（弹幕共享限流，多实例必须配置；支持 `redis://127.0.0.1:6379`、`redis://:pass@host:6379`、`redis://user:pass@host:6379` ACL、`rediss://host:6379` TLS；TLS 自签 CA 可用 `CARPAI_LIVE_REDIS_TRUSTSTORE` / `CARPAI_LIVE_REDIS_TRUSTSTORE_PASSWORD`；连续失败 30s 熔断回退进程内）；`framework/security/config/security.properties` 含 `security.token.key`（REST JWT 签名，禁止入库真实值） |
| Medusa 后端 | 9000 | 商品/购物车/订单 + 直播管理代理 `/admin/live/*` + 归因桥接 | `medusa/apps/backend/.env`：`DATABASE_URL`、`REDIS_URL`、`JWT_SECRET`、`COOKIE_SECRET`、`OFBIZ_REST_URL`、`OFBIZ_REST_USER/PASSWORD`、`OFBIZ_WEBHOOK_SECRET`、可选 `OFBIZ_DEFAULT_STORE_ID=9000`、`OFBIZ_LIVE_CUSTOMER_PARTY_ID=DemoCustCompany`；管理端账号 `MEDUSA_ADMIN_EMAIL/PASSWORD`（由 `npx medusa user` 创建）；**多店隔离**：`LIVE_ADMIN_STORE_MAP='{"admin@example.com":["9000"],"ops@example.com":["9001"]}'`（按登录邮箱/ID 映射允许店铺）或 `LIVE_ADMIN_STORE_IDS=9000,9001`（未命中 MAP 时的兜底允许列表）；两者均未配置时保持单店模式不限制 |
| Storefront | 8123（示例） | `/live` 直播广场与直播间（真实模式） | `OFBIZ_LIVE_MOCK=false`、`OFBIZ_REST_BASE=http://<ofbiz>:8089/rest/carpai`、`OFBIZ_SERVICE_USER` + `OFBIZ_SERVICE_PASSWORD`（推荐，storefront 自动 Basic 换 JWT 并按 `expires_in` 提前 60s 续期，遇 401 失效重取一次；`OFBIZ_SERVICE_TOKEN` 仍兼容但为静态值，过期需人工更换）、`LIVE_REDIS_URL`、`NEXT_PUBLIC_MEDUSA_BACKEND_URL`、`NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY`、`NEXT_PUBLIC_SITE_URL`（canonical/OG）、可选 `NEXT_PUBLIC_LIVE_TRACK_ENDPOINT`、`NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS` |

**启动顺序**：PostgreSQL → Redis → OFBiz → Medusa → Storefront。

**反向代理要求**：`/api/live/sessions/*/stream` 必须关闭缓冲（响应已带 `X-Accel-Buffering: no`、`Cache-Control: no-cache, no-transform`），并将读超时设为 ≥ 3600s，否则 SSE 会被代理切断；同时反代**必须覆写** `X-Forwarded-For`/`X-Real-IP`（清除客户端伪造值），否则 IP 级弹幕限流（20 条/10 秒）可被绕过。`/state` 使用 1s TTL 进程内缓存，写后本实例立即失效、跨实例最多 1s 最终一致（SSE 2s 轮询不会漏判）。

**本地/首次启动（开发）**：
```powershell
# OFBiz：先准备 security.properties（含真实 security.token.key），加载数据并创建 admin
./gradlew.bat --init-script D:\studying\Carpfamily\tools\aliyun-mirror.gradle "ofbiz --load-data readers=seed,seed-initial,ext" -x npmInstall -x nodeSetup -x prepareDocAssets
./gradlew.bat --init-script D:\studying\Carpfamily\tools\aliyun-mirror.gradle loadAdminUserLogin -PuserLoginId=admin -x npmInstall -x nodeSetup -x prepareDocAssets
# 空库下 ext 种子不再预置 admin 的安全组（admin 用户由 loadAdminUserLogin 创建），需手工授予 REST-API 与 SOFBiz 角色组：
# INSERT INTO user_login_security_group (user_login_id, group_id, from_date)
# VALUES ('admin','REST-API',now()),('admin','CARPAI_FACTORY',now()),('admin','CARPAI_PRC_APPROVER',now()) ON CONFLICT DO NOTHING;
# Medusa：空库初始化顺序（db:migrate → user → build → 种子）
cd medusa\apps\backend
npx medusa db:migrate
npx medusa user -e admin@sofbiz.local -p <password>
npx medusa build
npx medusa exec ./src/scripts/seed-regions-cny.ts
npx medusa exec ./src/scripts/seed-fulfillment.ts   # 幂等：Europe/China/Global 服务区国家与运费选项规则自动补齐
npx medusa exec ./src/scripts/seed-demo-products.ts
npx medusa exec ./src/scripts/seed-m3-stores.ts
npx medusa exec ./src/scripts/seed-growth-content.ts
# 启动后确认 framework/security/config/security.properties 未被误提交（git status 应为空）
```
> 演示数据：店铺 `9000`、直播间 `LIVE-ROOM-9000`、场次 `LIVE-SES-9001`、商品 `LIVE-LP-9001/9002/9003` 来自独立 ext reader [CarpaiLiveDemoData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiLiveDemoData.xml)；生产域演示工单 `WO-2026-1128`～`WO-2026-1215`、`CARPAI-WE-001` 及近期加工成材率来自 [CarpaiProductionDemoData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiProductionDemoData.xml)，均挂 ext reader，生产环境不要加载演示 reader。

---

## 2. 发布前检查清单

1. 契约一致性：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → `CONSISTENCY OK`。
2. 构建：Medusa backend `npm.cmd run build`；storefront `npm.cmd run build`；`tsc --noEmit` 0 错。
3. 管理端本地 HTTP 走查（可选）：生产构建 + 环境变量 `MEDUSA_COOKIE_SECURE=false` 启动 Medusa，浏览器访问 `http://localhost:9000/app/live/analytics`；**生产环境禁止设置该变量**（默认 Secure cookie）；不要用 `NODE_ENV=development` 走查管理端（dev 入口不含自定义 `/live` 路由）。
4. 冒烟（一次性环境）：[live-api-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs) 32/32、[live-compliance-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-compliance-smoke.cjs) 12/12（R-04/R-05/R-07）、[live-sse-catchup.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-sse-catchup.cjs) 3/3、[live-quota-race-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-quota-race-smoke.cjs) 1/1、Groovy 服务单测 `gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpailivesvc"` 8/8、CSV 单测 `csv.unit.spec.ts` 1/1、[live-security-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs) 46/46（仅 OFBiz 环境 31 项；设置 `SMOKE_STOREFRONT_BASE` 含 SSR/RSC 载荷 1 项，设置 `SMOKE_MEDUSA_BASE` + 双管理员 + `LIVE_ADMIN_STORE_MAP` 含管理端隔离/资源归属/公开写限流 14 项）；CI 工作流 [live-api-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/live-api-smoke.yml)。
5. 环境变量齐全且无默认弱口令；Storefront 优先配置 `OFBIZ_SERVICE_USER/PASSWORD`（最小权限服务账号，自动续期），若使用静态 `OFBIZ_SERVICE_TOKEN` 需纳入过期轮换；`CARPAI_API_KEY/SECRET` 已轮换为生产值。完整清单见 [production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md)。
6. Redis 可达、反向代理已关闭 SSE 缓冲；`/live` 页面 `data-live-realtime="sse"` 与 `data-live-online` 正常。
7. **管理端店铺隔离确认**：`/admin/live/*` 代理已内置店铺隔离守卫——**单店部署可不配置**（默认不限制，等同「单店单管理员」前提）；**多店/多管理员部署必须配置 `LIVE_ADMIN_STORE_MAP`（推荐）或 `LIVE_ADMIN_STORE_IDS`**，并用非授权管理员账号验证 `/admin/live/*` 返回 403/40301、资源 ID 级写接口（cue/product/message）带 `?sessionId=`（缺参 400/40001）。参考 [admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) §5 与 [live-security-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs) 管理端隔离段。
8. **性能与多实例前置**：NFR-3（`/state` P95<500ms）已在演示并发（≤20）验证；T32 已加 `/state` 1s TTL 缓存 + 消息 SQL 分页（100 并发 p95 114–174ms），生产上线前仍须在目标部署规格复测（见 [security-load-report.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/security-load-report.md) O-1）；多实例部署**必须**在 OFBiz 启动环境设置 `CARPAI_LIVE_REDIS_URI=redis://127.0.0.1:6379`（`carpai-bridge.properties` 的 `carpai.live.ratelimit.redis-uri=__ENV__CARPAI_LIVE_REDIS_URI`）以启用 Redis 共享限流（O-2）；未配置时自动回退进程内限流（仅单实例可用）。公开写接口限流：弹幕 actor 5/10s、session 100/10s、IP 20/10s；点击 IP+商品 30/10s；加购/校验 IP 60/10s（无 IP 时按场次）；均由可信反代覆写 XFF/X-Real-IP 后传入。
9. 合规项：直播间 `categoryRiskLevel`、`qualificationStatusId/qualificationRef` 已审核；`moderationMode` 按类目选择（高风险类目建议 `PRE_MODERATE`）；机器人 `aiLabelText` 非空。
10. 备份策略已生效（见 §9）。

---

## 3. 建店与权限

1. 在 OFBiz 建立 `ProductStore`（店铺），记录 `productStoreId` 与 `payToPartyId`（店铺主体）。
2. 店铺运营账号：`UserLogin.userLoginId=admin`（平台管理员）或 `UserLogin.partyId = ProductStore.payToPartyId` 的登录用户；调用 `/rest/carpai/live/*` 需属于 `REST-API` 安全组（权限 `REST-API_ADMIN`），用 Basic 换 JWT：
   ```
   POST /rest/auth/carpai/token   (HTTP Basic: <userLoginId>:<password>)
   → data.access_token（HS512，默认 1800s 过期；桥接自签 token 见 carpai.api.token-ttl=3600s）
   ```
3. 越权口径：非 `admin` 且 `partyId != ProductStore.payToPartyId` 的账号对 OFBiz REST 写操作一律返回 `403/40301`；匿名/非法 token 返回 `401`。管理端 Medusa 登录账号需具备 `store` 权限（`npx medusa user` 创建）。**管理端代理**：`/admin/live/*` 以 `OFBIZ_REST_USER/PASSWORD` 转发，店铺归属由 `live-admin-guard.ts` 按 `LIVE_ADMIN_STORE_MAP/LIVE_ADMIN_STORE_IDS` 校验（未配置时不限制，仅适用单店）；多店必须为每个运营账号配置允许店铺，且资源 ID 级写接口（cue/product/message）由管理端自动附带 `?sessionId=`（手工调用需自行携带）。
4. 商品映射：Medusa 商品 `metadata.ofbiz_product_id` 必须等于 OFBiz `Product.productId`（如 `CTN-001`），否则直播袋结算会被整单拒绝并返回未映射清单。

---

## 4. 建直播间与配置机器人

**建直播间**（一店一间，`storeId` 唯一）：
```
POST /rest/carpai/live/rooms
{
  "storeId": "9000",
  "roomName": "企业直播厅",
  "hostType": "ROBOT",
  "robotConfigId": "ROBOT-9000",
  "moderationMode": "AUTO_VISIBLE",        // 或 PRE_MODERATE
  "categoryRiskLevel": "NORMAL",            // NORMAL / RESTRICTED
  "qualificationStatusId": "QUAL_PENDING",  // QUAL_PENDING / QUAL_APPROVED / QUAL_REJECTED
  "qualificationRef": "资质文件编号/链接"
}
```
- 同店重复建间返回 `409/40902`（并发双创建亦只有一间成功）。
- 管理端入口：Medusa Admin `/app/live`（新建直播间/场次、四页签、机器人配置区）。

**配置机器人**：
```
POST /rest/carpai/live/robot-configs
{
  "storeId": "9000",
  "configName": "小C导购机器人",
  "agentId": "carpai-live-demo",
  "agentEndpoint": "https://<mcp-endpoint>",   // 可选；未配置/失败自动降级本地确定性应答
  "modelName": "carpai-mcp",
  "promptTemplate": "你是工业品直播导购…",
  "knowledgeScope": "product,price,stock",
  "voiceId": "zh-CN-piper-medium",
  "avatarUrl": "",                              // 留空=自研 Canvas 数字人；也可填图片 URL 用静态头像
  "moderationWords": "最,第一,绝对,国家级,全网最低",
  "aiLabelText": "本内容由 AI 生成",
  "enabled": "Y"
}
```
- `avatarUrl` 留空时使用自研 Canvas 2D 数字人（视素口型/眨眼/呼吸/表情，无第三方资产授权义务）；填图片 URL 时退化为静态头像；历史 `.model3.json` 值会被忽略并回退 Canvas 数字人（商用 Live2D 已移除，见 [NOTICE.txt](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/public/live2d/NOTICE.txt)）。
- 开播推流（可选，自研 P2P）：发布端打开 `/live/{liveSessionId}?rtc=host`（或设 `NEXT_PUBLIC_LIVE_RTC_AUTOHOST=1`）即把 Canvas 画面 `captureStream(30)` 推给观众；观众端 2.5s 内无发布方自动降级为本地 Canvas + SSE。跨网生产需配置 `NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS`（STUN/TURN）。
- 未配置真实 MCP endpoint 时机器人回复 `provider=local`，仍经敏感词过滤并追加 `aiLabelText`、落库 `roleTypeId=ROBOT + filteredFlag=Y`。

---

## 5. 合规审核（开播前必检）

1. 类目风险：`categoryRiskLevel=RESTRICTED` 的直播间，必须 `qualificationStatusId=QUAL_APPROVED` 且填写 `qualificationRef`，否则开播（`/start`）与挂车（`/products`）返回 `422/42214`。
2. 内容审核：配置 `moderationWords` 极限词表；高风险类目将 `moderationMode` 设为 `PRE_MODERATE`，观众弹幕先入 `MSG_PENDING`，由管理端「弹幕审核」页签或 `POST /rest/carpai/live/messages/{id}/moderate`（`action=APPROVE|BLOCK`）处置，审核动作写入 `auditedByUserLogin/auditedDate`。
3. AI 标识：机器人回复文本末尾必须含 `aiLabelText`；前台气泡标注「AI 生成」；隐式标识字段 `aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs` 随机器人回复/cue/ROBOT 消息落库（T45/R-04）。
4. 留存与导出：弹幕审计、发券记录、订单归因可在管理端 `/app/live/analytics` 导出 CSV；留存策略见 §8；弹幕落库/返回对手机号与 18 位身份证掩码，直播间展示未成年人保护与个人信息提示（T45/R-07）。
5. 回放与流健康（T45/R-05 代码侧）：已结束场次由录制服务调用 `POST /rest/carpai/live/sessions/{liveSessionId}/replay` 回写 `recordingUrl/replayContentId/recordingHash`（仅已结束场次，URL 仅 `http(s)://` 或站内路径，哈希 64 位 SHA-256），前台 `/live/{sessionId}/replay` 提供回放页；运维用 `GET /rest/carpai/live/sessions/{liveSessionId}/stream-health` 检查状态一致性、最近互动、回放完整性与 `degradedFlags`（flags 非空一律 `HEALTH_DEGRADED`）。**存量库升级需先执行以下列迁移（新库由 entity XML 自动建列）：**
   ```sql
   ALTER TABLE carpai_live_session ADD COLUMN IF NOT EXISTS recording_status_id varchar(20);
   ALTER TABLE carpai_live_session ADD COLUMN IF NOT EXISTS recording_hash varchar(255);
   ALTER TABLE carpai_live_session ADD COLUMN IF NOT EXISTS recording_updated_date timestamp without time zone;
   ALTER TABLE carpai_live_message ADD COLUMN IF NOT EXISTS ai_generated_flag varchar(1) DEFAULT 'N';
   ALTER TABLE carpai_live_message ADD COLUMN IF NOT EXISTS ai_provider varchar(255);
   ALTER TABLE carpai_live_message ADD COLUMN IF NOT EXISTS ai_model varchar(255);
   ALTER TABLE carpai_live_message ADD COLUMN IF NOT EXISTS ai_latency_ms numeric;
   ```
   **RTC 推流/云端录制与对象存储 3 年生命周期仍待 T29 外部资源接入后按 external-dependencies-handoff 回填，不得表述为 RTC 录制已上线。**

---

## 6. 建场次、排品与开播

1. 建场次：`POST /rest/carpai/live/sessions {liveRoomId}` → `liveSessionId`；管理端「新建场次」。
2. 讲解脚本 cue：`POST /rest/carpai/live/sessions/{id}/cues`（`TALK/PRODUCT_CARD/COUPON`，`PRODUCT_CARD` 必须带 `productId`）；管理端支持编辑/排序/上移下移/运行（`POST .../cues/{cueId}/run`，幂等）。
3. 小黄车：`POST /rest/carpai/live/sessions/{id}/products {productId, livePrice, stockQuota}`（同商品幂等 upsert）；直播价必须 ≤ 原价，且处于价格窗口内；`PATCH /live/products/{liveProductId}` 改价/上下架/配额；`DELETE` 移出。
4. 发券：`POST /rest/carpai/live/sessions/{id}/coupons`。
5. 开播：`POST /rest/carpai/live/sessions/{id}/start`（幂等，场次 `LS_LIVE`、房间 `LR_LIVE`）；关闭：`POST .../end`（幂等，场次 `LS_ENDED`、房间回 `LR_READY`）。
6. 验证：`GET /rest/carpai/live/sessions/{id}/state`；浏览器打开 `/live/{liveSessionId}`（真实模式），确认：
   - 头部显示「N 在线」与绿色圆点，`data-live-realtime="sse"`；
   - 弹幕、cue 切换、商品置顶/改价/发券 2s 内同步；
   - 发送弹幕后有 AI 标识回复；
   - 直播袋结算 → `/checkout` 可进入现有结账流程。

---

## 7. 运营监控与对账

- **可观测性接入（部署前置，可观测性 P3）**：
  - 实例探针已就位：OFBiz `GET /rest/carpai/health/instance`（JVM+主库）、Medusa `GET /health-check`（DB+Redis），均为无鉴权端点，LB 健康检查/编排（k8s liveness/readiness、SLB）直接指向它们即可（见 §10）。
  - **指标导出（Prometheus）**：当前无 `/metrics` 端点，属部署关注点，二选一接入——
    1. OFBiz（JVM 指标最丰富）：在 `scripts/prod/start-ofbiz-prod.ps1` 的 `JvmArgs` 追加 `-javaagent:./prometheus-simpleclient_hotspot.jar -Dcom.sun.management.jmxremote`（micrometer-registry-prometheus 或 simpleclient_hotspot），并在 catalina 上暴露 `GET /metrics`；JVM 堆/GC/线程/类加载等 `java_*` 指标直接可抓。
    2. Medusa（Node）：在 `apps/backend/package.json` 装 `@opentelemetry/exporter-metrics-otlp-http` + `@opentelemetry/resources`，启用 `instrumentation.ts`（现为全注释模板）注册 `registerOtel`，`OTEL_EXPORTER_METRICS_ENDPOINT` 指向 Prometheus/OTLP 收集器；`/health-check` 已给出 DB 查询耗时参考。
    3. 兜底（无 agent 时）：定时抓取两个健康探针的 `dbLatencyMs`/`query ms` 字段写入时序库，作为最基础的依赖延迟指标。
  - **看门狗**：对两个探针做周期轮询（如每 10s），连续 N 次非 200（OFBiz 主库 503 / Medusa DB 或 Redis DOWN）即触发值班告警（企业 IM/邮件），与 §8 依赖故障降级联动。探针本身轻量（OFBiz 单次 LIMIT 1 读、Medusa 单次 `take:1` + Redis PING），轮询对服务无显著负担。
  - **APM/链路**：OTel trace 走 `instrumentation.ts`（Medusa）+ OFBiz sidecar（OTLP collector），与上条指标接入同批部署；`X-Trace-Id` 已在 REST 层透传（`RestApiUtil`），跨 Medusa→OFBiz 关联以该头串联。
- **SLO 与容量基线（可观测性 P3 / 容量 P4，O-1 关闭标准）**：

  | 指标 | SLO 目标 | 依据 / 已测基线 | 状态 |
  |---|---|---|---|
  | `/state` 首屏 P95（100 并发） | **< 500ms** | NFR-3 原文；T32 优化（1s 缓存 + SQL 分页）独立热态 p95 114–174ms / max 340–394ms | **待目标规格独立环境复测**（O-1） |
  | `/state` P99 | < 800ms | 由 P95<500 外推 + GC 噪声轮 p95 731ms 兜底 | 待独立环境复测 |
  | `/messages` P95（limit=50，100 并发） | < 800ms | T44 热态 p95 87ms（本机噪声下 3.0–16.2s） | 待独立环境复测 |
  | `/cues` P95（100 并发） | < 800ms | P1 已加 SQL 分页（maxRows≤500）封顶，消除 T44 13–15s 长尾 | 待独立环境复测 |
  | `/validate` 加购校验成功率 | 100% 非 5xx（业务 4xx 允许） | T30 基线 p95 2052ms（冷首轮），稳态更低 | 待独立环境复测 |
  | 弹幕 `POST /messages` 成功率 | ≥ 80% 201（限流 429 允许） | T30 60 观众 60/60 201 / p95 496ms | 待独立环境复测 |
  | 直播读接口错误率（4xx/5xx 之外） | < 0.1% | NFR-3 可用性 | 待独立环境复测 |
  | 实例存活 | `/health/instance`（OFBiz）+ `/health-check`（Medusa）双探针 200 占比 ≥ 99.5%（1 月窗口） | P3 已实现两探针 | 探针已就位，需 LB/看门狗接入后计量 |
  | SSE 实时通道 | 100 连接 0 丢失、扇出 p95 < 50ms | T27 实测 500/500 送达 / p95 26ms | 已达标（演示规模） |

  **容量目标规格**（复测须在下列环境，否则不满足 O-1 关闭条件）：
  - 独立主机/容器，无并行 Gradle/构建进程；OFBiz `JVM 2G/4G + G1`（`start-ofbiz-prod.ps1`）、DB 池 30/10/5 + `pool-sleeptime=5s`、Tomcat `maxThreads=200`（见 production-env-checklist §1.1）；PG/Redis 与 OFBiz 同机或分机均可，但**不得**有第二构建负载。
  - 复测命令（一键，含 P1 分页冒烟 + P3 探针 + 容量段，输出 `REPORT_JSON` 证据）：

    ```powershell
    $env:OFBIZ_REST_USER="admin"; $env:OFBIZ_REST_PASSWORD="<目标规格口令>"; $env:SMOKE_ALLOW_WRITES="1"
    $env:LIVE_SESSION_ID="<目标规格已种子场次>"
    $env:CAPACITY_STRICT="1"; $env:REPORT_JSON="runtime/tmp/capacity-report.json"
    node plugins/carpai-erp-bridge/smoke/live-capacity-load.cjs
    ```

  - **O-1 关闭判定**：上表 `/state` P95 < 500ms 且 P99 < 800ms、各读接口成功率 100%、无 5xx，且 `REPORT_JSON` 留存 ≥2 轮（避开 GC 噪声轮）→ 在 security-load-report.md §4 O-1 行标注「已关闭（T## 目标规格复测 p95=…ms）」并附报告路径。
  - **长尾治理（若仍超限）**：`/state` 继续拆分读视图（cues/products 已 SQL 封顶，可再按 cueSeq 区间拉取）；JVM `-Xmx` 上调至 4G→6G 观察 GC；DB 池按分机余量上调（双实例合计仍 < PG `max_connections`）。

- 数据看板：`/app/live/analytics`（多场次汇总、单场漏斗、商品转化榜、消息/券构成、统计口径与校准时间、CSV 导出）；接口 `GET /rest/carpai/live/sessions/{id}/analytics`、`GET /rest/carpai/live/analytics/overview?storeId=...`。
- 归因对账：
  1. 管理端 `/admin/live/attributions` 查看 pending/synced/failed；`POST /admin/live/attributions reconcile` 或 OFBiz `POST /rest/carpai/live/sessions/{id}/reconcile` 重算 `orderCount/stockSold/gmvAmount`（幂等）。
  2. 失败归因：`POST /admin/live/attributions retry`（`live-attribution-bridge.ts`，遇 40401 自动用 Medusa 订单创建 OFBiz `OrderHeader/OrderItem` 再归因；外部键使用确定性短键 `M/L + sha256 前 19 位`）。
  3. 核对 `OrderAttribute`：`LIVE_SESSION_ID`、`LIVE_ROOM_ID`、`LIVE_ANCHOR_TYPE` 与订单一一对应。
  4. **对账频率与告警阈值（SOP）**：
     - 场次结束 T+0：管理端触发一次整场 `reconcile`，确认 `pending/failed=0`；有 failed 立即 `retry`，连续 2 次失败升级值班。
     - 每日 02:00：全量对账当日已结束场次；`pending` 记录超过 15 分钟、`failed` 记录 >0 或 `gmvAmount` 与 Medusa 订单金额偏差 >0.01 元触发告警（企业 IM/邮件）。
     - 每周一：抽检 10 笔归因订单的 `OrderAttribute` 与直播袋/优惠券记录一致性；偏差记录到对账台账并回溯修复。
     - 大促/高并发场次：每小时对账一次，观察 `pending` 峰值与重试队列；超过 100 条待处理时暂停新增重试并排查 Medusa/OFBiz 连通性。
- 常见错误码处置：

| 错误码 | HTTP | 含义 | 处置 |
|---|---|---|---|
| 42211 | 422 | 直播场次未在直播中（直播价失效） | 确认场次 `LS_LIVE`；已结束场次需重新开播或按原价购买 |
| 42212 | 422 | 商品未在小黄车/已下架 | 管理端重新上架或加入小黄车 |
| 42213 | 422 | 直播库存配额不足 | 调高 `stockQuota` 或等待补货 |
| 42214 | 422 | 受限类目未通过资质 | 补资质并将 `qualificationStatusId` 置为 `QUAL_APPROVED` |
| 42901 | 429 | 弹幕限流（观众 5 条/10s；场次 100 条/10s） | 提示稍后重试；场次级限流需排查刷屏/攻击 |
| 40104/401 | 401 | 未登录写操作 | 重新换取 REST JWT；检查服务 token 是否过期 |
| 40301 | 403 | 无权操作该店铺直播间 | 核对账号 `partyId` 与 `ProductStore.payToPartyId`；核对是否 `admin` |
| 40901 | 409 | 同单跨场次归因冲突 | 以首次归因场次为准，人工核对渠道订单 |
| 40902 | 409 | 一店一间冲突 | 每店仅保留一间直播间，更新原直播间 |
| 40403/40407 | 404 | 场次/消息不存在 | 核对 ID；确认数据是否被清理 |

---

## 8. 应急关播与事故处置

1. **常规关播**：管理端「关播」或 `POST /rest/carpai/live/sessions/{id}/end`；确认场次 `LS_ENDED`、房间 `LR_READY`，后续加购/校验返回 `422/42211`。
2. **违规内容应急**：
   - 立即关播（上条）；
   - 弹幕处置：`POST /rest/carpai/live/messages/{id}/moderate {action:"BLOCK"}`（写审核人/时间，`filteredFlag=Y`，前台与 SSE 不再下发）；
   - 暂停入口：`PATCH /rest/carpai/live/rooms/{roomId} {statusId:"LR_DISABLED"}`，管理端将直播间置为禁用，恢复时改回 `LR_READY`；
   - 记录事故时间线、涉及消息 ID、处置人与截图，按合规流程上报。
3. **依赖故障降级**：
   - OFBiz 不可达：storefront `/live` 显示告警横幅、`/live/{id}` 显示「直播服务暂时不可用」面板（仅 400/404 才 404）；Medusa 管理端代理透传 `{code,message}`；
   - Redis 不可达：SSE 退化为本机广播，跨实例消息最迟 2s 由状态轮询补齐；在线人数退化为本机连接数；
   - MCP 不可达：机器人自动降级本地应答，`provider=local`，AI 标识不丢失；
   - `OFBIZ_SERVICE_TOKEN` 过期（约 30 分钟）：重新换取并滚动重启 storefront（或改用长期服务凭证，见安全报告 O-3）。
4. **回滚**：代码回滚到上一版本 tag，按 §2 重新构建/启动并跑冒烟；数据库迁移仅新增列/表，回滚代码无需回滚 schema（保留兼容列）。

---

## 9. 数据留存与备份（R-06 / C-05）

- **留存范围与周期**（审计留存 ≥ 3 年）：
  - OFBiz 库：`carpai_live_room`、`carpai_live_session`、`carpai_live_script`、`carpai_live_product`、`carpai_live_message`（含审核留痕）、`carpai_live_coupon_grant`、`order_attribute`（`LIVE_*`）、`carpai_live_order_attribution`（Medusa 库）；
  - 导出归档：管理端弹幕审计/发券/归因 CSV 按月导出并归档至对象存储（开启版本控制/合规保留策略）。
- **备份策略**：
  - PostgreSQL 每日全量 `pg_dump -Fc`（OFBiz + Medusa 库），保留 90 天；同时开启 WAL 归档/PITR 以支持 7 天内任意时间点恢复；
  - 备份文件加密存储于异地/对象存储，访问最小化；每季度做一次恢复演练并记录；
  - Redis 仅存临时状态（在线心跳 ZSET TTL 45s、SSE 扇出频道），**不是数据源、无需备份**；
  - 应用日志保留 ≥ 180 天（含 `[live-track]` 埋点日志、服务端审核/归因日志）。
- **清理与审批**：演示/测试数据（如 `LIVE-*` 演示场次消息）仅允许在非生产环境清理；生产审计数据任何删除需双人审批并留痕；合规保存期内禁止物理删除。
- **归档校验**：每季度抽检归档 CSV 与数据库记录一致性（条数/金额/归因订单号）。

---

## 10. 值守速查

| 场景 | 命令/入口 |
|---|---|
| 实例健康探针（LB/编排） | OFBiz `GET http://<ofbiz>:8089/rest/carpai/health/instance`（无鉴权；DB 可达 200 / 主库不可用 503，含 JVM 堆与 `dbLatencyMs`）；Medusa `GET http://<medusa>:9000/health-check`（无鉴权；DB+Redis 就绪 200 / 任一 DOWN 503） |
| 静态存活（仅确认进程在跑） | `GET http://<ofbiz>:8089/accounting`（302/200）；`GET http://<medusa>:9000/health`（框架硬编码静态 OK，**不做依赖探测**）；`GET http://<storefront>:8123/live` |
| 契约一致性 | `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` |
| 冒烟回归 | 见 [security-load-report.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/security-load-report.md) §5 |
| 管理端 | `/app/live`（运营台）、`/app/live/analytics`（看板） |
| 观众端 | `/live`（广场）、`/live/{liveSessionId}`（直播间） |
| 机器人配置 | 管理端「机器人配置」区或 `GET/POST /rest/carpai/live/robot-configs` |
