# 多渠道平台开放能力调研与准入清单

- **核查日期**：2026-12-27
- **适用范围**：SOFBiz / CarpAI 多渠道路径（Medusa 商品源头 → 多渠道展示 → OFBiz 共享/DEDICATED 库存与订单归因）
- **首发试点**：园区平台（Park Platform）+ 自营站（Self-site / Storefront）
- **证据口径**：仅引用官方开放平台/开发者文档；未获取账号、凭据、接口白名单或类目费率表的结论一律标记 `blocked`，不将 mock/占位适配器等同于“已接入”。本文不构成法律或商务条款承诺，最终以平台协议与商务合同为准。

## 1. 结论总览

| 平台 | 接入定位 | 当前仓库能力 | 授权模式（结论） | 发布 | 库存 | 订单 | 售后 | 主要限制 / 准入 | 结论状态 |
|---|---|---|---|---|---|---|---|---|---|
| 园区平台（首发） | 试点渠道 | `park` 适配器已实现 env HTTP + Webhook HMAC 占位；真实接口未配置 | 待园区提供（大概率 API Token / OAuth，`blocked`） | 需园区接口文档（`blocked`） | 需园区库存推送/回查接口（`blocked`） | 需园区订单回调/拉取协议（`blocked`） | 需园区售后/退货协议（`blocked`） | 真实接口基址/令牌/共享密钥/接口清单/沙箱/限流规则均未提供 | `blocked`（待园区资料） |
| 自营站（首发） | 试点渠道 | `self-site` 适配器已实现本地 Sales Channel/商品投影 + 本地库存投影；Storefront 运行中 | Medusa 管理员会话 / 统一登录 SSO（本地已实现） | 可发布到自营站（依赖 Listing 绑定） | OFBiz 快照实时投影（无需外部 HTTP） | Storefront/Medusa 订单 + OFBiz 归因 | 复用 OFBiz Return/Claim + Medusa 登记流程 | 仍需生产环境 SSO/会话密钥、Storefront 域与部署配置、上线审核与压测 | 代码可用；生产配置 `blocked` |
| 抖音商城（抖店） | 外部平台（下期） | 未注册真实适配器，仅保留 `ChannelAdapter` 接口 | 抖店开放平台应用 + 商家授权（自研/服务商），需 app_id/app_secret 与授权店铺 | 商品 API（如 `/product/addV2`、发布 schema/规则查询），需类目资质 | 库存查询/同步/修改 API（多仓/区域库存） | 订单列表/详情/发货等订单 API | 售后列表/退款/售后处理 API | 需应用审核、软件著作权等材料（服务商）、类目资质、消息推送 IP/回调配置、限流配额以平台为准 | `blocked`（无账号/应用/资质） |
| 淘宝/天猫 | 外部平台（下期） | 未注册真实适配器 | OAuth 2.0 授权（授权码换 access token/session key），需 AppKey/AppSecret 与卖家授权 | 商品上架/编辑/查询 API（如 `taobao.item.update.listing`、`taobao.item.seller.get`） | 宝贝/SKU 库存修改 API（全量/增量） | 订单查询/增量订单 API（`taobao.trades.sold.get` 等） | 退货退款/售后 API（淘宝天猫统一套件） | 需开放平台应用审核、类目资质、授权有效期/续期；TMC 消息推送有流控与确认量限制 | `blocked`（无账号/应用/授权） |
| 京东（JD） | 外部平台（下期） | 未注册真实适配器 | OAuth2.0 / 宙斯开放平台授权，AccessToken 有有效期（IOP 文档示例 24h + RefreshToken 7 天，需按实际接入文档核对） | 商品接口（POP/SOP 等业务模式不同） | 批量库存查询/更新接口 | 订单查询/发货/面单等订单 API | 售后属性查询、申请售后等售后 API | 需开发者注册、创建应用、发布上线、类目资质；接口有流量/每日调用配额（IOP 接入指南与各 API 文档为准） | `blocked`（无账号/应用/资质） |
| Google Merchant Center | 海外商品目录/购物广告（下期） | 未注册真实适配器 | Google Cloud 服务账号/OAuth + Merchant Center 账号访问权限，需 accountId | Merchant API Products（productInputs/products，支持高频率价格/库存更新） | Merchant API Inventories（regional/local inventories 价格与库存） | 非交易型订单管理 API；Merchant API 提供 Order Tracking 等，交易与售后在商家自有站/渠道完成 | 无通用退款/退货交易 API；售后由商家自有系统处理 | 配额按方法/每日与每分钟限制（每日配额 UTC 12:00 重置），需账号/Feed/政策合规；购物广告费用另计 | `blocked`（无 Merchant Center/Cloud 账号） |

## 2. 首发试点平台：缺口与准入清单

### 2.1 园区平台（Park Platform）

**已有实现（仓库证据）**

- 适配器：`medusa/apps/backend/src/lib/channel-hub/adapters.ts` 的 `park` 适配器，仅在配置 env 后调用真实 HTTP；未配置时返回失败，不伪造 `ONLINE`。
- 契约：`contracts/mappings/multi-channel.md` §5/§6/§9；配置占位与运行手册见 `docs/deployment/production-env-checklist.md`。
- 冒烟：`channel-hub-smoke.cjs` 中 `park.realAdapter` 因未配置 `CHANNEL_PARK_API_BASE` 标记 `blocked`；mock/park 占位验证不等同于园区真实联调。

**待补齐（全部 `blocked`）**

| 项目 | 需要的资料/凭据 | 验证计划 |
|---|---|---|
| 授权 | 园区开放平台接入说明：鉴权方式（API Token / OAuth2 / 签名算法）、沙箱/生产地址、Token 有效期与刷新规则 | 获取沙箱后配置 `CHANNEL_PARK_API_BASE`/`CHANNEL_PARK_API_TOKEN`（或 `credentialsRef` 指向的凭据）；先跑只读健康检查与鉴权失败用例 |
| 商品发布 | 商品/类目/属性/图片 schema、审核规则、上下架/改价接口、发布幂等键约定 | 使用测试商品走 `validateListing → publishListing → 状态回查`，确认失败码映射（`REJECTED` vs `FAILED`） |
| 库存 | 库存查询/推送接口、SKU 映射规则、批次/区域仓语义、限流与批量协议 | 用 `stock-sync` 推送与回查比对；验证版本/幂等/失败重试与对账 `STOCK_PUSH_LAG` |
| 订单 | 订单回调签名算法/事件列表、订单拉取分页与增量水位、取消/改址/发货协议 | 回调验签（HMAC）、重复回调幂等、平台有单未入账 `PLATFORM_NOT_POSTED` 对账演练 |
| 售后 | 退款/退货/换货事件与状态字段、与 OFBiz Return/Claim 的映射 | 沙箱售后单回放，验证 Medusa 登记 → OFBiz 执行 → 状态回传 |
| 限制与费用 | 限流 QPS/日配额、回调重试策略、接口/入驻/结算费用清单、SLA | 压测与故障注入；把限流值落入配置与队列背压策略（`42903`） |
| Webhook | 共享密钥或公钥、签名头名称、时间戳防重放窗口 | 配置 `CHANNEL_PARK_WEBHOOK_SECRET`（或复用 `OFBIZ_WEBHOOK_SECRET`），跑篡改体/错签名 40101 用例 |

### 2.2 自营站（Self-site / Storefront）

**已有实现**

- `self-site` 适配器：Listing 校验与发布绑定 Medusa Sales Channel/展示字段投影；`pushStock` 记录本地同步状态（OFBiz 快照实时投影，不调用外部 HTTP）。
- Storefront 统一登录转交链路与 Medusa SSO 已在本地验证（见 `unified-auth-sso-smoke.cjs` 相关记录）；订单归因与库存扣减走 OFBiz。

**待补齐（生产配置 `blocked`）**

- 生产 `SOFBIZ_SESSION_SECRET`、`SOFBIZ_MEDUSA_LOGIN_CONVERGE` 启用顺序与账号绑定（先绑定后开启收敛）。
- 生产域名、HTTPS、Storefront/Medusa 反向代理与 CORS 同源配置。
- 生产库存投影一致性校验（Storefront 展示库存与 OFBiz 快照对账）与缓存失效策略。
- 上线前演练：并发下单/释放、支付回调重放、直播/增长模块流量隔离。

## 3. 外部平台六项结论与来源

> 说明：以下外部平台结论仅用于准入评估与下期范围规划；当前仓库均未持有账号/应用/凭据，因此全部接入项为 `blocked`，不得在演示或验收中宣称“已对接”。

### 3.1 抖音商城（抖店开放平台）

| 维度 | 结论 | 来源/核查日期 |
|---|---|---|
| 授权 | 开放平台应用（自研商家或软件服务商）+ 商家店铺授权；需 `app_id/app_key`、`app_secret` 与授权管理；服务商应用可能要求软件著作权等主体一致材料 | 抖店开放平台接入指南 <https://op.jinritemai.com/docs/guide-docs/130/583>（核查 2026-12-27） |
| 发布 | 支持商品同步/查询/修改/删除等能力，商品发布如 `/product/addV2`、商品发布 schema 与发布规则查询；平台会校验类目、主图、发货时效、资质等规则 | 抖店开放平台文档中心 <https://op.jinritemai.com/docCenter>、API 列表 <https://op.jinritemai.com/docs/guide-docs/84/7277>（核查 2026-12-27） |
| 库存 | 支持多渠道/区域库存查询、同步、修改；即时零售场景有商品管理与库存同步方案 | 抖店开放平台首页 <https://op.jinritemai.com/components/tag/>、即时零售方案 <https://op.jinritemai.com/docs/guide-docs/1600/6537>（核查 2026-12-27） |
| 订单 | 支持店铺订单展示、打单、发货、修改收货地址等；订单列表/详情 API（如 `/order/searchList`） | 抖店开放平台 <https://op.jinritemai.com/components/tag/>、API 列表 <https://op.jinritemai.com/docs/guide-docs/84/7277>（核查 2026-12-27） |
| 售后 | 提供售后退款 API（售后列表、订单售后查询/处理等）；逆向处理属于服务商/ERP 能力 | API 列表 <https://op.jinritemai.com/docs/guide-docs/84/7277>（核查 2026-12-27） |
| 限制/费用/准入 | 需应用审核与店铺授权；消息推送/SPI 存在出口 IP 与服务机房升级要求（2026-08-06 起按公告配置正向代理/IP）；限流配额、类目保证金、技术服务费与佣金以平台规则/协议为准，未获取具体类目费率（`blocked`） | 开放平台 IP/消息推送公告 <https://op.jinritemai.com/docs/notice-docs/5/8450>、店铺服务协议 <https://school.jinritemai.com/doudian/web/article/106972>（核查 2026-12-27） |

**接入所需 env/凭据/资质（规划，禁止写入仓库）**

- `DOUYIN_APP_KEY` / `DOUYIN_APP_SECRET`、店铺授权 `access_token`/`refresh_token`、`shop_id`。
- 应用类目资质、商标/类目资质文件、软件著作权（若以服务商接入）、IP 白名单/正向代理配置。
- 验证计划：OAuth 授权与刷新 → 商品 schema 预检 → 测试商品发布 → 库存同步与回查 → 订单回调/拉取 → 售后单回放 → 限流与重放演练。

### 3.2 淘宝/天猫（淘宝开放平台）

| 维度 | 结论 | 来源/核查日期 |
|---|---|---|
| 授权 | OAuth 2.0：引导用户授权获取 `code`（`https://oauth.taobao.com/authorize`），再以 `AppKey/AppSecret` 换取 access token/Session Key；需应用审核与卖家授权，授权有效期按应用订购/授权状态管理 | 淘宝开放平台授权文档 <https://open.fliggy.com/docs/doc.htm?treeId=813&articleId=102635&docType=1>、授权有效期说明 <https://developer.alibaba.com/docs/doc.htm?articleId=120&docType=1>（核查 2026-12-27） |
| 发布 | 商品上架/编辑/查询 API（如 `taobao.item.update.listing`、`taobao.item.seller.get`、`taobao.items.onsale.get`）；天猫/淘宝类目与商品发布规则需遵循平台资质要求 | 淘宝开放平台商品与库存 API 文档 <https://developer.alibaba.com/docs/doc.htm?treeId=780&articleId=118848&docType=1>（核查 2026-12-27） |
| 库存 | 支持宝贝/SKU 库存全量或增量修改（`taobao.item.quantity.update`、`taobao.skus.quantity.update`、`tmall.item.quantity.update`） | 库存修改 API <https://open.alitrip.com/docs/api.htm?apiId=10591>、SKU 库存 API <https://developer.alibaba.com/docs/api.htm?apiId=21169>、商品/库存 API 列表 <https://developer.alibaba.com/docs/doc.htm?treeId=780&articleId=118848&docType=1>（核查 2026-12-27） |
| 订单 | 支持三个月内在线订单查询与增量同步（`taobao.trades.sold.get`、`taobao.trades.sold.increment.get` 等），订单状态/发货/改址等按订单 API 套件 | 淘宝开放平台订单同步说明 <https://jaq-doc.alibaba.com/docs/doc.htm?treeId=1&articleId=118848&docType=1>（核查 2026-12-27） |
| 售后 | 天猫与淘宝退货退款 API 统一对外开放，覆盖退款/退货退款流程；平台建议除系统对接外保留客服沟通确认以降低资损/投诉 | 淘宝退货退款 API 说明 <https://developer.alibaba.com/docs/doc.htm?articleId=102594&docType=1>（核查 2026-12-27） |
| 限制/费用/准入 | 应用需审核与类目资质；TMC 消息服务存在推送量与确认量流控，需控制机器数/流控值并处理重发；接口流量配额、保证金、技术服务费与佣金以类目和协议为准（具体费率 `blocked`） | TMC 流控说明 <https://developer.alibaba.com/docs/doc.htm.htm?articleId=101663&docType=1&treeId=2>、授权文档（同上）（核查 2026-12-27） |

**接入所需 env/凭据/资质（规划）**

- `TAOBAO_APP_KEY` / `TAOBAO_APP_SECRET`、授权回跳地址、卖家 `session_key`/`refresh_token`、`shop_id`。
- 开放平台应用类目权限（商品/库存/订单/退款）、类目资质与品牌授权。
- 验证计划：OAuth 回调 → sandbox 商品发布/编辑 → SKU 库存全量/增量 → 订单增量水位 → 退款/退货单状态回放 → TMC 流控与重试验证。

### 3.3 京东（JD 开放平台 / 宙斯）

| 维度 | 结论 | 来源/核查日期 |
|---|---|---|
| 授权 | 宙斯开放平台基于 OAuth2.0 授权；接入方需注册开发者、创建应用、发布上线；IOP 文档说明 AccessToken 有效期（示例 24h，RefreshToken 7 天）及刷新/重新登录机制 | 宙斯开发者中心 <https://jos.jd.com/api/>、IOP 获取 Access Token <https://opendoc.jd.com/iopv2/iopv2/%E6%8E%88%E6%9D%83/%E8%8E%B7%E5%8F%96%20Access%20Token.html>、IOP 对接指南 <https://static-iop.jd.com/>（核查 2026-12-27） |
| 发布 | POP/SOP 等业务模式提供商品管理接口；具体商品发布/上下架接口按业务模式与类目权限申请 | 商家帮助中心 API 列表 <https://help.jd.com/oapihelp/question-557.html>、宙斯开发者中心 <https://jos.jd.com/api/>（核查 2026-12-27） |
| 库存 | 支持批量查询指定区域库存（最多返回 200，超过 200 返回“有货”语义）；库存更新接口按 IOP 库存 API 文档 | IOP 查询商品库存 <https://opendoc.jd.com/iopv2/iopv2/%E5%BA%93%E5%AD%98/%E6%9F%A5%E8%AF%A2%E5%95%86%E5%93%81%E5%BA%93%E5%AD%98.html>（核查 2026-12-27） |
| 订单 | 提供订单 API（单个订单详情、面单打印、SOP/LBP 出库等）；具体字段与出库模式相关 | 商家帮助中心 API 列表 <https://help.jd.com/oapihelp/question-557.html>、IOP 文档 <https://opendoc.jd.com/iopv2/iopv2/>（核查 2026-12-27） |
| 售后 | 提供查询商品售后属性（可售后数量/退换修类型/返回方式）、申请售后等接口，申请前需校验可售后与售后类型 | 查询商品售后属性 <https://opendoc.jd.com/iopv2/iopv2/%E5%94%AE%E5%90%8E2/%E6%9F%A5%E8%AF%A2%E5%95%86%E5%93%81%E5%94%AE%E5%90%8E%E5%B1%9E%E6%80%A7.html>、申请售后 <https://opendoc.jd.com/iopv2/iopv2/%E5%94%AE%E5%90%8E/%E7%94%B3%E8%AF%B7%E5%94%AE%E5%90%8E.html>（核查 2026-12-27） |
| 限制/费用/准入 | 需开发者注册、应用创建/测试/发布；接口有调用流量控制，IOP 接入指南提到应用未发布/发布后配额差异（健康开放平台示例：未发布 500 次/日、发布后 30 万次/日，具体以实际平台/应用为准）；保证金、平台使用费与佣金按类目协议（`blocked`） | IOP 对接指南 <https://static-iop.jd.com/>、京东健康开放平台常见问题 <https://open.healthjd.com/docs/common/>、宙斯开发者中心 <https://jos.jd.com/api/>（核查 2026-12-27） |

**接入所需 env/凭据/资质（规划）**

- `JD_APP_KEY` / `JD_APP_SECRET`、`access_token`/`refresh_token`、商家 `pin`/店铺标识、业务模式（SOP/LBP 等）。
- 应用上线审核、类目/品牌资质、接口权限包。
- 验证计划：OAuth 取票与刷新 → 库存批量查询 → 商品发布/上下架 → 订单与面单/出库 → 售后属性/申请回放 → 配额与限流压测。

### 3.4 Google Merchant Center（Merchant API）

| 维度 | 结论 | 来源/核查日期 |
|---|---|---|
| 授权 | 需 Google Cloud 项目与服务账号/OAuth 访问 Merchant Center 账号（`accountId`）；Merchant API 为新一代接口（旧 Content API 迁移以官方时间表为准） | Merchant API 概览 <https://developers.google.cn/merchant/api/overview>、Merchant API 设计 <https://developers.google.cn/merchant/api/design>（核查 2026-12-27） |
| 发布 | Products 子 API 支持插入、修补（含高频价格/库存更新）、删除 productInputs，并检索处理后 products 与审批状态 | Merchant API 概览 <https://developers.google.cn/merchant/api/overview>（核查 2026-12-27） |
| 库存 | Inventories 子 API 支持门店级/地区级价格与库存插入（或替换）、列出、删除；LFP 支持 POS 伙伴 Feed | Merchant API 概览 <https://developers.google.cn/merchant/api/overview>（核查 2026-12-27） |
| 订单 | Merchant API 不提供通用交易订单管理/退款接口；设计文档仅列 Order tracking（历史订单跟踪数据用于配送估算）等，交易与售后在商家自营站/渠道完成 | Merchant API 设计 <https://developers.google.cn/merchant/api/design>、概览（同上）（核查 2026-12-27） |
| 售后 | 无通用退款/退货交易 API；如使用自营站或第三方结算，售后由商家系统处理并遵守 Merchant Center 政策 | Merchant API 设计 <https://developers.google.cn/merchant/api/design>（核查 2026-12-27） |
| 限制/费用/准入 | 配额按方法统计，分每日配额（UTC 12:00 重置）与每分钟限制，需在客户端主动限流；具体配额随账号/offer 规模由平台分配；Merchant Center 账号需政策合规与 Feed/店铺验证；免费商品列表与购物广告费用规则以 Google 官方为准（具体账号配额/费用 `blocked`） | 配额与限制 <https://developers.google.cn/merchant/api/guides/quotas-limits>、配额重置与每分钟限制 <https://developers.google.cn/merchant/api/guides/quotas-limits/quotas>（核查 2026-12-27） |

**接入所需 env/凭据/资质（规划）**

- Google Cloud 项目、服务账号 JSON 密钥（存储于 `.carpai/local-secrets/` 等忽略目录）、Merchant Center `MERCHANT_ACCOUNT_ID`、目标国家/语言/Feed Label。
- Merchant Center 账号审核、网站/店铺验证、退换货与配送政策配置、商品数据规范。
- 验证计划：只读 products/inventories 查询 → productInput 插入/修补 → 区域库存更新 → 审批状态/错误回读 → 配额监控与退避。

## 4. 与现有 `ChannelAdapter` 接口的能力映射

当前 `ChannelAdapter`（`medusa/apps/backend/src/lib/channel-hub/types.ts`）包含 `validateListing`/`publishListing`/`unpublishListing`/`pushStock`/`verifyWebhook`/`parseWebhook`，已满足 Task 3 的发布、库存推送与回调验签试点。对接外部平台时的差距：

| 能力 | 现有接口可复用性 | 需要扩展/新增 |
|---|---|---|
| 商品发布 | `validateListing`/`publishListing` 可复用 | 平台类目/属性 schema 预检、图文/视频素材规范、草稿与审核中状态、平台专属错误码映射 |
| 库存同步 | `pushStock` 可复用 | 平台批量/增量接口、区域/多仓映射、限流队列与重试退避、平台回查校验 |
| 授权 | 无 | 统一 `ChannelCredentialProvider`（OAuth2 授权/刷新、Token 缓存、加密存储、授权失效告警）；禁止把 token 写入 Listing/Outbox |
| 订单归因/拉取 | 仅 Webhook 验签/解析，无可复用订单拉取 | 新增 `fetchOrders`/`ackWebhook`/`normalizeOrder` 契约或独立 `ChannelOrderSyncAdapter`，对应 `PLATFORM_NOT_POSTED` 对账 |
| 售后 | 无 | 售后事件归一化（退款/退货/换货）与 OFBiz Return/Claim 映射、状态回传适配器 |
| 回调 | `verifyWebhook`/`parseWebhook` 可复用 | 各平台签名算法差异（HMAC/时间戳/公钥）、重放窗口、响应体格式（部分平台要求特定 JSON/文本） |
| 限流/稳定性 | 当前仅本地表与简单重试 | 分布式限流/队列（Redis）、退避与熔断、死信重放、配额观测 |
| 商品/库存对账 | `reconcileSummary` 已支持本地/平台订单输入 | 平台订单/商品状态拉取适配；平台审批状态与本地 Listing 状态差异分类 |

## 5. 当前仓库能力差距

1. **仅有 mock/park 占位与 self-site 本地投影**：抖音/淘宝/京东/Google Merchant 均无真实适配器、凭据与联调证据（`blocked`）。
2. **无统一 OAuth/Token 管理**：外部平台授权、刷新、失效重试尚未建模；生产需要加密存储与轮换策略。
3. **无平台订单/售后拉取能力**：现有 Webhook 只完成验签与入箱，未实现平台订单列表/增量拉取与售后状态回传；三方对账的平台侧目前只能 `blocked`。
4. **类目/资质校验与平台发布 schema 缺失**：外部平台商品发布普遍需要类目属性、资质与审核结果回读，当前仅本地 Listing 预检。
5. **限流与配额治理不足**：本地 mock 无真实平台限流；需要 Redis 限流/队列、平台配额观测与告警。
6. **园区侧资料缺失**：`CHANNEL_PARK_API_BASE`/`CHANNEL_PARK_API_TOKEN`/`CHANNEL_PARK_WEBHOOK_SECRET` 与真实接口文档均未提供。
7. **自营站生产配置未闭环**：统一登录收敛开关、生产域名/HTTPS、库存投影缓存一致性与压测仍待上线前完成。

## 6. 建议下一期范围（按优先级）

1. **P0 园区平台 + 自营站试点收口**：拿到园区接口文档/沙箱后替换 `park` 占位，完成真实联调、Webhook 验签、对账平台侧；自营站完成生产 SSO、域名与库存投影校验。
2. **P1 凭证与回调基础设施**：统一 OAuth/Token 管理、密钥只存忽略目录/密钥管理服务、回调验签组件与重放保护、平台专属限流与队列。
3. **P1 订单/售后同步适配层**：选择 1 个外部平台（建议先抖音或淘宝，依据商家已有店铺与资质）落地订单拉取、库存同步、售后事件映射与三方对账平台侧；先只读/沙箱验证，再灰度。
4. **P2 多平台扩展**：沉淀通用 `ChannelOrderSyncAdapter`/`CategorySchemaProvider`/`RateLimitPolicy`，再接入京东与 Google Merchant；Google Merchant 仅做商品目录/库存同步，不纳入交易订单/售后闭环。
5. **P2 测试与准入**：每个平台建立“凭据不入库、沙箱联调、故障注入、配额压测、回滚演练”准入清单；未通过前在 Admin 显示 `blocked/未接入`，禁止伪造成功。

## 7. 证据与限制

- 外部平台资料均来自公开官方文档页面（上文链接），核查日期 2026-12-27；平台规则、费率、配额与接口字段可能变化，动手接入前需再次核对官方文档与合同。
- 本轮未获取任何外部平台账号/应用/凭据，也未调用真实外部平台接口；所有外部平台及园区真实接口均为 `blocked`。
- 内部实现证据见 `.trae/specs/multi-channel-hub/tasks.md`、`contracts/mappings/multi-channel.md`、`plugins/carpai-erp-bridge/smoke/channel-*.cjs` 与 `medusa/apps/backend/src/lib/__tests__/channel-reconcile.unit.spec.ts`。
