# SOFBiz 统一品牌与统一登录（Unified Auth / RBAC）Spec

> 状态：草案（待人工批准）
> 日期：2026-12-26
> 关联：`medusa/apps/storefront/src/app/login/page.tsx`、`docs/blueprints/ofbiz-medusa-platform-plan.md`、`docs/approvals/2026-12-25-live-commerce-m14-signoff.md`、`docs/security/tcb.md`

## 1. 目标与产品定义

SOFBiz = **OFBiz（ERP 模块）+ Medusa（商城模块）+ CarpAI（接口/智能体）**，对外统一品牌为 **SOFBiz**，不再把 Medusa/OFBiz 作为独立品牌暴露给最终用户。

### 1.1 是否需要独立 Medusa 登录界面？

**不需要作为最终形态。** 目标形态：

- 唯一业务登录入口：`/login`（SOFBiz 统一登录页，当前由 Storefront 承载）；
- Medusa 后台 `/app/login` 不再作为独立入口对用户展示；未登录访问 `/app/*` 应跳转到 SOFBiz 统一登录，登录后按角色回到对应模块；
- OFBiz ERP 的 `/webtools/control/main` 独立登录页同样收敛到统一入口（未登录跳转统一登录，换票后建立 OFBiz Web 会话）；
- **过渡约束**：当前 Medusa 2.23.1 内置 dashboard 登录与鉴权尚未接入统一换票，直接删除/重定向 `/app/login` 会导致商户后台不可用；因此“下线独立 Medusa 登录”必须与下方 Phase 2 的 SSO 换票一并实施，不能只做页面跳转。

### 1.2 登录角色（业务身份）

| 角色代码 | 角色名称 | 主要入口 | 说明 |
|---|---|---|---|
| `FACTORY` | 工厂 / 企业（ERP）用户 | ERP 工作台 / 商城 | 企业员工账号，按 OFBiz SecurityGroup 细分岗位；可被授权为店铺管理员或采购方子账号 |
| `MERCHANT` | 商户销售 | 商户后台 / 商城 | 负责商品、直播、订单、履约与结算；数据范围限定在所属店铺/主体 |
| `BUYER` | 采购商（消费者） | 商城 / 账户中心 | 当前 Storefront 客户（邮箱、手机号、微信、直播下单、地址簿与订单） |

> 平台运维/超级管理员属于系统管理角色，不计入三类业务角色；所有模块遵循“角色权限 + 数据归属（店铺/主体/本人）”双校验。

### 1.3 模块权限矩阵（目标）

| 模块 / 能力 | `FACTORY` 工厂/企业 | `MERCHANT` 商户销售 | `BUYER` 采购商/消费者 |
|---|---|---|---|
| ERP：采购、生产、库存、财务等 OFBiz 应用 | ✅ 按 SecurityGroup 授权 | ◐ 默认仅商品/库存/订单查询（按授权） | ❌ |
| 商城前台：浏览、加购、下单、售后 | ◐ 按授权（采购方子账号） | ✅ | ✅ |
| 商户后台：商品、直播、审核、归因、结算（Medusa Admin 定制页） | ◐ 企业店铺管理员按授权 | ✅ 限所属店铺/主体 | ❌ |
| CarpAI 接口 / 机器人工具 | ◐ 按授权工具集 | ◐ 按授权工具集 | ◐ 仅本人会话与订单查询 |

图例：✅ 允许；◐ 需显式授权并受数据范围约束；❌ 拒绝。

## 2. 统一登录体验（已落地部分）

- 登录页 `/login` 采用“左扫码、右密码/短信 Tab”的双栏布局（对齐淘宝登录页信息架构）：
  - 左侧：微信扫码登录；配置 `WECHAT_APP_ID/SECRET` 后自动生成指向 `/auth/wechat/start` 的二维码，未配置时显示中性占位并提示使用右侧方式；
  - 右侧：`密码登录`（邮箱 + 密码，含显示/隐藏密码）与 `短信登录`（手机号 + 6 位验证码，60s 倒计时），通过后端已注册的认证 provider 动态展示；
  - 兼容现有登录错误跳转（含 `mode=phone` 保持短信 Tab）、`redirect` 回跳与注册链接；
  - 移动端隐藏左侧二维码栏，保留右栏与微信入口按钮。
- 本次仅改造 **商城/账户登录 UI**，未改变 Medusa customer 认证协议，也未伪造 OFBiz/Medusa 角色登录；统一角色登录见 Phase 1/2。

## 3. 统一身份与 SSO 架构（目标）

### 3.1 信任边界

```text
浏览器 ──> SOFBiz 统一登录入口（/login，SameSite=Lax HttpOnly 会话）
             ├─ BUYER  ──> Medusa customer auth（现有 emailpass / phoneotp / wechat）
             ├─ MERCHANT / FACTORY ──> OFBiz 身份校验（/rest/auth/carpai/token 或统一认证服务）
             │        ├─ 换取 OFBiz Web 会话（补齐 /sso 换票 controller，建立 JSESSIONID + externalLoginKey）
             │        └─ 换取 Medusa admin 会话（自定义 auth provider `sofbiz`，按邮箱/主体映射 Medusa user）
             └─ 模块权限网关：按角色 + 店铺/主体/本人数据范围放行
```

- **身份源**：
  - 企业员工（`FACTORY` / `MERCHANT`）以 OFBiz `Party` / `UserLogin` / `SecurityGroup` 为准，新增角色组（如 `CARPAI_FACTORY`、`CARPAI_MERCHANT`、`CARPAI_BUYER`，ID ≤20 字符）；
  - `BUYER` 以 Medusa customer 为准，必要时映射 OFBiz Party（B2B 采购方）；
  - 同一自然人跨模块通过统一映射表（如 `sofbiz_identity_map`：`user_login_id` ↔ `medusa_user_id` / `customer_id` ↔ `party_id`）关联，禁止仅靠邮箱字符串散落判断。
- **会话与令牌**：
  - 浏览器只持有统一 `sofbiz_session`（HttpOnly、Secure、SameSite=Lax，短 TTL + 刷新）；下游 OFBiz/Medusa 令牌由服务端换取，不下发到浏览器 URL；
  - 禁止在 query string 放长期 JWT；一次性换票码 TTL ≤ 60s 且单次消费；
  - 单点登出：统一会话失效 + 调用 OFBiz/Medusa 会话失效，清理现有 `sofbiz_auth_token` 等旧 Cookie。
- **权限执行**：
  - 新增统一模块权限注册表（路由/服务 → 所需权限码），默认拒绝；
  - ERP 侧继续使用 OFBiz SecurityGroup 与 NFR-2 的店铺/主体归属校验；Medusa 后台代理接口统一经过角色守卫（扩展现有 `live-admin-guard.ts` 为通用 store/tenant guard）；
  - 审计：记录登录成功/失败、角色切换、换票、越权拒绝事件，脱敏手机号/邮箱，满足等保三级留痕。

### 3.2 关键改造点（现状缺口）

1. `framework/webapp` 已有 JWTManager/SSO 入口，但 `carpai-erp-bridge` 的 `/rest/carpai/auth/sso` 返回 `/catalina/sso/login?token=…` 在本仓没有对应 controller/action，`sof_session` 也只是随机串——需补齐真正建立 OFBiz Web 会话的换取端点。
2. Medusa 2.23.1 内核只有 emailpass 等内置 provider，且内置 dashboard 登录页不可通过配置换肤——需新增自定义 `sofbiz` auth provider + 自定义登录页/跳转，或使用网关层统一入口并隐藏内置 `/app/login`。
3. 当前 `compose.yaml` 直接映射 `9000`/`8089` 端口；生产必须只暴露统一入口域名，9100/8089 仅内网可达，防止绕过统一登录。
4. OFBiz 默认界面与 Medusa 默认后台仍是原品牌，需要统一页头/标题/Logo（Medusa Admin 定制路由与主题需随 Phase 2 实施）。

## 4. 实施切分

| 阶段 | 范围 | 验收 |
|---|---|---|
| Phase 0（本次） | Storefront 登录页淘宝化布局；密码/短信 Tab；微信扫码按配置启用；SOFBiz 品牌文案；不改变现有认证协议 | `tsc --noEmit` 通过；登录/短信/微信现有链路回归通过 |
| Phase 1 | 统一会话与角色模型：`sofbiz_session`、OFBiz 角色组、身份映射表、统一登录 API；商城页面接入统一会话 | 三类角色可登录并落到不同首页；越权访问返回 403；登出全端失效；单测 + 冒烟 |
| Phase 2 | 收敛独立登录：Medusa admin 自定义 provider/登录页替换与 `/app/login` 跳转；OFBiz `/sso` 换票 controller + 未登录重定向；端口暴露收敛；后台 SOFBiz 品牌化 | 未登录访问 `:9000/app`、`:8089/webtools` 均跳统一入口；登录后按角色进入 ERP/商户/商城；无独立 Medusa/OFBiz 登录表单 |
| Phase 3 | 权限矩阵落地与迁移：模块权限注册表、数据范围校验、历史账号迁移、等保审计与压测 | 角色矩阵用例全通过；越权/越店用例 403；审计留痕抽样通过 |

## 5. 非目标（本 Spec 不做）

- 不实现租户自助入驻/注册开店；
- 不在本次引入第三方 IdP（如 Keycloak/LDAP）替换 OFBiz 身份；
- 不改造 CarpAI 外部服务本身，仅统一其入口鉴权与角色授权；
- 不把统一登录做成仅前端隐藏入口的“假统一”：在 Phase 2 换票未完成前，不删除仍被使用的 Medusa/OFBiz 登录能力。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 直接在 Medusa 移除 `/app/login` 造成后台不可用 | Phase 2 与自定义 provider/换票同步上线；先保留回退路径并灰度 |
| OFBiz、Medusa 两套 JWT 不互信 | 统一会话只做服务端换票；短 TTL 一次性交换码；不复用长期 JWT query |
| Medusa 无原生 RBAC | 路由/接口级 role guard + store scope 校验，或在 Phase 1 评估引入 RBAC 模块 |
| 历史账号分散在 OFBiz/Medusa，映射冲突 | 建立唯一映射表 + 迁移脚本 + 冲突报告；先并行双轨，后切换 |
| 端口直连绕过网关 | 生产仅暴露统一域名；`9000/8089` 绑定内网或关闭公网入口；网关访问日志监控 |

## 7. 实施进展（2026-12-26）

| 阶段 | 状态 | 已落地 | 剩余 |
|---|---|---|---|
| Phase 0 登录页改造 | ✅ 已落地 | 左扫码右密码/短信 Tab 布局、SOFBiz 统一品牌文案（回归测试 `scripts/tests/contracts.test.mjs` 用例 18） | — |
| Phase 1 统一会话与角色 | 🟢 核心与三类角色实机冒烟已通过（2026-12-26 补） | OFBiz 角色组 `CARPAI_FACTORY/MERCHANT/BUYER` 种子与 `admin` 初始归属；实体 `CarpaiIdentityMap`、`CarpaiSsoTicket`、`CarpaiAuthAudit`；服务与 REST `POST /rest/carpai/auth/unified-login`、`POST /rest/carpai/auth/sso-exchange`（一次性换票 60s 单次消费、HS256 短期用户 JWT，需 `CARPAI_USER_TOKEN_SECRET`）；Storefront 签名 HttpOnly Cookie `sofbiz_session`、统一定向 `landingPathForRole`、登录优先 OFBiz 账号并回退 Medusa 客户（BUYER）、注册/登录/登出接入统一会话、`GET /api/auth/session` 自检；构建验证：Gradle `compileGroovy` 通过、`check_consistency.py` 通过、Storefront `tsc --noEmit` 仅剩既有 `globals.css` 声明告警 | 三类角色实机登录/越权 403/登出全端失效冒烟；`CARPAI_USER_TOKEN_SECRET` 环境配置；`sofbiz_session` 后端鉴权中间件尚未接入 OFBiz REST |
| Phase 2 下线独立登录 | 🟢 代码与本机实机已收敛（生产网关/CI 切换属部署项，见剩余） | ① OFBiz 新增 `/sso` webapp（`plugins/carpai-erp-bridge/webapp/sso`）：`GET /sso/control/login?ticket=…&next=` 消费一次性换票并调用 `LoginWorker.loginUserWithUserLoginId` 建立 JSESSIONID/externalLoginKey/visit，随后 302 到 `/webtools/control/main`；② `common-controller.xml` 的 `login` 请求映射改为 `unified_login.groovy`：配置 `SOFBIZ_UNIFIED_LOGIN_URL` 后未登录 GET 直接 302 到统一登录（带 `redirect` 回跳），POST 账号口令仍委托原生 `LoginWorker.login` 作为 break-glass；未配置时行为不变；③ Storefront 登录对 FACTORY/MERCHANT 直接把原始 `ssoTicket` 交给 `/sso/control/login`（一次性票据不再被 REST 换 JWT 提前消费），BUYER 仍走 `sso-exchange`；④ **2026-12-27 Medusa Admin SSO 收敛**：新增自定义 redirect auth provider `sofbiz`（`medusa/apps/backend/src/modules/auth-sofbiz`，state 存 cache + 回调地址白名单 + 调 OFBiz `auth/sso-exchange` 换票 + 仅放行 FACTORY/MERCHANT + 要求已绑定 `provider_identity(provider=sofbiz, entity_id=OFBiz userLoginId)`，未绑定不自动建管理员）；`medusa-config.ts` 新增 `SOFBIZ_UNIFIED_LOGIN_URL`/`OFBIZ_REST_BASE`/`SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS` 与收敛开关 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` → 配置 `http.authMethodsPerActor.user=['sofbiz']`（内置 `/auth/user/emailpass` 返回 400 not allowed，dashboard `/app/login` 仅渲染「Continue with SOFBiz 统一登录」按钮），置 `false` 即回退保留 emailpass；⑤ OFBiz 新增 `POST /rest/carpai/auth/sso-ticket`（服务账号 Bearer 补签 60s 单次换票）与 `POST /rest/carpai/auth/bind-medusa`（仅 FACTORY/MERCHANT 可绑定，写 `CarpaiIdentityMap.medusaUserId`），`sso-exchange` 响应补充 `medusaUserId/medusaCustomerId`；⑥ Medusa 新增 `POST /admin/erp/sso/bind`（把当前管理员绑定到 OFBiz 账号：写 OFBiz 映射 + 幂等创建/更新 `provider_identity`，冲突 40907，缺 auth_identity 42238）；⑦ Storefront 新增 `GET /auth/sso/medusa` 转交路由（校验 state/回调白名单 origin 与 `/app/login`、校验统一会话具备 `merchant.admin`（BUYER 拒绝）、服务端用服务令牌向 OFBiz 补签换票后 302 回 Medusa 回调 `?auth_provider=sofbiz&code=<ticket>&state=<state>`）；`/login` 对已持有统一会话的 SSO 回跳直接放行；⑧ 错误码新增 40106/40907/42238 并更新 50202 语义；`backend/.env.template` 与 `storefront/.env.template` 补全配置说明 | **实机冒烟 `plugins/carpai-erp-bridge/smoke/unified-auth-sso-smoke.cjs` 16/16 PASS**（真实 OFBiz admin 账号 + 绑定后的 admin@sofbiz.local）：providers 仅 `sofbiz(redirect)`、emailpass 隐藏且接口被拒（400/403/404）、非法 callback_url 被白名单拒绝、Storefront 未登录 307→`/login?redirect=`、BUYER 角色被拒（回 `/login?error=…`）、非法 callback 被拒、unified-login→ticket、补签换票→Medusa 回调 302（`/app/login?auth_provider=sofbiz&code=…&state=…`）、callback 返回管理员 JWT（actor_id=`user_01MASNYHS5Q7ZAD76T1EJER42B`）、同 ticket 重放被拒、`POST /auth/session` 下发 `connect.sid`、带 Cookie 访问 `/admin/users/me` 200 且为同一管理员、`POST /admin/erp/sso/bind` 幂等重绑 200。**浏览器 E2E**（browser_use 实测 `http://localhost:9000/app`）：自动跳 `/app/login`，页面仅有「Continue with SOFBiz 统一登录」按钮、无任何 email/密码输入框；点击→`http://localhost:8123/login?redirect=…`→输入 admin/ofbiz→落入 `http://localhost:9000/app/orders` 管理后台，再访问 `/app` 仍停留后台 | ① 收敛开关默认关闭（`defineConfig` 默认 `authMethodsPerActor.user=['emailpass']`），本地/演示已在 `backend/.env` 置 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true`；生产与 CI 需先执行绑定再开启（CI 自动化冒烟仍用 emailpass，未切换前保持关闭）；② 本地 HTTP 下发会话 Cookie 需 `MEDUSA_COOKIE_SECURE=false`（生产禁止）；③ SSO state 使用 Medusa cache 模块，多实例部署需 Redis cache 模块；④ 端口 9000/8089 公网收敛为统一域名网关仍在部署清单，未伪称已部署；⑤ break-glass：OFBiz 侧 POST `/webtools/control/login` 原生登录与 Medusa 开关回退保留 |
| Phase 3 权限矩阵与迁移验收 | 🟢 核心验收已实机通过（2026-12-27） | ① **模块/路由级 role guard**：新增 `medusa/apps/backend/src/lib/authz.ts`（角色矩阵与 Storefront `auth-roles.ts` 一致，默认拒绝），`api/middlewares.ts` 挂载 `/admin/*` 全局守卫 `sofbizAdminRoleGuard`：`/admin/erp/*` → `erp.access`，其余 `/admin/*` → `merchant.admin`，`/admin/erp/sso/bind` 引导豁免；未认证交由 Medusa 内置 admin 认证返回 401，已认证但未绑定/角色非法/无 capability 返回 403/40303 并写 `ErpAdminAuditLog(action=authz.deny,target_type=admin_route)`；新增 `GET /admin/erp/authz/me` 诊断当前角色与 capability；② **店铺/主体数据范围**：`enforceChannelStoreScope` 按 `channel.store_profile_id → store_profile.ofbiz_party_id` 校验，覆盖渠道库存/分配/对账/同步/Listing 读写与校验/渠道创建与更新/发布任务（create 绑定 storeProfile 与 publish jobs 同步校验），跨主体返回 403/40303；③ **历史账号迁移**：OFBiz 新增 `GET /rest/carpai/auth/unified-accounts`（仅脱敏邮箱 + sha256 哈希 + `medusaUserId`，不回传明文邮箱/密码），Medusa 新增纯函数 `unified-auth-migration.ts` 与 `scripts/migrate-unified-identities.ts`（默认 dry-run，`MIGRATE_UNIFIED_APPLY=1` 才写 `CarpaiIdentityMap` + `provider_identity(provider=sofbiz)`；冲突类型 `orphan_provider_identity/identity_map_bound_without_provider/duplicate_ofbiz_email/duplicate_medusa_email/missing_auth_identity/ambiguous_auth_identity/user_already_bound/apply_failed`）；本机 dry-run：`totalAccounts=1, alreadyBound=1, conflicts=0`；④ **等保审计抽样**：OFBiz 新增 `GET /rest/carpai/auth/audit-logs`（支持 `eventType/limit`，返回脱敏 `identifierMasked`），冒烟校验成功/失败事件存在、标识含 `*` 且无密码/明文邮箱/令牌字段；⑤ **验证证据**：Medusa 单测 16 suites / 228 tests 全通过（含 `authz.unit.spec.ts`、`unified-auth-migration.unit.spec.ts`）；`unified-auth-authz-smoke.cjs` 30/30 PASS（401/40303、BUYER 与缺失角色拒绝、authz.deny 留痕增量、同主体 200/跨主体读/写/库存/创建渠道 403、OFBiz 审计与账号抽样）；回归 `unified-auth-sso-smoke.cjs` 16/16、`channel-admin-proxy-smoke.cjs` 19/19；`check_consistency.py` CONSISTENCY OK、`secret_scan.py` OK | 🟢 本地并发/审计容量压测与迁移 apply 副本演练已通过（2026-12-27）；真实生产副本 dry-run/apply 与生产网关切换需在生产凭据、备份与副本就绪后执行（runbook 见 `docs/deployment/production-env-checklist.md` §4.1） |

### Phase 3 压测与迁移副本演练补录（2026-12-27）

- **多角色并发/审计容量压测**：新增 `plugins/carpai-erp-bridge/smoke/unified-auth-authz-load.cjs`（仅本地/测试库，显式 `SMOKE_ALLOW_WRITES=1`，非本地库需 `SMOKE_ALLOW_NON_LOCAL=1`）。直连 Medusa 库创建临时 `FACTORY/MERCHANT/BUYER/缺失角色/非法角色` 身份并签发测试 JWT，并发调用真实 `/admin/erp/authz/me`、`/admin/channels`（读）与 `POST /admin/channels`（拒绝写）：
  - Medusa 混合并发 240 请求 / 并发 24：240/240 状态符合预期（0 失败），耗时 5772.31ms，吞吐 41.58 RPS，p50 541.61ms / p95 976.48ms / p99 1084.7ms；120 次拒绝（BUYER/缺失/非法角色）全部写入 `erp_admin_audit_log(action=authz.deny)`，**预期 120 / 实际 120，零丢失**；被拒绝的写请求 `POST /admin/channels` 无任何渠道落库；允许角色无 `authz.deny` 记录。
  - OFBiz 认证审计容量：并发 60 次未知账号登录失败全部返回 401/40105，`CarpaiAuthAudit` 的 `LOGIN_FAILED` total 增量 = 60（零丢失），p50 287.85ms / p95 430.44ms / p99 483.19ms，吞吐 40.67 RPS。
  - 说明：结果为本地单实例、合成身份压测，不能直接代表生产容量；生产需在目标规格复测并接入监控。
- **迁移 apply 本地副本演练**：新增 `plugins/carpai-erp-bridge/smoke/unified-auth-migration-rehearsal.cjs`（仅本地/测试库）。合成一个 OFBiz `CARPAI_MERCHANT` 账号 + 同邮箱 Medusa `user/auth_identity`：
  - dry-run：`totalAccounts=2, migrate=1, alreadyBound=1, conflicts=0`，无副作用（无 `provider_identity` / `CarpaiIdentityMap`）；
  - 真实 apply（`MIGRATE_UNIFIED_APPLY=1`）：7/7 断言 PASS，Medusa 生成 `provider_identity(provider=sofbiz, entity_id=userLoginId, user_metadata.roleTypeId=MERCHANT)`，OFBiz 写入 `CarpaiIdentityMap.medusaUserId` 且审计产生 `IDENTITY_BOUND`；
  - 幂等复跑 dry-run：`alreadyBound=2, migrate=0, conflicts=0`，合成账号识别为 `ALREADY_BOUND`；
  - finally 清理全部合成行（演练后复查 `user`/`auth_identity`/`user_login`/`carpai_identity_map`/`carpai_auth_audit` 残留均为 0）。
- **生产剩余边界**：未连接真实生产副本；上线前必须在生产副本用同一迁移脚本运行 dry-run 并把 `summary.conflicts` 清零、按冲突分类处理后，备份 OFBiz/Medusa 库再执行 apply，步骤见 `docs/deployment/production-env-checklist.md` §4.1。
