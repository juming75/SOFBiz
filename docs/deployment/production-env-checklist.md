# 生产环境变量 / 密钥清单（上线门禁）

> 适用版本：main 分支（2026-12-26 起，含 growth 增长模块、自研数字人/RTC、统一登录 Phase 1、M3/M4 集成结算）。
> 口径：**真实密钥只存在于部署平台的 Secret/环境变量或运维侧 `.env`（已被 `.gitignore` 忽略）**；
> 仓库内仅保留 `.env.template` 与 `__ENV__` 占位符。`python scripts/ci/secret_scan.py` 必须在每次发布前通过。
> 状态列：`必填` = 缺失会阻断/降级上线；`推荐` = 影响安全/体验；`可选` = 有默认值或功能开关。

## 1. OFBiz（ERP / carpai-erp-bridge）

| 变量 / 配置项 | 状态 | 示例（占位） | 密钥 | 说明 |
|---|---|---|---|---|
| `DB_USER` / `DB_PASSWORD`（`entityengine.xml` 引用） | 必填 | `ofbiz` / `<strong-password>` | 是 | PostgreSQL 主库/OLAP/租户库连接；连接池 30/10/5 合计 45 < `max_connections` |
| `security.token.key`（`framework/security/config/security.properties`） | 必填 | 96 位随机 hex | 是 | OFBiz REST JWT 签名密钥；首次启动自动生成，生产由密钥管理平台注入并纳入轮换 |
| `login.secret_key_string`（同上） | 必填 | 随机 64 位 | 是 | 会话加密密钥；不得与测试环境共用 |
| `CARPAI_API_KEY` / `CARPAI_API_SECRET` | 必填 | 32+ 位随机串 | 是 | `/rest/carpai/auth/token` 园区换票凭证；`carpai-bridge.properties` 用 `__ENV__` 引用 |
| `CARPAI_PARK_BASE_URL` | 推荐 | `https://park.example.com` | 否 | 园区平台 base URL |
| `CARPAI_PARK_WEBHOOK_SECRET` | 必填（启用园区 webhook） | 随机 32+ 位 | 是 | SOFBiz → 园区 HMAC-SHA256 共享密钥；**同时是园区入站写端点（`/publish-hook`、`/receive-site`）的验签密钥**——未配置时入站写请求一律 503/50301（fail-closed），园区平台侧须用同一密钥签 `X-Signature`/`X-Timestamp` |
| `CARPAI_PARK_SSO_SECRET` | 必填（启用园区 SSO） | 随机 32+ 位 | 是 | 园区 HS256 JWT 验签密钥；未配置时 SSO 端点 fail-closed |
| `OFBIZ_WEBHOOK_SECRET` | 必填（启用 M4 状态回写） | 随机 32+ 位 | 是 | 与 Medusa backend 同名变量一致；OFBiz 调 Medusa `/hooks/ofbiz/*` 的签名密钥 |
| `CARPAI_LIVE_REDIS_URI` | 必填（多实例） | `redis://:pass@redis:6379/0` | 是 | 直播弹幕限流共享存储（O-2）；未配置时回落进程内限流，仅单实例有效 |
| `carpai.debug.log-api-key` | 必填=false | `false` | 否 | 生产必须为 `false`（禁止日志打印 key 片段） |
| `admin` 管理员口令 / `REST-API` 安全组 | 必填 | 由运维堡垒机初始化 | 是 | 首次部署通过 `loadAdminUserLogin -Ppassword=...` 设置；禁止沿用 `ofbiz` 默认口令 |
| `OFBIZ_REST_USER` / `OFBIZ_REST_PASSWORD` | 必填 | 服务账号（最小权限） | 是 | 供 Medusa `ofbiz-adapter` 与 storefront 令牌自动续期换取短期 JWT；建议独立服务账号而非 admin |
| `CARPAI_USER_TOKEN_SECRET` | 必填 | 32+ 位随机串 | 是 | `carpaiSsoExchange` 签发短期用户 JWT 的 HS256 密钥；缺失时换票返回 503/50301 |
| `SOFBIZ_UNIFIED_LOGIN_URL` | 必填（启用统一登录） | `https://www.example.com/login` | 否 | OFBiz `/webtools/control/login` 未登录 GET 与 Medusa SSO 跳转的统一登录地址；缺失时 OFBiz 登录页保持原生行为 |

> 配置修改后必须同步到 `build/resources/main`（或重新构建）并重启 OFBiz；Groovy 服务不会热加载 `carpai-bridge.properties`。

### 1.1 JVM / 连接池 / 线程参数固化（生产启动口径）

> 生产/压测统一用 `scripts/prod/start-ofbiz-prod.ps1` 启动，禁止裸跑 `gradlew ofbiz`（默认 `-Xms128M -Xmx1024M` 仅开发机）。

| 参数 | 固化位置 | 生产口径 | 说明 |
|---|---|---|---|
| JVM 堆 | `start-ofbiz-prod.ps1`（`OFBIZ_PROD_XMS`/`OFBIZ_PROD_XMX`） | 默认 `-Xms2G -Xmx4G`，Xms=Xmx 防扩堆抖动 | 按目标环境规格调整；4C8G 单机单实例建议 4G 上限 |
| GC | 同上 | `-XX:+UseG1GC -XX:MaxGCPauseMillis=200` | 暂停目标 200ms；配合压测 p99 验收 |
| OOM 排障 | 同上 | `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=runtime/logs` | 自动 dump，事后 MAT 分析 |
| 反序列化防护 | 同上（脚本显式携带） | `-Djdk.serialFilter=maxarray=100000;maxdepth=20;maxrefs=1000;maxbytes=500000` | 与 build.gradle 默认一致；`-PjvmArgs` 会整体覆盖默认值，脚本必须带上 |
| Java 17 强封装 | 同上 | 6 个 `--add-opens` + `--enable-native-access=ALL-UNNAMED` | 内嵌 Tomcat 10.1 / Groovy 5 / Spring 6 必需，缺一启动报错 |
| Tomcat 工作线程 | `framework/catalina/ofbiz-component.xml` connector | `maxThreads=200`、`acceptCount=100`、`minSpareThreads=10`（Tomcat 默认值，仓库未改） | 双实例合计 400 工作线程；压测按此口径验证 |
| DB 连接池（主库） | `framework/entity/config/entityengine.xml` `localpostgres`（生产模板 `docker/templates/postgres-entityengine.xml` 同口径） | `pool-minsize=2`、`pool-maxsize=30`、`idle-maxsize` 缺省=15（maxsize/2）、`pool-sleeptime=5000`、`test-on-borrow=true` + `pool-jdbc-test-stmt=SELECT 1` | `blockWhenExhausted=true`，池耗尽时请求线程等待 `pool-sleeptime=5000ms` 后抛异常快速失败（原缺省 300000ms=5min 会拖死请求线程）；5s 即池耗尽信号，须先扩池/排查慢事务而非调大。`test-on-borrow` 防止远端 PG 经反代/LB 断开的空闲连接被借出后 500（与同文件 h2 池同款） |
| DB 连接池（OLAP/租户） | 同上 `localpostgresolap` / `localpostgrestenant` | 10 / 5，`pool-sleeptime=5000`、`test-on-borrow=true` + `SELECT 1` | 三池合计 45；**双实例合计 90 < PostgreSQL `max_connections=100`**，余量给运维/监控。**生产 docker 模板原为 250/250/250=750，会击穿 `max_connections=100`，已对齐为 30/10/5**（docker-entrypoint.sh:345 渲染该模板为生产 config/entityengine.xml） |
| 服务引擎线程池 | `framework/service/config/serviceengine.xml` | 默认 `min-threads=2`、`max-threads=5`（JobPoller 异步任务） | REST 同步请求不占该池；如需提高异步任务并发再评估 |
| 端口偏移 | `start-ofbiz-prod.ps1`（`OFBIZ_PORT_OFFSET`） | 单实例 `0`；双实例第二实例 `200` | 8089/8443 随之偏移，避免端口冲突。**必须走 `ofbiz --portoffset=N` 任务名参数**；`gradlew -PportOffset=` 属性只被 `testIntegration` 读取，直接传会被静默忽略导致第二实例抢占 8443 假死（2027-01-02 双实例复测实证，脚本已修正） |

> 连接池调整必须同步核对 PostgreSQL `max_connections`（默认 100）：任何实例数 × 45 不得 ≥ 该值；
> 提高 `pool-maxsize` 前先在目标环境压测连接等待指标（`pool-sleeptime` 触发即池耗尽信号）。

## 2. Medusa backend（`medusa/apps/backend/.env`）

| 变量 | 状态 | 示例（占位） | 密钥 | 说明 |
|---|---|---|---|---|
| `DATABASE_URL` | 必填 | `postgres://user:pass@pg:5432/medusa_cn` | 是 | Medusa 业务库 |
| `REDIS_URL` | 必填 | `redis://:pass@redis:6379/0` | 是 | Medusa 缓存/事件总线 + **growth 写接口限流滑动窗口**（`growth:rl:*`）；缺失时限流降级为进程内单实例 |
| `JWT_SECRET` / `COOKIE_SECRET` | 必填 | 随机 32+ 位 | 是 | Medusa 会话签名；CI 使用运行期派生临时值 |
| `STORE_CORS` / `ADMIN_CORS` / `AUTH_CORS` | 必填 | 生产域名列表 | 否 | 禁止 `*` 与 localhost |
| `OFBIZ_REST_URL` | 必填 | `http://ofbiz:8089/rest` | 否 | OFBiz REST 基址（内网） |
| `OFBIZ_REST_USER` / `OFBIZ_REST_PASSWORD` | 必填 | 服务账号 | 是 | `ofbiz-adapter` 换取 JWT（已内置 60s 提前刷新 + 401 重试） |
| `OFBIZ_WEBHOOK_SECRET` | 必填 | 与 OFBiz 侧一致 | 是 | 校验 `/hooks/ofbiz/order-status`、`/hooks/ofbiz/after-sale-status` 的 HMAC |
| `OFBIZ_DEFAULT_STORE_ID` | 推荐 | `9000` | 否 | 直播/M3 订单落 OFBiz 默认店铺 |
| `OFBIZ_DEFAULT_CUSTOMER_PARTY_ID` / `OFBIZ_LIVE_CUSTOMER_PARTY_ID` | 推荐 | `DemoCustCompany` | 否 | 渠道默认客户 party |
| `LIVE_ADMIN_STORE_MAP` / `LIVE_ADMIN_STORE_IDS` | 必填（多店） | `{"admin@sofbiz.local":["9000"]}` | 否 | 管理端直播代理店铺隔离（T30 P1-4R）；未配置时单店不限制 |
| `SELLER_SCOPE_PARTY_MAP` | 必填（多商户/多卖家） | `{"default":"DemoCustCompany","store-9001":"PartyB"}` | 否 | 卖家决策层 `/admin/growth/*` 的 scope→OFBiz 主体归属守卫（seller Task 10 P1-1）；配置后 MERCHANT 仅能访问本 party 的 scope，未知 scope/无主体 fail-closed；**未配置时为单商户模式放行，禁止在多商户生产环境缺省**。表级行隔离由 R1 迁移的 `scope_id` 谓词+复合唯一索引保证（2026-12-28 已落地，见 seller-data.md §3.1） |
| `SELLER_SCOPE_STORE_MAP` | 推荐（多店） | `{"default":"9000"}` | 否 | 卖家利润/毛利查询的 scope→OFBiz `storeId` 下推映射；未配置时 OFBiz 汇总查询不带 storeId（单商户口径） |
| `GROWTH_DEFAULT_SCOPE_ID` | 可选 | `default` | 否 | growth 行级隔离的兜底 scope；缺省 `default`，须匹配 `^[A-Za-z0-9_-]{1,64}$` |
| `GROWTH_PUBLIC_SCOPE_IDS` | 必填（多店铺公开采集） | `default,store-9001,store-9002` | 否 | `/store/growth/*` 匿名写入允许的 scope 白名单（始终包含默认 scope）；**未配置时公开端只能写 `default`，伪造其他 scope 返回 403/40303**；每个独立店铺/站点需显式列出 |
| `GROWTH_SCOPE_ID`（Storefront） | 必填（多店铺 BFF） | `store-9001` | 否 | Storefront 同源 BFF 注入 `x-growth-scope` 并强制覆盖浏览器 body 中的 scope_id；每个店铺前端部署配置为该店 scope，缺省 `default`（见 seller-data.md §3.1，R1 行级隔离） |
| `ALIYUN_SMS_ACCESS_KEY_ID` / `ALIYUN_SMS_ACCESS_KEY_SECRET` | 推荐 | 阿里云 RAM 子账号 | 是 | 短信验证码登录；缺失时验证码仅打印后端日志（禁止生产裸跑） |
| `ALIYUN_SMS_SIGN_NAME` / `ALIYUN_SMS_TEMPLATE_CODE` / `ALIYUN_SMS_TEMPLATE_PARAM_KEY` | 推荐 | 短信模板 | 否 | 同上 |
| `WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_CALLBACK_URL` | 可选 | 微信开放平台网站应用 | 是 | 三项齐全才启用微信扫码登录 |
| `GROWTH_RFQ_NOTIFY_WEBHOOK` | 可选 | `https://hooks.example.com/rfq` | 是（URL 含 token 时） | RFQ 新线索通知 webhook；失败不阻塞落库 |
| `GROWTH_CLEANUP_APPLY` / `GROWTH_EVENT_RETENTION_DAYS` / `GROWTH_ASSISTANT_RETENTION_DAYS` | 可选 | `0` / `180` / `90` | 否 | 增长域数据保留清理脚本开关与保留期（默认 dry-run） |
| `MEDUSA_COOKIE_SECURE` | 禁止设置=false | 不设置 | 否 | 仅本地 HTTP 联调可设 `false`；生产必须保持 Secure Cookie |
| `OFBIZ_REST_BASE` | 必填（启用 Medusa SSO） | `http://ofbiz:8089/rest/carpai` | 否 | SOFBIZ SSO provider 回调 OFBiz `/carpai/auth/sso-exchange` 的基址；未设置时由 `OFBIZ_REST_URL` + `/carpai` 推导 |
| `SOFBIZ_UNIFIED_LOGIN_URL` | 必填（启用 Medusa SSO） | `https://www.example.com/login` | 否 | 与 `OFBIZ_REST_BASE`/`OFBIZ_REST_URL` 同时配置才注册 `sofbiz` auth provider |
| `SOFBIZ_STOREFRONT_SSO_PATH` | 可选 | `/auth/sso/medusa` | 否 | Storefront 转交路由路径（默认 `/auth/sso/medusa`） |
| `SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS` | 必填（多域名） | `https://admin.example.com` | 否 | SSO 回跳 origin 白名单（逗号分隔）；默认仅本地 `http://127.0.0.1:9000,http://localhost:9000` |
| `SOFBIZ_SSO_STATE_TTL_SECONDS` | 可选 | `300` | 否 | SSO state 有效期（秒）；多实例部署需 Redis cache 模块共享状态 |
| `SOFBIZ_MEDUSA_LOGIN_CONVERGE` | 可选（收敛开关） | `true`（完成绑定后开启） | 否 | `true` 时把管理员 actor 登录方式收敛为仅 `sofbiz`（`/auth/user/emailpass` 被拒、dashboard 仅显示「SOFBiz 统一登录」）；默认 `false` 保留 emailpass（CI 自动化与回退路径）。**先以 `false` 启动并完成管理员绑定（`POST /admin/erp/sso/bind`）再切 `true` 重启** |

### 2.1 Channel Hub（多渠道协同）配置与上线步骤

| 变量 | 状态 | 示例（占位） | 密钥 | 说明 |
|---|---|---|---|---|
| `CHANNEL_PARK_API_BASE` | 必填（启用园区真实适配器） | `https://park-api.example.com` | 否 | 园区平台接口基址；缺失时 park 适配器返回失败，不伪造成功 |
| `CHANNEL_PARK_API_TOKEN` | 必填（启用园区真实适配器） | `<park-api-token>` | 是 | 园区平台服务令牌；也可按渠道 `credentialsRef` 前缀读取 `${PREFIX}_API_BASE`/`${PREFIX}_API_TOKEN` |
| `CHANNEL_PARK_TIMEOUT_MS` | 可选 | `8000` | 否 | 园区 HTTP 调用超时（毫秒） |
| `CHANNEL_PARK_WEBHOOK_SECRET` | 必填（接收园区回调） | 随机 32+ 位 | 是 | 园区 Webhook 共享密钥（缺省回退 `OFBIZ_WEBHOOK_SECRET`）；HMAC 验签失败返回 401/40101 并留痕 |
| `CHANNEL_MOCK_ALLOW_PRODUCTION` | 禁止（生产） | 不设置 | 否 | 仅本地 production 冒烟可临时设 `true` 允许 mock 适配器；生产必须关闭，mock 不得冒充外部平台 |

- **自营站**：不需要外部 API 变量；通过渠道档案 `salesChannelId` 绑定 Medusa Sales Channel，`pushStock` 为本地状态投影（OFBiz 快照实时投影）。
- **上线步骤**：① OFBiz 执行 `gradlew.bat --no-daemon "ofbiz --load-data readers=seed,seed-initial,ext" -x npmInstall -x nodeSetup -x prepareDocAssets -x buildReactApp` 创建 `CarpaiChannelAllocation/Entry` 并重启；② Medusa 执行 `channel-hub` 模块迁移（`channel_account/channel_listing/channel_publish_job/channel_publish_task/channel_outbox/channel_webhook_inbox/channel_stock_sync_state`）并重启；③ 配置上表变量并确认 `OFBIZ_REST_USER/PASSWORD` 服务账号可用；④ 冒烟验证后上线。
- **验收命令**（需显式 `SMOKE_ALLOW_WRITES=1` 与服务账号/统一登录凭据，不内置凭据）：
  - `channel-hub-smoke.cjs`、`channel-allocation-smoke.cjs`、`channel-dedicated-order-smoke.cjs`、`channel-admin-proxy-smoke.cjs`、`channel-reconcile-smoke.cjs`
  - 回归：`sales-deduction-smoke.cjs`、`warehouse-pricing-smoke.cjs`、`unified-auth-sso-smoke.cjs`
- **限制**：外部平台（抖音/淘宝/京东/Google Merchant）尚未接入，管理端对账平台侧返回 `platform.status=blocked`；A16 在 OFBiz 不可达时回退最近快照并标记 `stale=true`，无快照时返回错误，不伪造 fresh 数据。

## 3. Storefront（`medusa/apps/storefront/.env`）

| 变量 | 状态 | 示例（占位） | 密钥 | 说明 |
|---|---|---|---|---|
| `NEXT_PUBLIC_MEDUSA_BACKEND_URL` | 必填 | `https://api.example.com` | 否 | 浏览器访问 Medusa 基址（建议同源反代） |
| `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY` | 必填 | `pk_...` | 否（公开） | Medusa publishable API key |
| `NEXT_PUBLIC_DEFAULT_COUNTRY_CODE` / `NEXT_PUBLIC_MEDUSA_REGION_ID` | 推荐 | `cn` / `reg_...` | 否 | 默认区域；留空自动选名为 China 的区域 |
| `NEXT_PUBLIC_SITE_URL` | 必填 | `https://www.example.com` | 否 | SEO canonical / sitemap / OpenGraph 绝对地址 |
| `SOFBIZ_SESSION_SECRET` | 必填 | 随机 32+ 位 | 是 | 统一登录会话 HMAC 签名；`NODE_ENV=production` 缺失时拒绝签发会话 |
| `OFBIZ_REST_BASE` | 必填 | `http://ofbiz:8089/rest/carpai` | 否 | 服务端调用 OFBiz REST 基址（内网） |
| `SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS` | 必填（启用 Medusa SSO） | `https://admin.example.com` | 否 | `/auth/sso/medusa` 回跳 Medusa 回调的 origin 白名单（逗号分隔）；默认仅本地 9000 端口 |
| `OFBIZ_SERVICE_USER` / `OFBIZ_SERVICE_PASSWORD` | 必填（推荐） | 服务账号 | 是 | **令牌自动续期**：HTTP Basic 调 `/rest/auth/carpai/token` 换 JWT，到期前 60s 刷新，401 自动重试一次；留空回落 `OFBIZ_REST_USER`/`OFBIZ_REST_PASSWORD` |
| `OFBIZ_SERVICE_TOKEN` | 可选（不推荐） | 短期 JWT | 是 | 静态令牌兼容开关；优先级高于服务账号，**不会自动续期**，仅调试/应急 |
| `OFBIZ_TOKEN_URL` | 可选 | `https://erp.example.com/rest/auth/carpai/token` | 否 | 显式令牌端点；默认由 `OFBIZ_REST_BASE` 推导同源 `/rest/auth/carpai/token` |
| `OFBIZ_LIVE_MOCK` / `NEXT_PUBLIC_LIVE_MOCK` | 必填=false | `false` | 否 | 生产必须为 `false`（关闭 mock 数据） |
| `LIVE_AGENT_PROVIDER` | 推荐 | `auto` / `mcp` / `local` | 否 | 机器人供应策略；`auto` 优先 MCP，失败降级本地 |
| `CARPAI_MCP_ENDPOINT` / `CARPAI_MCP_API_KEY` / `CARPAI_MCP_TOOL` | 可选 | `http://mcp:8099/mcp` / `<key>` / `live_guide_reply` | `API_KEY` 是 | 真实 MCP 接入；仓库内自研 MCP Server 可零依赖启动（`plugins/carpai-erp-bridge/mcp/live-guide-mcp-server.cjs`） |
| `LIVE_AGENT_TIMEOUT_MS` / `LIVE_ROBOT_AI_SUFFIX` | 推荐 | `8000` / `（本回复由 AI 虚拟主播生成）` | 否 | MCP 超时与 AI 生成标识（合规 AC-9，禁止置空） |
| `LIVE_TTS_SERVICE_URL` | 可选 | `http://tts:8132` | 否 | 本地/内网 TTS；浏览器只走同源 `/api/live/tts` 代理 |
| `REDIS_URL` / `LIVE_REDIS_URL` | 必填（多实例） | `redis://:pass@redis:6379/0` | 是 | 直播 SSE 弹幕/在线人数与 RTC 信令 pub/sub；`LIVE_REDIS_URL` 优先，回落 `REDIS_URL` |
| `NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS` | 推荐（跨网） | `[{"urls":"stun:stun.example.com:3478"}]` | 否 | 自研 WebRTC P2P 的 STUN/TURN；默认空 = 仅主机候选（同机/局域网） |
| `NEXT_PUBLIC_LIVE_RTC_AUTOHOST` | 可选 | 不设置（默认 `0`） | 否 | 生产不建议全局开启；发布端使用 `/live/{id}?rtc=host` 显式推流 |
| `NEXT_PUBLIC_LIVE_TRACK_ENDPOINT` | 可选 | 留空 | 否 | 埋点上报端点；留空使用同源 `/api/live/track` |
| `MEDUSA_ADMIN_URL` / `OFBIZ_WEBTOOLS_URL` / `OFBIZ_WEB_URL` | 推荐 | 生产域名 | 否 | 统一登录角色跳转与 SSO 换票入口 |
| `NEXT_PUBLIC_OFBIZ_REST_BASE` | 可选 | 同 `OFBIZ_REST_BASE` | 否 | 仅浏览器直连需求时配置；直播写操作均走 Server Action，生产建议留空 |

## 4. 基础设施与平台（Redis / PostgreSQL / 反向代理 / CI）

| 项 | 状态 | 要求 |
|---|---|---|
| PostgreSQL 17 | 必填 | 独立账号 + 强口令；仅内网监听；`ofbiz`/`medusa_cn` 分库；定期备份与恢复演练 |
| Redis 8（或兼容 Redis 6+） | 必填 | 开启 ACL/口令或 TLS（`rediss://`）；`maxmemory-policy noeviction`（限流 key 不能被随机淘汰）；持久化按需开启 |
| 反向代理 / TLS | 必填 | 全站 HTTPS；`/api/live/sessions/*/stream`、`/rtc/stream` 关闭缓冲（SSE）；正确传递 `X-Forwarded-For` 且仅信任本机/网关来源（限流按真实客户端 IP） |
| 防火墙 / 安全组 | 必填 | 仅暴露 443（storefront）与必要管理入口；8089/9000/5432/6379 不直接公网可达 |
| CI Secrets（GitHub Actions） | 必填（如启用发布流水线） | 不使用仓库明文密钥；CI 临时值由 `run_id` 派生；`secret_scan.py` 作为合并门禁 |
| 日志与脱敏 | 必填 | 禁止打印 Authorization、JWT、口令、完整手机号/邮箱；限流 key 使用 sha256 摘要（`growth:rl:*`） |
| 密钥轮换 | 必填 | `security.token.key`、`login.secret_key_string`、`SOFBIZ_SESSION_SECRET`、`JWT_SECRET`、`COOKIE_SECRET`、`CARPAI_API_SECRET`、`OFBIZ_WEBHOOK_SECRET` 至少每 90 天轮换；轮换后重启对应服务并复跑冒烟 |
| 统一登录收敛 | 上线前置 | ① 配置 `CARPAI_USER_TOKEN_SECRET`、`SOFBIZ_UNIFIED_LOGIN_URL`、`SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS`、`SOFBIZ_SESSION_SECRET`、服务账号；② Medusa 先以 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=false` 启动，管理员登录后调用 `POST /admin/erp/sso/bind { userLoginId }` 绑定 OFBiz 账号；③ 切 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 并重启 Medusa，确认 `/auth/user/providers` 仅 `sofbiz`、使用统一账号可进入 `/app`；④ 多实例部署需启用 Medusa Redis cache 模块共享 SSO state；⑤ 8089/9000 仅内网可达，公网只暴露统一域名网关（`/app/*` 经统一登录）；⑥ 异常回退：置 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=false` 重启 Medusa 恢复 emailpass |

### 4.1 统一登录历史账号迁移与并发/审计容量上线步骤

- **前置条件**：已从生产备份恢复到隔离副本（禁止直接在生产主库上首次执行）；OFBiz/Medusa 库均完成备份与恢复演练；`OFBIZ_REST_USER/PASSWORD` 服务账号可用；Medusa 处于 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=false`；`MIGRATE_REPORT_PATH` 指向临时目录（报告不入库）。
- **步骤 1：生产副本 dry-run 与冲突清零**
  ```bash
  cd medusa/apps/backend
  MIGRATE_REPORT_PATH=/tmp/unified-auth-dry.json npx medusa exec ./src/scripts/migrate-unified-identities.ts
  # 检查报告：jq '.summary' /tmp/unified-auth-dry.json，必须 conflicts == 0
  ```
  若有 `CONFLICT`：按 `conflict_type` 人工处理（`orphan_provider_identity` / `identity_map_bound_without_provider` / `duplicate_ofbiz_email` / `duplicate_medusa_email` / `missing_auth_identity` / `ambiguous_auth_identity` / `user_already_bound` / `apply_failed`），修复后重跑 dry-run 直到 `conflicts == 0`；`skippedNoMatch` 逐条确认是否为无 Medusa 账号或非邮箱账号，不得盲目放行。`EXCLUDED_BUYER` 属预期（采购商不迁移商户后台）。
- **步骤 2：备份后真实 apply（幂等）**
  ```bash
  # 备份生产副本的 ofbiz / medusa_cn 后执行
  MIGRATE_UNIFIED_APPLY=1 MIGRATE_REPORT_PATH=/tmp/unified-auth-apply.json \
    npx medusa exec ./src/scripts/migrate-unified-identities.ts
  # 校验：provider_identity(provider='sofbiz') 与 CarpaiIdentityMap.medusaUserId 均已写入；
  # CarpaiAuthAudit 存在 IDENTITY_BOUND；再次 dry-run 应 migrate=0, conflicts=0, 已迁移项为 ALREADY_BOUND
  ```
- **步骤 3：回归与收敛**：先在 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=false` 下跑 `unified-auth-sso-smoke.cjs`、`unified-auth-authz-smoke.cjs`、`unified-auth-authz-load.cjs`；确认管理员可登录且累计 `provider_identity` 完整后，再切 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 重启 Medusa，确认 `/auth/user/providers` 仅 `sofbiz`；异常时置回 `false` 重启恢复 emailpass（映射表与 `provider_identity` 不删除，可回溯）。
- **压测命令（仅本地/测试库；生产副本请用一次性隔离环境并显式确认）**：
  - 本地迁移 apply 演练：`NODE_PATH=medusa/node_modules SMOKE_ALLOW_WRITES=1 REHEARSAL_REPORT_PATH=/tmp/rehearsal.json node plugins/carpai-erp-bridge/smoke/unified-auth-migration-rehearsal.cjs`（合成账号，finally 自动清理；本地/测试默认拒绝非 localhost 数据库）。
  - 多角色并发/审计容量：`NODE_PATH=medusa/node_modules SMOKE_ALLOW_WRITES=1 LOAD_TOTAL=240 LOAD_CONCURRENCY=24 LOAD_OFBIZ_AUDIT_TOTAL=60 LOAD_REPORT_PATH=/tmp/load.json node plugins/carpai-erp-bridge/smoke/unified-auth-authz-load.cjs`（需要 `MEDUSA_DATABASE_URL/DATABASE_URL`、`MEDUSA_JWT_SECRET/JWT_SECRET`、`OFBIZ_REST_URL`、`OFBIZ_REST_USER/PASSWORD`；非本地数据库必须显式 `SMOKE_ALLOW_NON_LOCAL=1`）。
- **证据口径**：2026-12-27 本地单实例实跑：`unified-auth-authz-load.cjs` 6/6 PASS（240 并发 0 失败、120/120 审计零丢失；OFBiz 60/60 审计增量 60）；`unified-auth-migration-rehearsal.cjs` 7/7 PASS（dry-run conflicts=0 → apply 成功 → 幂等 ALREADY_BOUND → 清理残留 0）。本地数值不替代目标生产规格复测。

## 5. 上线前验证命令

```bash
# 1) 密钥边界与契约一致性（CI 同口径）
python scripts/ci/secret_scan.py
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py

# 2) 类型与单测
cd medusa/apps/backend && npx tsc --noEmit
cd medusa/apps/storefront && npx tsc --noEmit
cd medusa/apps/backend && TEST_TYPE=unit NODE_OPTIONS=--experimental-vm-modules npx jest --runInBand --forceExit src/lib/__tests__/growth.unit.spec.ts

# 3) 冒烟（写模式需显式 SMOKE_ALLOW_WRITES=1）
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/growth-smoke.cjs
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/platform-m3-multi-store-smoke.cjs
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs
# 多渠道协同（Channel Hub）
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/channel-allocation-smoke.cjs
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/channel-dedicated-order-smoke.cjs
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/channel-admin-proxy-smoke.cjs
NODE_PATH=medusa/node_modules node plugins/carpai-erp-bridge/smoke/channel-reconcile-smoke.cjs
```

## 6. 令牌自动续期与限流迁移验收口径（本次门禁）

- **令牌自动续期**：storefront `src/lib/live/ofbiz-token.ts` 缓存 `access_token` 与 `expiresAt`，剩余寿命 ≤60s 时主动刷新；并发请求共享同一个刷新 Promise；`liveFetch` 遇到 401 时清缓存重取并重试一次；仅配置静态 `OFBIZ_SERVICE_TOKEN` 时保持旧行为（不续期）。
- **Redis 限流**：`growth` 三个写接口（rfq/events/assistant）改用 Redis ZSET + Lua 原子滑动窗口，key 为 `growth:rl:{rule}:{sha256(limitKey)前24位}`，不落原始 IP/visitorId；`REDIS_URL` 缺失或 Redis 异常时降级进程内滑动窗口（多实例生产必须配置 `REDIS_URL`）。
- **验证证据**：单元测试 55/55（含 Redis Lua 结果解析、key 摘要、故障降级）；本地 Redis 8 实测见 `docs/audit/2026-12-26-growth-security-load.md`。
