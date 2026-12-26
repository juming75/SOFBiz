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
| Phase 1 统一会话与角色 | 🟡 核心已实现，未完成实机冒烟 | OFBiz 角色组 `CARPAI_FACTORY/MERCHANT/BUYER` 种子与 `admin` 初始归属；实体 `CarpaiIdentityMap`、`CarpaiSsoTicket`、`CarpaiAuthAudit`；服务与 REST `POST /rest/carpai/auth/unified-login`、`POST /rest/carpai/auth/sso-exchange`（一次性换票 60s 单次消费、HS256 短期用户 JWT，需 `CARPAI_USER_TOKEN_SECRET`）；Storefront 签名 HttpOnly Cookie `sofbiz_session`、统一定向 `landingPathForRole`、登录优先 OFBiz 账号并回退 Medusa 客户（BUYER）、注册/登录/登出接入统一会话、`GET /api/auth/session` 自检；构建验证：Gradle `compileGroovy` 通过、`check_consistency.py` 通过、Storefront `tsc --noEmit` 仅剩既有 `globals.css` 声明告警 | 三类角色实机登录/越权 403/登出全端失效冒烟；`CARPAI_USER_TOKEN_SECRET` 环境配置；`sofbiz_session` 后端鉴权中间件尚未接入 OFBiz REST |
| Phase 2 下线独立登录 | 🟡 OFBiz 侧已收敛；Medusa 后台登录页仍保留 | ① OFBiz 新增 `/sso` webapp（`plugins/carpai-erp-bridge/webapp/sso`）：`GET /sso/control/login?ticket=…&next=` 消费一次性换票并调用 `LoginWorker.loginUserWithUserLoginId` 建立 JSESSIONID/externalLoginKey/visit，随后 302 到 `/webtools/control/main`；② `common-controller.xml` 的 `login` 请求映射改为 `unified_login.groovy`：配置 `SOFBIZ_UNIFIED_LOGIN_URL` 后未登录 GET 直接 302 到统一登录（带 `redirect` 回跳），POST 账号口令仍委托原生 `LoginWorker.login` 作为 break-glass；未配置时行为不变；③ Storefront 登录对 FACTORY/MERCHANT 直接把原始 `ssoTicket` 交给 `/sso/control/login`（一次性票据不再被 REST 换 JWT 提前消费），BUYER 仍走 `sso-exchange` | `SOFBIZ_UNIFIED_LOGIN_URL`（如 `http://127.0.0.1:8123/login`）与 `CARPAI_USER_TOKEN_SECRET` 需在启动 OFBiz 时注入；本机冒烟 7/7 PASS：unified-login→ticket、`/sso` 302+JSESSIONID、带会话访问 `/webtools/control/main` 200、同票重放 302 `error=exchange_failed`、未登录 `/webtools/control/login` 302 到 `:8123/login?redirect=…`、legacy POST 仍可登录 | Medusa Admin 自带 `/app/login` 登录页仍存在：Medusa 2.23 的 dashboard 登录页为内置前端，无法通过配置替换/隐藏。彻底收敛需自定义 Admin UI 或网关层把 `/app/*` 统一挡在 SOFBiz 登录后（部署项），在完成前不得对外宣称“Medusa 独立登录已下线” |
| Phase 3 权限矩阵与迁移验收 | 🟡 矩阵与懒迁移已落地 | `auth-roles.ts` 三类角色 × 六项 capability 权限矩阵（默认拒绝）、`pickPrimaryRole`；登录成功懒登记 `CarpaiIdentityMap`（唯一索引 userLoginId）与脱敏 `CarpaiAuthAudit` 审计 | 模块/路由级 role guard 接入各写接口；历史账号批量迁移脚本与冲突报告；越权/越店用例与等保审计抽样证据 |
