# 平台商家入驻（Merchant Onboarding）蓝图与 ONB-1 规格

- 状态：**Draft v0.1，待评审**（本轮只产出蓝图/规格，不写实现代码）
- 日期：2026-12-29
- 参考产品：天猫/淘宝商家入驻（`zhaoshang.tmall.com` 四步流程 + 旗舰店/专卖店/专营店/卖场店型）
- 关联技能：`ofbiz-contract-check`（四方契约一致性）、`local-stack-recovery`（本地环境/证书/冒烟）
- 关联文档：[平台开发计划](../../../docs/blueprints/ofbiz-medusa-platform-plan.md)、[经销商裁剪矩阵](../../../docs/blueprints/dealer-edition-trim-matrix.md)、[D1 租户模式契约](../../../contracts/mappings/dealer-tenant-mode.md)、[M3 B2B 规格](../platform-m3-b2b/spec.md)、[统一登录规格](../sofbiz-unified-auth/spec.md)

---

## 0. 已确认的评审决策（2026-12-29 用户选择）

| 决策点 | 结论 |
|---|---|
| 本轮交付 | 先出蓝图/规格文档，评审通过后再编码（本文件） |
| 商家口径 | **新增「平台入驻卖家」主体**（Marketplace Seller），与现有 `FACTORY` 工厂、`CARPAI_DEALER` 经销商、园区服务商并存，不把经销商建档改名为入驻 |
| 权威落点 | **OFBiz 为权威**：申请/资质/审核/账号/主体/店铺落 OFBiz 实体与 Groovy/REST；Medusa 只做 BFF、招商/申请页与 Admin 审核 UI；沿用「OFBiz 业务权威、Medusa 渠道」硬边界 |
| 首期尺度 | **B2B 简化版（ONB-1）**：企业资质 + 经营类目 + 3 类店铺 + 审核开通闭环；品牌授权层级校验、保证金/佣金分账、新商成长体系放 ONB-2/3 |

---

## 1. 背景与完整度结论（2026-12-29 实测）

### 1.1 天猫参考模型拆解

- **流程四步**：① 提交入驻材料（登录后填品牌/类目/营业执照，约 2 小时）→ ② 平台审核（3–5 工作日，品牌评估 + 资质审核）→ ③ 完善信息（激活账号、绑定企业支付、缴存基础费用）→ ④ 店铺上线（开店 + 新商成长帮扶）。
- **店铺四型**：旗舰店（自有品牌/独占授权）、专卖店（单品牌普通授权）、专营店（同一经营大类 ≥2 品牌）、卖场（服务类商标多品牌）。
- **配套**：招商首页（流程/材料与费用/行业热招/新商成长/FAQ/下载千牛）、材料清单查询、费用测算、审核进度通知、成长中心。

### 1.2 本仓完整度：Medusa 原生不具备，整条入驻链路基本空白

- **Medusa 2.23.1 是单商户内核**：`medusa/apps/backend/package.json` 仅官方核心 + `@medusajs/draft-order`，无 marketplace/vendor/seller 插件；`medusa_cn` 库 180 张 public 表中无卖家/入驻申请/资质/保证金/钱包/打款表，只有单店 `store`（Default Store）与 M3 的 `store_profile`、`order_store_split`、`settlement_statement`（后三者当前 **0 行**）。
- **商户后台禁止自注册**：`medusa/apps/backend/src/modules/auth-sofbiz/services/sofbiz.ts` 统一登录模块明确不支持商户后台单独注册；Medusa Admin 仅保留「Continue with SOFBiz 统一登录」，换票要求 `merchant.admin`。
- **M3 明确不做自助入驻**：`.trae/specs/platform-m3-b2b/spec.md` 写明四个店铺由种子数据维护、不实现租户自助入驻。现有 6 个 `ProductStore`（9000 + M3_CTN/CBL/SEN/STL + SmokeRaceStore）的 `pay_to_party_id` 全为空。
- **OFBiz 运行库无入驻业务表**：47 张 `carpai_*` 表中无申请单/资质件/保证金表；CARPAI 业务主体仅 `CARPAI_DLR_DEMO` 一个 Party；已有 8 个 CARPAI 安全组（`CARPAI_FACTORY/MERCHANT/BUYER/DEALER/FAC_ADMIN/INV_ADJUSTER/LIVE_ADMIN/PRC_APPROVER`）。
- **前端无招商/入驻/卖家工作台**：storefront 25 个页面均为买家侧（shop/products/cart/checkout/account/order/live/quote/guides/assistant 等），无 `/sell`、无多步申请、无进度查询；Medusa Admin 定制页仅有 `erp`、`growth`、`live` 三个域。
- **D1 不是入驻流程**：`carpaiUpsertTenantProfile` 是平台管理员对**已存在 party** 的模式建档（`FACTORY/DEALER`），无申请/资质/审核/开店编排。

### 1.3 可复用资产（不是零起步）

| 能力 | 现成资产 | 复用方式 |
|---|---|---|
| 主体/账号/权限 | OFBiz `Party/PartyGroup/PartyRole/UserLogin/UserLoginSecurityGroup/SecurityGroup`；8 个 CARPAI 组；D1 已实测建 UserLogin + 组绑定（主键 `fromDate` 非空） | 审核通过后开通企业主体与卖家账号 |
| 企业资质底座 | 标准实体 `PartyQual/PartyQualType/PartyIdentification/PartyTaxAuthInfo`；附件可走 OFBiz Content/DataResource | 资质件存储与证照编号，新申请单聚合引用 |
| 审核状态机范式 | 合规域 `carpaiSubmitComplianceReview`/`carpaiReviewComplianceRule`（Groovy）+ Medusa `src/api/admin/growth/compliance/rules/[ruleId]/submit-review|review/route.ts`，含 reviewer 治理、审计、错误码 40912/42253 | 照搬「提交→受理/补正→通过/驳回→审计」结构 |
| 审计 | `carpai_auth_audit`（event_type/result/created_date）、`entity_audit_log` | 新增 `ONB_*` 审计事件 |
| 多店/拆单/结算 | M3 `store-profile` 模块、`m3-multi-store.ts`、`order_store_split`、M4 `settlement_statement` 与对账 API | 开店后交易与结算直接接入 |
| 主体级越权守卫 | `medusa/apps/backend/src/lib/authz.ts` 的 party/store scope 校验（不一致返回 40303）；`src/lib/auth-roles.ts` 三角色矩阵 | 申请单归属与卖家店铺隔离 |
| 开店后经营能力 | Channel Hub、直播（一店一直播间）、growth 卖家健康/利润/合规/RFQ/AI 助理、M10 消息 | 入驻后工作台与成长体系（ONB-2/3） |
| 产品形态参考（异仓） | **Sofpark 仓** `D:\studying\Carpfamily\Sofpark`：M13 园区服务商 8 类入驻（`server/crates/infra-storage/migrations/20261215000019_m13_service_providers.sql`）、T10/M9 合作申请（`server/crates/api-gateway/src/routes/cooperation.rs`）、Admin 审核页、Taro 小程序申请页、`上线资质与模板审核检查清单.md` | 仅作 UX/状态机/材料清单参考；独立 PG 与 Rust 服务，**不与本仓共享数据**，不计入 Medusa 完整度 |

### 1.4 边界提醒

- 业务 BP `docs/business/zhuanghang-revival-bp-v1.0.html` 中的「商户/招商/服务商入驻」主要指庄行古镇街区与园区运营（SOFPARK 域）；本规格是**线上工业品平台的多卖家入驻**，两者主体与交易链路不同，未来可经集成层联动但不合并权威。
- 工作区存在大量并行会话改动（直播、D2–D5、warehouse、Sofpark 等）。本规格只规划新文件与**明确登记的共享文件增量**；实施时禁止 `git add -A`，共享文件按 hunk 拆分，用户未要求不提交。

---

## 2. ONB-1 目标与非目标

### 2.1 目标（本地可演示的端到端闭环）

1. 买家/访客可访问招商首页 `/sell`，看懂四步流程、3 类店铺、所需材料与费用口径、FAQ。
2. 经办人登录统一账号后可填写并提交 B2B 入驻申请：企业主体信息 + 统一社会信用代码 + 联系人 + 经营类目 + 店型 + 资质附件元数据（至少营业执照），支持草稿与进度查询、审核补正。
3. 平台审核员在 Medusa Admin「入驻审核」台完成 受理 →（补正）→ 通过/驳回，全过程状态机合法迁移、留痕、可审计。
4. 审核通过后**幂等开通**：企业 Party + `MARKET_SELLER` 角色 + 卖家 UserLogin/安全组 + `CarpaiTenantProfile(SELLER)` + `ProductStore`（`payToPartyId` 指向企业）+ Medusa `store_profile` 投影。
5. 新卖家账号可经 `/rest/auth/carpai/token` 换 JWT 并访问其店铺作用域接口；越权与非法状态迁移返回契约错误码。
6. 契约四方一致（servicedef ↔ Groovy ↔ REST ↔ OpenAPI），`ofbiz-contract-check` 通过；错误码登记 §2.13；HTTP 冒烟与浏览器证据齐备。

### 2.2 非目标（ONB-1 明确不做）

- 不做天猫完整品牌评估模型、商标/授权链验真、类目资质矩阵后台化（首期材料清单可配置文件/枚举，不做规则引擎）。
- 不做保证金、入驻费/年费、平台佣金扣点、多方分账/二清、企业支付宝/微信支付绑定（ONB-3，需财务与法务方案）。
- 不做电子合同/电子签章（首期静态《入驻协议》勾选 + 留痕；Agreement 实体与签二期）。
- 不做短信/邮件/公众号通知真实下发（ONB-2 接 M10 消息通道；ONB-1 仅写审计与站内状态）。
- 不做卖家完整工作台、商品批量发布、店铺首页/二级域名、新商成长任务/考试（ONB-2）。
- 不做第三方工商/USCC/银行卡验真、OCR、病毒扫描（预留接口位）。
- 不改动 Sofpark 仓与并行会话切片；不把 Medusa 单店 `store` 改造为多商户内核（多店沿用 M3 `store_profile` 逻辑店铺路线）。

---

## 3. 角色与账号口径

### 3.1 新增角色（与既有体系并存）

| 角色码 | 载体 | 含义 | 首期权限边界 |
|---|---|---|---|
| `MARKET_SELLER` | OFBiz `RoleType` + `SecurityGroup CARPAI_SELLER` + Medusa capability `merchant.seller` | 平台入驻卖家（企业主体成员） | 申请进度、本企业店铺/商品/订单/库存/结算只读与后续经营；不可访问审核台、不可切换租户模式 |
| `ONB_REVIEWER` | 新安全组 `CARPAI_ONB_REVIEWER` + Medusa capability `merchant.onboarding.review` | 平台入驻审核员 | 审核队列、查看申请与资质、受理/补正/通过/驳回；不可改平台配置 |
| `ONB_APPLICANT`（待评审，见 OQ1） | 新安全组 `CARPAI_ONB_APPLICANT` | 已注册但企业尚未入驻的经办人 | 仅可创建/查看/补正自己的入驻申请，不能进 ERP/商户后台业务域 |
| 平台管理员 | 既有 `FULLADMIN` / `CARPAI_FAC_ADMIN` | 兜底 | 全部审核与开通重试、配置 |

- 统一登录角色矩阵需增量：`medusa/apps/backend/src/lib/authz.ts` 的 `SOFBIZ_ROLES`/capability 与 `src/lib/auth-roles.ts`、SSO 换票返回的 role 映射、`/rest/auth/carpai/token` 角色解析都要识别新组；**必须回归现有 admin/merchant/buyer/dealer 登录不被破坏**（涉及 [统一登录规格](../sofbiz-unified-auth/spec.md) 契约，实施时在该规格追加变更记录）。
- 新卖家账号与企业主体是「人员 UserLogin ↔ 企业 PartyGroup」关系：审核通过时建立 `PartyRelationship`（如 `EMPLOYEE/OWNER`，实施时从 OFBiz 既有关系类型中选最贴近的 `OWNER`/`CONTACT` 类），账号挂 `CARPAI_SELLER`；一个企业首期允许一个主管理员账号（多成员账号二期）。

### 3.2 经办人从哪里来（OQ1，评审重点）

天猫要求先登录再提交。当前本系统商户侧无自助注册，ONB-1 给两个候选：

- **方案 A（推荐，目标形态）**：新增受限自助注册端点 `POST /rest/carpai/onboarding/register-contact`，只创建人员 Party + `UserLogin`（`enabled=Y`）+ `CARPAI_ONB_APPLICANT` 组，强制密码强度与限流；该账号只能访问入驻申请接口，审核通过后由开通编排升级绑定企业与 `CARPAI_SELLER`。
- **方案 B（本地最小闭环备选）**：申请单允许匿名提交（限流 + 预留验证码位），采集联系人手机/邮箱与查询密码；审核通过后系统创建卖家账号，在审核台/冒烟响应中返回初始凭据（本地演示），真实激活链接与通知放 ONB-2。

建议 ONB-1 实现 A；若评审认为公开注册面需要单独安全评审，可先以 B 完成演示并把 A 列入 ONB-2 第一项。

---

## 4. 业务流程与状态机

### 4.1 主流程（对标天猫四步的 B2B 简化）

```text
[招商首页 /sell]
   │ 立即入驻（未登录 → 统一登录/受限注册 OQ1）
   ▼
[填写申请 DRAFT] ──保存草稿──► CarpaiMerchantApplication(status=DRAFT)
   │ 提交（USCC/执照/店型/类目校验）
   ▼
[SUBMITTED 待受理] ──审核员受理──► [REVIEWING 审核中]
                                   ├── 要求补正 ──► [SUPPLEMENT 待商家补正]
                                   │                    └─商家重新提交─► [SUBMITTED/REVIEWING]
                                   ├── 驳回 ───────► [REJECTED 终态]（可复制内容重新发起新单）
                                   └── 审核通过 ───► [APPROVED]
                                                        │ 同事务/幂等编排开通（§4.3）
                                                        ▼
                                                  [PROVISIONING]
                                                        ├──成功─► [ACTIVE 已开店]（可登录、可见店铺）
                                                        └──失败─► [PROV_FAILED] ──管理员重试──► PROVISIONING
```

- 终态：`REJECTED`、`ACTIVE`；`PROV_FAILED` 可重试；`DRAFT` 可由经办人删除（仅自己的草稿）。
- 每次迁移写 `CarpaiMerchantReviewLog`（from/to/action/operator/comment）并双写 `carpai_auth_audit`（事件 `ONB_SUBMIT/ONB_ACCEPT/ONB_SUPPLEMENT_REQ/ONB_RESUBMIT/ONB_APPROVE/ONB_REJECT/ONB_PROVISION/ONB_PROV_RETRY`，result=success/failure）。

### 4.2 店铺类型（3 类，映射天猫四型的 B2B 工业品简化）

| 本期店型码 | 名称 | 对应天猫 | 差异化材料（首期仅做必填提示与校验） |
|---|---|---|---|
| `MST_FACTORY` | 工厂/品牌店 | 旗舰店（自产/自有品牌） | 营业执照；品牌名；生产/工业许可（选填附件） |
| `MST_DEALER` | 授权经销店 | 专卖店（单/多品牌授权） | 营业执照；**品牌授权书附件必填**（首期不验真） |
| `MST_CATEGORY` | 工业品专营店 | 专营店/卖场合并（多品牌类目经营） | 营业执照；经营类目（≥1）；多品牌名称（文本） |

> 天猫「卖场」与服务类商标、独占/普通授权的法律级区分放 ONB-2/3；店型与账号角色不做强绑定（工厂主体也可开经销店），差异只体现在材料清单与后续经营类目权限。

### 4.3 审核通过后的开通编排（OFBiz 权威，幂等）

幂等键：`applicationNo` 与 `merchantPartyId`；每一步先查存在再创建，全部产物 ID 回写申请单 `provisionRef`（长文本 JSON），重试不产生重复主体/店铺。

1. 校验申请处于 `APPROVED/PROV_FAILED`，状态置 `PROVISIONING`。
2. 创建企业 `PartyGroup`（partyId 规则 `MERCH_<applicationNo 去前缀>` 或 OFBiz 序列，实施时定），写 `PartyIdentification`（ID 类型用统一社会信用代码对应类型，若无则新增 `PARTY_ID_TYPE USCC` seed）、`PartyRole(MARKET_SELLER)`、`PartyContactMech`（联系人手机/邮箱/地址）。
3. 经办人 `UserLogin`（若已存在则校验归属）绑定 `PartyId`，`UserLoginSecurityGroup` 加 `CARPAI_SELLER`（**`fromDate` 必须传当前时间戳，主键非空——D1 踩坑**），建立人员-企业 `PartyRelationship`。
4. 写 `CarpaiTenantProfile`：`tenantMode=SELLER`（D1 现仅 `FACTORY/DEALER`，需在 `CarpaiTenantModeSupport` 与枚举 `CARPAI_TENANT_MODE` **增量扩展**，见 §9 影响面），`statusId=TS_ACTIVE`，dealerDeployment 留空或取 `MULTI_TENANT`（评审定）。
5. 创建 `ProductStore`：`storeName=申请店铺名`、`companyName=企业名`、`payToPartyId=新 PartyId`；写 `ProductStoreRole`（自有/运营角色，取最贴近的 `OWNER`/`MERCHANT` 标准角色并按需补 seed）；绑定默认货币 CNY、默认 catalog（可复用种子 catalog 或按店新建，实施时与 M3 四店口径对齐）。
6. 初始化仓库/库存作用域：首期可只建 `CarpaiFacilityMapping` 占位或复用平台默认仓（D2 映射体系），**不强制每商家物理仓**；在规格评审时确认 ONB-1 是否含默认仓。
7. Medusa 投影（经 BFF 调用或 OFBiz 完成后由 Medusa workflow 拉取）：upsert `store_profile`（`code=ProductStore.productStoreId`、`ofbiz_store_id`、`ofbiz_party_id`、`name=店铺名`、`status=active`、`currency_code=CNY`、`sales_channel_id` 取默认渠道），不新建 Medusa 原生 `store`（保持单 Default Store）。
8. 申请单置 `ACTIVE` + `activatedAt`，写 review log 与审计；任一步异常置 `PROV_FAILED` 并记录 `provisionError`，保留已创建产物供补偿重试。

---

## 5. 数据模型（OFBiz 权威，新增 4 实体 + 枚举/组 seed）

> 落地位置建议：新建 `plugins/carpai-erp/entitydef/entitymodel-merchant-onboarding.xml` 并在 `plugins/carpai-erp/ofbiz-component.xml` 增加一行 `entity-resource type="model" reader-name="main"`；seed 新建 `data/CarpaiMerchantOnboardingSeedData.xml`（reader-name=seed），demo 数据新建 `data/CarpaiMerchantOnboardingDemoData.xml`（reader-name=ext，仅本地），同样在 component.xml 注册。**不把新实体塞进并行会话正在改的 `entitymodel.xml`**，降低 hunk 冲突。表名由 OFBiz 驼峰转下划线（PG，≤63 字符）。

### 5.1 `CarpaiMerchantApplication`（表 `carpai_merchant_application`，入驻申请主单）

| 字段（OFBiz 类型） | 说明/约束 |
|---|---|
| `applicationId` id-vlong PK | 主键 |
| `applicationNo` id，**唯一索引 `CARPAI_MA_NO_UQ`** | 业务单号 `MA + yyyyMMdd + 6 位序列`（如 `MA20261229000001`），对外与 REST 幂等键 |
| `applicantUserLoginId` id，索引 | 提交经办人（OQ1 方案 B 匿名时可空） |
| `contactPartyId` id | 经办人人员 Party（可空） |
| `merchantPartyId` id，索引 | 审核通过后创建/关联的企业 PartyGroup，回写 |
| `shopName` name，必填 | 拟开店铺名（提交时校验同批次/已开通店不重名，重名规则评审定） |
| `storeType` id，必填 | 枚举 `CARPAI_MA_STORETYPE`：`MST_FACTORY/MST_DEALER/MST_CATEGORY` |
| `uscc` id，索引，必填 | 18 位统一社会信用代码（格式校验；同一 USCC 存在在途单返回 40916） |
| `businessLicenseNo` id | 旧注册号/营业执照编号（可与 USCC 相同） |
| `legalPersonName` name，必填 | 法定代表人 |
| `enterpriseName` name，必填 | 企业名称（与执照一致） |
| `registeredAddress` long-varchar | 注册地址 |
| `contactName` name / `contactPhone` id / `contactEmail` id，均必填并做格式校验 | 联系人 |
| `brandNames` long-varchar | 意向/经营品牌（多值文本，首期不建 Brand 实体） |
| `categoryCodes` long-varchar | 经营类目编码逗号分隔（首期简化；与 §5.2 子表二选一，评审定，建议用子表） |
| `agreementAccepted` indicator | 是否勾选《入驻协议》（必须 Y 才能提交） |
| `statusId` id，必填，索引 | 枚举 `CARPAI_MA_STATUS`：`MAS_DRAFT/MAS_SUBMITTED/MAS_REVIEWING/MAS_SUPPLEMENT/MAS_APPROVED/MAS_REJECTED/MAS_PROVISIONING/MAS_ACTIVE/MAS_PROV_FAILED` |
| `submittedAt/reviewedAt/decidedAt/activatedAt` date-time | 关键时点 |
| `reviewerUserLoginId` id | 最近审核员 |
| `reviewComment` long-varchar | 最近审核意见 |
| `rejectReasonCode` id | 驳回原因码（枚举或文本，首期文本） |
| `supplementNote` long-varchar | 最近一次补正要求 |
| `provisionRef` long-varchar | 开通产物 JSON：partyId/userLoginId/securityGroup/productStoreId/storeProfileId |
| `provisionError` long-varchar | 开通失败原因（脱敏后） |
| 审计四字段 | `createdDate/createdByUserLogin/lastUpdatedStamp/lastUpdatedByUserLogin`（沿用 D1 风格） |

普通索引：`CARPAI_MA_STATUS`(statusId)、`CARPAI_MA_USCC`(uscc)、`CARPAI_MA_APPLICANT`(applicantUserLoginId)。

### 5.2 `CarpaiMerchantAppCategory`（表 `carpai_merchant_app_category`，申请-类目子表）

`categoryId` id-vlong PK（或 applicationId+categoryCode 联合唯一）、`applicationId` id 索引、`categoryCode` id、`categoryName` name、`createdDate`。类目首期引用 OFBiz `ProductCategory` 或平台招商类目配置（OQ5）。

### 5.3 `CarpaiMerchantQualification`（表 `carpai_merchant_qualification`，资质件）

| 字段 | 说明 |
|---|---|
| `qualificationId` id-vlong PK | |
| `applicationId` id，索引 `CARPAI_MQ_APP` | 所属申请 |
| `qualType` id，必填 | 枚举 `CARPAI_MA_QUALTYPE`：`MQT_BUSINESS_LICENSE` 营业执照 / `MQT_LEGAL_ID` 法人身份证 / `MQT_BANK_PERMIT` 开户许可或对公账户 / `MQT_BRAND_AUTH` 品牌授权书 / `MQT_INDUSTRY_LICENSE` 行业许可 / `MQT_OTHER` |
| `fileName` name / `mimeType` id / `fileSize` numeric(18,0) | 原始文件元数据 |
| `contentLocation` long-varchar | OFBiz Content/DataResource ID 或受控存储相对 key（**不放 Web 静态公开目录**） |
| `fileHashSha256` id | 完整性校验与秒传/重复检测预留 |
| `statusId` id | `VALID/REJECTED/EXPIRED`（复用通用状态或新建 `CARPAI_MQ_STATUS`） |
| `expireDate` date-time | 证照有效期（首期手填，到期提醒 ONB-2） |
| `reviewNote` long-varchar | 审核备注（如授权书不清晰要求重传） |
| 审计字段 | 同上 |

### 5.4 `CarpaiMerchantReviewLog`（表 `carpai_merchant_review_log`，状态流转流水）

`reviewLogId` id-vlong PK、`applicationId` id 索引、`action` id（§4.1 动作集合）、`fromStatusId` id、`toStatusId` id、`operatorUserLoginId` id、`operatorRole` id、`comment` long-varchar、`createdStamp` date-time。

### 5.5 枚举类型命名（注意 ≤20 字符主键限制，D1 教训）

- `CARPAI_MA_STATUS`（16）、`CARPAI_MA_STORETYPE`（18）、`CARPAI_MA_QUALTYPE`（17）：枚举 ID 用 `MAS_*` / `MST_*` / `MQT_*` 短码。
- 新增 `CARPAI_TENANT_MODE` 枚举值 `TM_SELLER`（扩展既有类型，不新建超长 typeId）。
- 新增 `RoleType`：`MARKET_SELLER`（若 OFBiz 标准 seed 已有更合适的 `MERCHANT`/`VENDOR` 角色可复用，实施时先查 `role_type` 再决定，避免重复造角色）。
- 安全组/权限 seed：`CARPAI_SELLER`、`CARPAI_ONB_REVIEWER`（OQ1 方案 A 再加 `CARPAI_ONB_APPLICANT`）；权限项建议 `CARPAI_ONB_APPLY`、`CARPAI_ONB_REVIEW`、`CARPAI_ONB_ADMIN`，并把服务 `permission-service` 绑定到对应组（参考 D1 `dealer-tenant-services.xml` 与 `CarpaiErpSeedData.xml` 既有写法）。

---

## 6. 服务、REST 与契约

### 6.1 OFBiz Groovy 服务（新建 `CarpaiMerchantOnboardingServices.groovy` + `servicedef/merchant-onboarding-services.xml`）

建议拆分（命名与 D1 风格一致，返回统一信封 `code/message/data` 或 OFBiz Map + `responseMessage`）：

- 查询/配置：`carpaiGetOnboardingConfig`（店型/材料清单/协议版本/类目）、`carpaiListMyApplications`、`carpaiGetMerchantApplication`（归属校验）。
- 申请写：`carpaiSaveMerchantDraft`、`carpaiSubmitMerchantApplication`（含校验器 `CarpaiMerchantOnboardingSupport.groovy`：USCC 18 位统一社会信用代码校验位、必填材料、店型-材料规则、类目、手机/邮箱、协议勾选、重复在途）、`carpaiResubmitSupplement`、`carpaiDeleteDraft`。
- 资质：`carpaiRegisterQualification`（元数据；文件流上传走 OFBiz Content 上传服务或独立 multipart 端点，实施时定）、`carpaiListQualifications`、`carpaiDownloadQualification`（鉴权 + 审计，不发公开 URL）。
- 审核：`carpaiListReviewQueue`（status/storeType/keyword/分页）、`carpaiAcceptApplication`、`carpaiRequestSupplement`、`carpaiApproveApplication`（内含开通编排或调 `carpaiProvisionMerchantStore`）、`carpaiRejectApplication`。
- 开通：`carpaiProvisionMerchantStore`（幂等，可被 approve 与管理员重试调用）。

> ECA 注意（D1 实证）：若用 `event="auth"` ECA 做角色/域守卫，每个 `<action>` 必须显式 `ignore-failure="false"`，且 ECA fail 返回 Map 必须含 `responseMessage='fail'` + `errorMessage`；ONB-1 优先在服务内显式鉴权，ECA 仅在需要与 D1 同构的强制守卫时使用。

### 6.2 REST 端点（注册进 `plugins/carpai-erp-bridge/api/carpai.rest.xml`，前缀 `/rest/carpai`，JWT 经 `/rest/auth/carpai/token`）

申请人侧：

| 方法 | 路径（相对 `/rest/carpai`） | 说明 | 权限 |
|---|---|---|---|
| GET | `/merchant/onboarding/config` | 店型/材料/类目/协议 | 公开或登录 |
| POST | `/merchant/applications` | 创建申请（body 带 `submit=true` 直接提交，否则草稿） | `CARPAI_ONB_APPLICANT`/`CARPAI_SELLER` |
| PUT | `/merchant/applications/{applicationNo}` | 保存草稿/补正内容 | 申请本人 |
| POST | `/merchant/applications/{applicationNo}/submit` | 草稿提交 | 申请本人 |
| POST | `/merchant/applications/{applicationNo}/supplement` | 补正后重新提交 | 申请本人 |
| GET | `/merchant/applications/mine` | 我的申请列表 | 登录 |
| GET | `/merchant/applications/{applicationNo}` | 申请详情（含状态时间线/资质元数据） | 本人/本企业/审核员 |
| POST | `/merchant/qualifications` | 登记资质件元数据（或 multipart 上传） | 申请本人 |
| GET | `/merchant/qualifications/{qualificationId}/download` | 鉴权下载 + 审计 | 本人/审核员 |

审核侧（`CARPAI_ONB_REVIEWER` 或 `FULLADMIN`）：

| 方法 | 路径 | 动作 |
|---|---|---|
| GET | `/merchant/review/applications` | 审核队列（status/storeType/uscc/shopName/分页） |
| GET | `/merchant/review/applications/{applicationNo}` | 审核详情（含资质、审计时间线） |
| POST | `/merchant/review/applications/{applicationNo}/accept` | 受理 |
| POST | `/merchant/review/applications/{applicationNo}/supplement-request` | 要求补正（body.comment 必填） |
| POST | `/merchant/review/applications/{applicationNo}/approve` | 审核通过并触发开通 |
| POST | `/merchant/review/applications/{applicationNo}/reject` | 驳回（原因必填） |
| POST | `/merchant/review/applications/{applicationNo}/provision-retry` | 开通失败重试（`CARPAI_ONB_ADMIN`/`FULLADMIN`） |

JAX-RS 字面量路由 `/mine` 优先于 `/{applicationNo}`，实施后用冒烟确认不被路径参数吞掉。

### 6.3 错误码（登记 `contracts/errors/error-codes.md` 新增 §2.13「商家入驻 ONB」）

> 2026-12-29 注册表已用到 40309 / 40432 / 40915 / 42258（§2.12）。**实施前必须重读 error-codes.md**，并行会话可能已追加新段；以下为规划号段，若被占用顺延。
>
> **实施偏离（2026-12-30 已登记）**：`40310` 已被直播 ATP 并行会话占用，ONB-1 实际落地顺延为 **`40311`**（见 `contracts/errors/error-codes.md` §2.13；下文规划码表保留原规划号仅供追溯，代码/契约/前端均以 40311 为准）。

| HTTP | 规划码 | 语义 | 处置 |
|---|---|---|---|
| 403 | `40310`（实际 `40311`） | 非申请主体成员访问/修改申请或资质；无 `CARPAI_ONB_REVIEWER` 访问审核端点；卖家访问平台审核/配置 | 不重试；切换有权限账号 |
| 404 | `40433` | 申请单/资质件/审核单不存在，或对当前角色不可见（不泄露存在性） | 核对单号 |
| 409 | `40916` | 同一 USCC 存在在途申请（DRAFT/SUBMITTED/REVIEWING/SUPPLEMENT）；申请状态非法迁移（如未受理直接通过、已终态再操作）；开通幂等冲突 | 刷新状态/继续既有单 |
| 422 | `42259` | 申请材料非法：USCC 校验位错误、店型/类目/联系人格式非法、缺营业执照、授权店缺授权书、未勾选协议、附件类型/大小非法 | 按 message 补齐修正 |
| 5xx | 复用 `50001/50202` | 开通编排/上游 OFBiz 临时失败 | 可重试或走 provision-retry |

### 6.4 Medusa BFF 与契约文件

- 新增 Medusa store 路由（`medusa/apps/backend/src/api/store/onboarding/...`）：`config`、`applications`、`applications/[applicationNo]`、`applications/[applicationNo]/submit|supplement`、`qualifications`；admin 路由（`src/api/admin/onboarding/applications/...` 与 `.../[applicationNo]/review`），沿用现有 `authenticate("user", ["session","bearer"])` + capability 校验（参考 `src/api/admin/growth/compliance/rules/[ruleId]/review/route.ts`）。
- OFBiz 调用统一经 `src/modules/ofbiz-adapter`（实施时扩展 merchant client 与 JWT/重试/幂等头），**Medusa 不新建申请业务表**（权威在 OFBiz）；`store_profile` 仅做开店投影。
- 新增契约映射 `contracts/mappings/merchant-onboarding.md`：实体字段映射、状态机、幂等键（applicationNo/uscc/qualificationId）、鉴权矩阵、错误码、开通编排产物。
- 在 `contracts/openapi/sof-erp-commerce.yaml` 增加 ONB paths 与 schemas（OpenAPI 3.1；含 `: ` 的 description 必须加引号，旧 `nullable:true` 改 `type:[string,"null"]`——D1 redocly 踩坑）。
- 完成后必须跑：
  - `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --json` → `"ok": true, "problems": []`
  - `contracts/node_modules/.bin/redocly.cmd lint contracts/openapi/sof-erp-commerce.yaml`（Node PATH：`/d/studying/Carpfamily/tools/node-v22.23.5-win-x64`）exit 0
  - 定向 CodeNarc（0 P1/P2；Map 字面量一律 `key: value` 冒号后单空格、常量在左、测试类末尾留空行——D1 规则）
  - `compileGroovy compileTestGroovy`、Jupiter 新套件 `carpaimerchantonboarding`（容器回滚测试写入，勿用 JDBC 清理）

---

## 7. 前端与 Medusa Admin

### 7.1 Storefront（扁平 App Router，直接建 `medusa/apps/storefront/src/app/sell/`）

| 路由 | 页面 | 要点 |
|---|---|---|
| `/sell` | 招商首页 | 参考天猫信息架构但使用 SOFBiz 工业品视觉：Hero+「立即入驻」、四步流程条、3 类店铺卡片（材料差异）、材料与费用说明（ONB-1 平台免入驻费、保证金二期明示）、FAQ、登录态 CTA（未登录跳 `/login?redirect=/sell/apply`） |
| `/sell/apply` | 多步申请表 | 步骤：① 企业与联系人 → ② 经营类目/店型/品牌 → ③ 资质上传与协议 → ④ 确认提交；草稿保存/续填（`?applicationNo=`）、前端校验与服务端 `42259` 字段级错误回显、提交成功跳状态页 |
| `/sell/status/[applicationNo]` | 进度与补正 | 状态时间线（提交/受理/补正/通过/开店）、审核意见、补正表单与资质重传、通过后展示店铺与登录入口 |
| 组件目录 `src/modules/merchant-onboarding/` | step-indicator、store-type-cards、application-form、qualification-upload、status-timeline、faq、lib/types 与 API client | 复用现有 UI/Tailwind 风格，不引新重型依赖（如必须引图标库失败则用内联 SVG——历史经验） |

入口原则（吸取导航返工教训）：**ONB-1 只在页脚与首页 CTA 区加入口，不改顶部主导航 IA**；是否把「商家入驻」放入顶栏/用户菜单，评审时单独确认（可选项）。

### 7.2 Medusa Admin 审核台（文件路由 `medusa/apps/backend/src/admin/routes/onboarding/page.tsx`）

- 队列页：Tab（待受理/审核中/待补正/已通过/已驳回/开通失败）+ 筛选（店型/USCC/店铺名）+ 分页表格，风格对齐现有 `src/admin/routes/erp/page.tsx`、`growth/page.tsx`。
- 详情抽屉/子路由 `routes/onboarding/[applicationNo]/page.tsx`：企业信息、类目品牌、资质列表（鉴权预览/下载）、状态时间线、审核操作区（受理/补正意见/通过/驳回原因）、开通产物与「重试开通」。
- 组件放 `src/admin/components/onboarding/`；侧边栏菜单注册方式实施时参照 erp/live/growth 现有路由导出约定；无 `merchant.onboarding.review` capability 的账号不可见且 API 40310。
- Admin 登录走已修好的 `https://localhost:8443` SSO 与受信任证书（见 `local-stack-recovery` 技能），浏览器实测截图存 `.trae/specs/merchant-onboarding/evidence/`。

---

## 8. 安全、合规与审计

1. **鉴权与 IDOR**：所有申请/资质查询在服务端校验 `applicantUserLoginId/contactPartyId/merchantPartyId` 与当前登录主体关系；审核端点独立权限；资质下载做归属校验并写审计，禁止把附件放入静态公开目录或返回可枚举直链。
2. **状态机守卫**：非法迁移统一 40916；审核动作必须有审核员身份与意见留痕；`approve` 与开通编排幂等。
3. **上传安全**：MIME + 扩展名双白名单（pdf/jpg/png）、大小上限（建议 ≤10MB）、文件名消毒、SHA256、受控存储（首期 `runtime/uploads/onboarding/` 不入 git，或 OFBiz Content；实施定），预留杀毒/OCR 钩子。
4. **PII 与脱敏**：列表中手机号/邮箱/USCC 按角色掩码；审核详情按权限展示明文；日志与 `provisionError` 不打印密码/完整证件号；遵循等保三级与个人信息保护告知。
5. **限流与防刷**：受限注册、申请提交、资质上传、配置接口加限流（复用 Medusa/网关既有 42902 体系或 OFBiz 拦截，实施定）；OQ1 方案 B 匿名提交必须配合限流 + 预留验证码。
6. **合规边界**：首期仅勾选静态《入驻服务协议》与隐私告知（**正式条款文本需业务/法务提供，不能由开发虚构为法律文本**）；不碰资金池、不做二清；保证金/佣金 ONB-3 须先过财务与合规评审。
7. **审计事件**：`ONB_*` 全部写 `carpai_auth_audit`（event_type/result/操作人/单号），审核流水写 §5.4 表；审计记录不可由普通服务修改/删除。
8. **多租户隔离**：新卖家所有业务查询默认带 party/store scope，复用 `authz.ts` 与 D2 `CarpaiFacilityMapping` 作用域模式；卖家之间申请单、店铺、订单、结算互不可见。

---

## 9. 与既有切片的影响面（实施前必须回归）

| 既有能力 | 增量/风险 | 回归要求 |
|---|---|---|
| D1 经销商模式 | `CARPAI_TENANT_MODE` 增 `TM_SELLER`；`CarpaiTenantModeSupport` 校验白名单与 `CarpaiTenantServices.resolveTenantContext` 需识别 SELLER；SELLER 的关闭域集合需定义（建议默认关闭 MANUFACTURING/HUMANRES 之外的更多 ERP 域，仅放交易/库存/结算/直播/增长，评审定） | 跑 `carpaidealertenant` Jupiter 与 D1 13 项 HTTP 冒烟；错误码 §2.9/§2.13 不冲突；`dealer-tenant-mode.md` 追加枚举说明 |
| 统一登录 | 新安全组/角色进入 SSO role 映射与 `authz.ts`/`auth-roles.ts`；OQ1 受限注册端点 | 回归 admin/ofbiz、carpai_dealer、buyer 的 SSO 换票与 `/rest/auth/carpai/token`；无角色仍返回 40303 |
| M3/M4 | 新 `ProductStore` + `store_profile` 进入拆单/结算作用域；`order_store_split/settlement_statement` 当前 0 行，ONB-1 需补一条新店的拆单/结算冒烟或明确不纳入 | 不改变 M3 四种子店与 M4 对账既有冒烟 |
| D2 主体-仓库映射 | 开通第 6 步可能写 `CarpaiFacilityMapping` | 映射唯一约束 `CARPAI_*_UQ` 与 40914 不被触发；先查后写 |
| 直播/Channel Hub/growth | 新店可作为直播 `storeId` 与渠道分配主体；growth 按 party scope | 本期不主动开通直播，仅保证店铺数据不破坏既有查询 |
| 契约/错误码共享文件 | `carpai.rest.xml`、`sof-erp-commerce.yaml`、`error-codes.md`、`CarpaiErpSeedData.xml`、`carpai-erp/ofbiz-component.xml`、统一登录规格均可能含并行会话 hunk | hunk 级拆分暂存；`ofbiz-contract-check` 全量通过；不提交他人改动 |

---

## 10. 分期路线与 WBS

### 10.1 路线

- **ONB-1（本规格）**：招商首页 + 申请/资质 + 审核台 + 幂等开通（账号/主体/店铺投影）+ 契约/冒烟/证据。B2B 简化、本地可演示。
- **ONB-2**：真实文件存储与预览、短信/邮件/站内消息（M10）通知、补正体验、卖家工作台首页（商品/订单/库存/结算/直播/消息聚合）、类目与材料清单后台化、协议文本与电子签对接、经办人多成员。
- **ONB-3**：保证金账户（OFBiz FinAccount/BillingAccount）、年费/佣金/分账与对账、企业支付绑定、品牌授权链与店型权益、USCC/工商/OCR 验真、新商成长任务/培训/考试、店铺首页与域名、与 Sofpark 园区商户/服务商的集成映射。

### 10.2 ONB-1 建议任务切片（每片独立可验证，提交需用户明确指令）

| 切片 | 内容 | 主要验证 |
|---|---|---|
| S1 契约先行 | §6.3 错误码 + `merchant-onboarding.md` + OpenAPI paths/schemas | redocly 0 error；契约评审 |
| S2 OFBiz 数据 | 实体模型文件 + component.xml 注册 + 枚举/组/权限 seed + ext demo | `load-data readers=seed,seed-initial,ext` SUCCESS；PG 核验表/索引/枚举/组 |
| S3 OFBiz 服务 | Support 校验器 + Services + servicedef + REST 资源 | CodeNarc 0 P1/P2；compileGroovy；`ofbiz-contract-check` |
| S4 测试 | Jupiter `carpaimerchantonboarding`（校验/状态机/归属/开通幂等，容器回滚） | 套件 Passed；报告入 `runtime/logs/test-results/` |
| S5 Medusa BFF | ofbiz-adapter merchant client + store/admin 路由 + capability 增量 | tsc；现有 growth/erp 路由回归 |
| S6 Storefront | `/sell`、`/sell/apply`、`/sell/status/[no]` + 组件 | 浏览器走查 + 截图 |
| S7 Admin UI | 审核队列 + 详情抽屉 + 审核动作 | 浏览器实测审核全流程 + 截图 |
| S8 E2E 证据 | HTTP 冒烟（提交→受理→补正→通过→开通→新账号换票→越权/错误码→审计落库）+ review.md | 全断言通过；证据存 `.trae/specs/merchant-onboarding/evidence/` |

---

## 11. 验收标准（ONB-1 完成定义）

1. **功能链路**：一条申请单可经 HTTP 与浏览器两种方式走完 草稿→提交→受理→补正→重提→通过→开通→ACTIVE；审核驳回分支与开通失败重试分支各验证一次。
2. **开通产物**：PG 中可核验新 PartyGroup/PartyRole、UserLogin+`CARPAI_SELLER` 组（fromDate 非空）、`CarpaiTenantProfile(SELLER/ACTIVE)`、`ProductStore.pay_to_party_id` 指向企业、Medusa `store_profile` 一行且 `ofbiz_store_id/ofbiz_party_id` 一致；重复 approve/retry 不产生重复数据。
3. **安全负例**：他人申请单 GET/PUT 返回 40311/40433；非法状态迁移 40916；USCC 错误/缺执照/缺授权书/未勾协议 42259；同 USCC 重复在途 40916；无审核角色调审核 API 40311；资质下载越权被拒并写审计（`/merchant/qualifications/{id}/download` 随文件流顺延 ONB-2，见 §13 偏离 3；其余负例由 Jupiter 4 用例 + 两份冒烟 45 断言覆盖）。（40310 已被直播 ATP 占用，ONB-1 实际落地为 40311，见 §6.3）
4. **契约质量**：`ofbiz-contract-check` `ok:true` 且 problems 为空；redocly exit 0；CodeNarc 0 P1/P2；`compileGroovy compileTestGroovy` SUCCESS；Jupiter 套件全绿。
5. **数据与环境**：全量 load-data 成功；本地五服务按 `local-stack-recovery` 可恢复；admin/ofbiz 与新卖家账号登录均验证。
6. **前端证据**：`/sell` 首页、申请表、状态页、Admin 审核队列/详情/审核成功截图齐全；页面在 1366 宽度无横向溢出（沿用直播切片浏览器验收标准）。
7. **交付纪律**：不提交 git（除非用户明确要求）；不 stage `ofbizssl.jks`、并行会话文件与 `runtime/` 产物；如提交，按切片 hunk 拆分并使用既定 SSH 推送配置。

---

## 12. 开放问题（评审需拍板）

- **OQ1** 经办人账号：采用方案 A（受限自助注册 `CARPAI_ONB_APPLICANT`，推荐）还是方案 B（匿名申请 + 查询码，本地最快）？
- **OQ2** 审核台位置：Medusa Admin（本规格推荐，与 growth/erp 一致）还是 OFBiz webtools 屏幕（更贴近实体但 UI 旧）？

---

## 13. 实施状态与实测证据（2026-12-30）

**OQ 已确认默认决策**：OQ1 登录经办人模式（演示账号 `carpai_applicant` / `carpai_reviewer`，口令均 `ofbiz`）；OQ2 审核台放 Medusa Admin；OQ3 协议占位标注「待法务确认」；OQ4 类目逗号码 + 子表（预设 SEN/CBL/CTN/STL/MRO/LOG 6 个）；OQ5 开通只建 Party/组/租户档案/ProductStore，不建物理仓库/FacilityMapping（留 D2）；OQ6 新增独立 `CARPAI_SELLER` 与既有 `CARPAI_MERCHANT` 并存；OQ7 保证金/分账留 ONB-3；OQ8 代号 ONB-1。

| 切片 | 状态 | 关键证据 |
|---|---|---|
| S1 契约 | 完成 | `error-codes.md` §2.13（40311/40433/40916/42259）；OpenAPI 16 个 operation + 全套 schema（redocly exit 0）；`contracts/mappings/merchant-onboarding.md` |
| S2 数据 | 完成 | `entitymodel-merchant-onboarding.xml` 4 实体 + seed/ext data；`load-data readers=seed,seed-initial,ext` BUILD SUCCESSFUL；PG 4 表/3 组/9 状态枚举/6 资质枚举/USCC 类型/MARKET_SELLER 角色 |
| S3 服务 | 完成 | Support + Services 16 方法 + servicedef 16 service + `carpai.rest.xml` 15 组；`compileGroovy`/CodeNarc(0 违规)/`ofbiz-contract-check` `ok:true, problems:[]` |
| S4 Jupiter | 完成 | `CarpaiMerchantOnboardingServicesTests.groovy` 4/4 绿，报告 `runtime/logs/test-results/carpaimerchantonboarding.xml` |
| S5 Medusa BFF | 完成 | `merchant-client.ts` 双 surface（applicant/reviewer）独立换票 + 17 store/admin 路由 + `authz.ts` capability `merchant.seller` / `merchant.onboarding.review` 接线；backend `tsc --noEmit` 0 错；`runtime/tmp/onb_bff_smoke.py` **21/21 绿** |
| S6 Storefront | 完成 | `/sell`、`/sell/apply`、`/sell/status/[applicationNo]` + `src/modules/merchant-onboarding/` 组件；页脚「商家入驻」入口（未改顶栏 IA）；storefront `tsc --noEmit` 0 错；三路由 SSR 200；浏览器实测四步表单提交/状态时间线/补正重提，并修复资质枚举（`MQT_` 前缀）归一化与 USCC/电话/邮箱掩码回填 |
| S7 Admin UI | 完成 | `/app/onboarding` 队列 + `/app/onboarding/:applicationNo` 详情/审核动作 + `src/admin/components/onboarding/`；`defineRouteConfig` 菜单「商家入驻审核」；admin tsconfig 定向 0 错；SSO 登录后实测受理/要求补正/审核通过（ACTIVE + Party 回写），42259 空意见校验拦截 |
| S8 E2E | 完成 | 后端 8089 冒烟 24/24、BFF 9000 冒烟复验 21/21；浏览器 E2E 全链路 7 张截图归档 `evidence/`；`store_profile` 投影落地（6 行落库 + 新单自动投影）；1366 宽度四页无横向溢出；终检：`check_consistency` `ok:true/problems:[]`、`npm run lint`（sof-erp-commerce）valid、backend/storefront `tsc --noEmit` 0 错、`compileGroovy`+`codenarcMain` 成功、Jupiter `carpaimerchantonboarding` 4/4 绿（全量 testIntegration 中独立套件通过；其余失败套件为 OFBiz 既有基线，与本切片无关） |

**实测单号与产物**：
- `MA20261230000001`：seed 演示单。原为 SUBMITTED 演示态；已用于**驳回分支**验证：受理（SUBMITTED→REVIEWING）→ 驳回（→REJECTED，`decidedAt` 落库、`reviewComment`「E2E 驳回分支验证：材料不符合准入要求」）。
- `MA20261230010060`：8089 直连全链路 ACTIVE，merchantPartyId `10050`、ProductStore `10030`、CarpaiTenantProfile `10070`、10 条审核流水、2 类目、`carpai_auth_audit` ONB_* 事件齐全。
- `MA20261230010061`：9000 BFF 代理全链路 ACTIVE（21/21 断言，含 40433/42259/40916 经 BFF 透传）。
- `MA20261230010062`：浏览器 E2E 全链路。草稿提交（USCC `71798592818894572E`，申请人视角掩码正确）→ Admin 队列筛选/详情明文核对 → 受理（SUBMITTED→REVIEWING）→ 要求补正（→SUPPLEMENT，空意见 42259 拦截）→ Storefront 补正重提（→SUBMITTED，掩码表单回填修复后通过）→ 复审受理 → 审核通过（**ACTIVE 终态**，merchantPartyId `10070` 回写，开通时间 2026-12-30 12:55:13）→ Storefront 状态页「已开店」。
- 截图证据（`.trae/specs/merchant-onboarding/evidence/`）：`01-sell-home` 招商首页入口、`02-apply-submitted` 提交后状态、`03-admin-detail-submitted` 审核台详情、`04-admin-supplement` 发送补正、`05-supplement-resubmitted` 补正重提回队列、`06-admin-approved-active` 审核通过 ACTIVE、`07-storefront-active` 商家侧已开店。
- **驳回分支**：`MA20261230000001` 受理（SUBMITTED→REVIEWING）→ 驳回（→REJECTED，`decidedAt` 落库、`reviewComment` 已记录）。
- **开通失败重试分支**：`MA20261230010080` 人工注入 `PROV_FAILED` + `provision_error` 后调 `provision-retry` → 回 `ACTIVE`、`provision_error` 清空、`merchantPartyId=10071` 复用，PartyGroup/ProductStore/TenantProfile 计数（5/11/6）前后不变，幂等成立。
- **1366 宽度无横向溢出**（验收 §11.6）：`/sell`、`/sell/apply`、`/sell/status/[no]`、`/app/onboarding` 四页以 1366px iframe 视口实测 `documentElement.scrollWidth ≤ 1366`，`overflow=false`。

**与规划的主要偏离**：
1. 40310 → 40311（被直播 ATP 占用，已登记 error-codes.md §2.13）。
2. BFF 采用 `merchant-client.ts` 独立双 surface 换票解决 OFBiz JWT 经办人归属，而非扩展单一服务账号 `OfbizClient`。
3. ONB-1 资质仅登记元数据（文件名/MIME/大小），不做文件流上传与预览（留 ONB-2）；`GET /merchant/qualifications/{id}/download`（§6.2）随之顺延到 ONB-2——ONB-1 无文件存储，无可下载内容，越权审计随文件流一并落地。`store_profile` 投影已补齐：OFBiz approve/provision 成功时在 `provisionRef.storeProfileHint` 记录建议载荷，BFF `approve`/`provision-retry` 路由成功后调 `lib/merchant-onboarding/store-profile-projection` 幂等 upsert `store_profile`（`code=productStoreId`、`ofbiz_store_id`、`ofbiz_party_id`、`currency_code=CNY`、`status=active`，不新建 Medusa 原生 `store`）；投影失败仅记日志不回滚 OFBiz 开店结果。已 ACTIVE 历史单经 `runtime/tmp/onb-store-profile-backfill.cjs` 一次性补齐，实测 6 行投影全落库，新单由冒烟复验自动投影（`10052`）。
4. Admin 审核能力经 `resolveAdminModuleRule('/admin/onboarding/*') → merchant.onboarding.review` 接入统一守卫；OFBiz `CARPAI_ONB_REVIEWER` 组二次鉴权；Medusa admin 在 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 下仅走 `/app/login` SSO，API 自动化用临时签票（不入库）。
5. 申请人视角详情掩码字段（USCC/电话/邮箱）回填表单时，存在把掩码值写回后端覆盖明文的风险；已改为 storefront localStorage 本地缓存完整值（提交/保存时写入、回填时优先读取、空值不携带该字段防误清空）。E2E 测试单 `MA20261230010062` 的电话/邮箱在修复前已被掩码值覆盖，已按掩码形态回填合法明文继续验证。

- **OQ3** 入驻协议/隐私文案与店铺命名/重名规则由业务/法务提供；ONB-1 是否接受占位静态文案并在 UI 标注「待法务确认」？
- **OQ4** 类目权威：复用 OFBiz `ProductCategory` 树（需确认现有类目种子覆盖工业品招商类目）还是新建平台招商类目枚举/配置？
- **OQ5** ONB-1 开通时是否初始化默认仓库与 `CarpaiFacilityMapping`，还是仅建店铺主体、仓库留待 M3/D2 配置？
- **OQ6** `tenantMode=SELLER` 的功能域开放/关闭清单，以及与 `CARPAI_MERCHANT`（既有「商户销售」组）的权限关系：新组 `CARPAI_SELLER` 与既有 `CARPAI_MERCHANT` 是并存、继承还是合并？
- **OQ7** 保证金/年费/佣金/分账的财务与二清合规方案（ONB-3 前置研究，建议尽早让财务/法务介入）。
- **OQ8** 切片正式编号：本规格暂用 **ONB-1**；是否纳入平台里程碑（M7 上线运营或新设 M8 商家生态）由项目负责人定，注意与 Sofpark 仓 M13/T10/M9 编号区分。

---

## 附录 A：2026-12-29 盘点证据索引

- Medusa 依赖与版本：`medusa/apps/backend/package.json`（`@medusajs/medusa` 2.23.1，无 marketplace 插件）。
- Medusa 角色/登录边界：`medusa/apps/backend/src/lib/authz.ts`、`medusa/apps/storefront/src/lib/auth-roles.ts`、`medusa/apps/backend/src/modules/auth-sofbiz/services/sofbiz.ts`（不支持后台自注册）、`medusa/apps/storefront/src/app/auth/sso/medusa/route.ts`（SSO 换票）。
- M3 店铺模型与边界：`medusa/apps/backend/src/modules/store-profile/models/store-profile.ts`、`medusa/apps/backend/src/lib/m3-multi-store.ts`、`.trae/specs/platform-m3-b2b/spec.md`（不做自助入驻）。
- OFBiz D1 主体档案：`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiTenantServices.groovy`、`CarpaiTenantModeSupport.groovy`、`servicedef/dealer-tenant-services.xml`、`api/carpai.rest.xml`（`/tenant/*`，前缀 `/rest/carpai`）。
- 审核范式：`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiComplianceServices.groovy`、`medusa/apps/backend/src/api/admin/growth/compliance/rules/[ruleId]/review/route.ts`。
- 权限组种子：`plugins/carpai-erp/data/CarpaiErpSeedData.xml`（CARPAI_* 组）；组件注册：`plugins/carpai-erp/ofbiz-component.xml`。
- 错误码现状：`contracts/errors/error-codes.md` §2.9–§2.12（40305–40309、40429–40432、40913–40915、42254–42258）。
- 前端路由：`medusa/apps/storefront/src/app/`（无 sell/onboarding）；Admin 定制页：`medusa/apps/backend/src/admin/routes/{erp,growth,live}`。
- 数据库实测：`medusa_cn` 180 表无卖家/入驻/保证金表，`store` 仅 Default Store，`store_profile/order_store_split/settlement_statement` 0 行；`ofbiz` 47 张 carpai_* 表无申请/资质表，`product_store` 6 行 `pay_to_party_id` 均空，CARPAI Party 仅 `CARPAI_DLR_DEMO`。
- 异仓参考（非本仓）：`D:\studying\Carpfamily\Sofpark\server\crates\infra-storage\migrations\20261215000019_m13_service_providers.sql`、`D:\studying\Carpfamily\Sofpark\server\crates\api-gateway\src\routes\cooperation.rs`、`D:\studying\Carpfamily\Sofpark\上线资质与模板审核检查清单.md`。
