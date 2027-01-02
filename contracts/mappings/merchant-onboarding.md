# 平台商家入驻（ONB-1）契约映射

> 版本：v1.0（2026-12-30）
> 切片：ONB-1「平台商家入驻：申请/资质/审核/幂等开店」，对应
> [.trae/specs/merchant-onboarding/spec.md](../../.trae/specs/merchant-onboarding/spec.md)。
> 权威实现：OFBiz `carpai-erp`（实体/种子）+ `carpai-erp-bridge`（Groovy 服务/REST）；
> Medusa BFF、Storefront 招商页、Admin 审核台为消费方，不持有入驻权威数据。
> 本文件是 REST、servicedef、Groovy、OpenAPI、错误码注册表五方一致性的人类可读映射。

## 1. 边界与已确认决策

1. 入驻申请、资质元数据、审核流水、审核通过后的 Party/角色/用户组/租户档案/ProductStore 均以 OFBiz 为唯一权威；Medusa 不新建入驻业务表，`store_profile` 仅在审核通过后由 BFF 做只读投影。
2. ONB-1 采用**登录经办人模式**：不提供公开注册端点，经办人使用平台账号登录后创建申请；本地演示账号 `carpai_applicant/ofbiz`（申请人）、`carpai_reviewer/ofbiz`（审核员）。
3. 审核台放在 **Medusa Admin**（定制路由 `/onboarding`），通过 BFF 代理 OFBiz REST；OFBiz 原生 webtools 不做定制屏幕。
4. 协议文本为占位版本 `ONB-1-DRAFT`，文案标注「待法务确认」；保证金、年费、佣金分账不在本切片（ONB-3）。
5. 经营类目用「逗号分隔码字段 + 子表」双写：申请主表存 `categoryCodes` 原始串，`CarpaiMerchantAppCategory` 存规范化子表；首批预设 6 类（SEN/CBL/CTN/STL/MRO/LOG）。
6. 审核通过的开通编排只创建：企业 Party(PARTY_GROUP)+PartyGroup+`MARKET_SELLER` 角色+USCC 标识、申请人 `CARPAI_SELLER` 用户组、经办人→企业 PartyRelationship、`CarpaiTenantProfile(tenantMode=SELLER)`、`ProductStore`+`ProductStoreRole(VENDOR)`。**不**初始化物理仓库与 `CarpaiFacilityMapping`（留后续 D2 切片）。
7. 新增独立用户组 `CARPAI_SELLER`，与既有 `CARPAI_MERCHANT` 并存（后者继续服务既有经销商/商户语义）。
8. 资质附件 ONB-1 只登记元数据（fileName/mimeType/fileSize/hash/contentLocation），不接收文件流；受控上传通道在 ONB-2。

## 2. 数据模型

实体定义：[entitymodel-merchant-onboarding.xml](../../plugins/carpai-erp/entitydef/entitymodel-merchant-onboarding.xml)（表名带下划线风格，如 `carpai_merchant_application`）。

### 2.1 CarpaiMerchantApplication（入驻申请主表）

| 字段 | 类型 | 约束/说明 |
|---|---|---|
| `applicationId` | id-vlong | PK，`getNextSeqId('CarpaiMerchantApplication')` |
| `applicationNo` | id-long | **唯一索引 `CARPAI_MA_NO_UQ`**；`MA + yyyyMMdd + 6 位序列` |
| `applicantUserLoginId` | id | 创建/归属经办人；索引 |
| `contactPartyId` | id | 经办人 Party（开通时用于 PartyRelationship） |
| `merchantPartyId` | id | 审核通过后回填的企业 Party；索引 |
| `shopName/storeType/uscc/businessLicenseNo` | 字符串 | 店铺名、店型、USCC、执照号；`uscc` 普通索引 |
| `enterpriseName/legalPersonName/registeredAddress` | 字符串 | 企业主体信息 |
| `contactName/contactPhone/contactEmail` | 字符串 | 联系人（列表视图掩码） |
| `brandNames/categoryCodes` | 字符串 | 品牌逗号串、类目码逗号串 |
| `agreementAccepted` | indicator | `Y/N` |
| `statusId` | id | 9 态状态机，见 §4；索引 |
| `submittedAt/reviewedAt/decidedAt/activatedAt` | date-time | 关键节点时间 |
| `reviewerUserLoginId/reviewComment/supplementNote` | 字符串 | 审核痕迹 |
| `provisionRef` | very-long | 开通产物 JSON（party/store/profile/hint） |
| `provisionError` | long-varchar | 最近一次开通失败摘要（截断 1000） |
| `createdByUserLogin/createdDate/lastUpdatedByUserLogin/lastUpdatedStamp` | 审计 | OFBiz 标准审计字段 |

普通索引：`CARPAI_MA_STATUS`(statusId)、`CARPAI_MA_USCC`(uscc)、`CARPAI_MA_APPLICANT`(applicantUserLoginId)、`CARPAI_MA_MERCHANTPARTY`(merchantPartyId)。

### 2.2 子表

- **CarpaiMerchantAppCategory**：PK `categoryRowId`；唯一索引 `CARPAI_MAC_UQ(applicationId,categoryCode)`；冗余 `categoryName` 与 `createdDate`。保存时先 `removeByAnd` 再插入（全量替换，服务端幂等）。
- **CarpaiMerchantQualification**：PK `qualificationId`；索引 `applicationId` 与 `(applicationId,qualType)`；字段含 `qualType`（枚举 ID `MQT_*`）、`fileName/mimeType/fileSize/contentLocation/fileHashSha256/statusId/expireDate/reviewNote`。
- **CarpaiMerchantReviewLog**：append-only，PK `reviewLogId`；索引 `applicationId`；`action/fromStatusId/toStatusId/operatorUserLoginId/operatorRole/comment/createdStamp`。

### 2.3 种子与演示

- seed（[CarpaiMerchantOnboardingSeedData.xml](../../plugins/carpai-erp/data/CarpaiMerchantOnboardingSeedData.xml)，reader=seed）：
  - 安全组 `CARPAI_SELLER`、`CARPAI_ONB_REVIEWER`、`CARPAI_ONB_APPLICANT`；
  - `RoleType MARKET_SELLER`、`PartyIdentificationType USCC`；
  - 枚举类型 `CARPAI_MA_STATUS`（9 值，enumCode 为短状态）、`CARPAI_MA_STORETYPE`（MST_FACTORY/MST_DEALER/MST_CATEGORY）、`CARPAI_MA_QUALTYPE`（MQT_* 6 值）。
- 同时在 [CarpaiErpSeedData.xml](../../plugins/carpai-erp/data/CarpaiErpSeedData.xml) 的 `CARPAI_TENANT_MODE` 下新增 `TM_SELLER`（enumCode=`SELLER`），[CarpaiTenantModeSupport.groovy](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiTenantModeSupport.groovy) 增加 `MODE_SELLER` 与 `TENANT_MODES=[FACTORY,DEALER,SELLER]`。
- ext 演示（[CarpaiMerchantOnboardingDemoData.xml](../../plugins/carpai-erp/data/CarpaiMerchantOnboardingDemoData.xml)，reader=ext）：两个演示账号（口令均 `ofbiz`）+ 样例单 `MA20261230000001`（SUBMITTED，CATEGORY，USCC `91310120MA1FL3XY2K`，含 2 类目/1 执照/1 提交流水）。
- 装载：`./gradlew.bat "ofbiz --load-data readers=seed,seed-initial,ext"`，新实体首次装载自动建表；之后**重启 OFBiz** 加载新 Groovy/服务/REST。

## 3. 端点 ↔ 服务 ↔ OpenAPI 映射

REST 前缀 `/rest/carpai`；REST 定义 [carpai.rest.xml](../../plugins/carpai-erp-bridge/api/carpai.rest.xml)，服务声明 [merchant-onboarding-services.xml](../../plugins/carpai-erp-bridge/servicedef/merchant-onboarding-services.xml)，实现 [CarpaiMerchantOnboardingServices.groovy](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiMerchantOnboardingServices.groovy)，契约 `contracts/openapi/sof-erp-commerce.yaml` tag `merchant-onboarding`。

| HTTP 端点 | Groovy/servicedef 服务 | auth | OpenAPI operationId |
|---|---|---|---|
| GET `/merchant/onboarding/config` | `carpaiGetOnboardingConfig` | 否 | getMerchantOnboardingConfig |
| POST `/merchant/applications` | `carpaiSaveMerchantApplication` | 登录 | createMerchantApplication |
| PUT `/merchant/applications/{applicationNo}` | `carpaiUpdateMerchantApplication` | 申请人本人 | updateMerchantApplication |
| POST `/merchant/applications/{applicationNo}/submit` | `carpaiSubmitMerchantApplication` | 申请人本人 | submitMerchantApplication |
| POST `/merchant/applications/{applicationNo}/supplement` | `carpaiResubmitMerchantSupplement` | 申请人本人 | resubmitMerchantSupplement |
| GET `/merchant/applications/mine` | `carpaiListMyMerchantApplications` | 登录 | listMyMerchantApplications |
| GET `/merchant/applications/{applicationNo}` | `carpaiGetMerchantApplication` | 本人或审核员 | getMerchantApplication |
| POST `/merchant/qualifications` | `carpaiRegisterMerchantQualification` | 申请人本人 | registerMerchantQualification |
| GET `/merchant/applications/{applicationNo}/qualifications` | `carpaiListMerchantQualifications` | 本人或审核员 | listMerchantQualifications |
| GET `/merchant/review/applications` | `carpaiListMerchantReviewQueue` | 审核员 | listMerchantReviewQueue |
| GET `/merchant/review/applications/{applicationNo}` | `carpaiGetMerchantReviewDetail` | 审核员 | getMerchantReviewDetail |
| POST `/merchant/review/applications/{applicationNo}/accept` | `carpaiAcceptMerchantApplication` | 审核员 | acceptMerchantApplication |
| POST `/merchant/review/applications/{applicationNo}/supplement-request` | `carpaiRequestMerchantSupplement` | 审核员 | requestMerchantSupplement |
| POST `/merchant/review/applications/{applicationNo}/approve` | `carpaiApproveMerchantApplication` | 审核员 | approveMerchantApplication |
| POST `/merchant/review/applications/{applicationNo}/reject` | `carpaiRejectMerchantApplication` | 审核员 | rejectMerchantApplication |
| POST `/merchant/review/applications/{applicationNo}/provision-retry` | `carpaiRetryMerchantProvision` | 审核员 | retryMerchantProvision |

> 路由顺序：`/merchant/applications/mine` 必须在 `/merchant/applications/{applicationNo}` 之前注册（carpai.rest.xml 已按此顺序），避免字面量被路径参数吞掉。

统一响应信封：`{ code: 0|错误码, message, httpResponseStatus, data }`；写操作成功 HTTP 200（创建草稿/资质为 201，由服务内 `ok(data,201)` 决定）。

## 4. 状态机

状态集合（`CarpaiMerchantOnboardingSupport.ST_*`）：
`DRAFT → SUBMITTED → REVIEWING → APPROVED → PROVISIONING → ACTIVE`，
旁路 `REVIEWING → SUPPLEMENT → SUBMITTED`（补正循环）、`SUBMITTED/REVIEWING/SUPPLEMENT → REJECTED`、`PROVISIONING → PROV_FAILED →（approve 或 provision-retry）→ PROVISIONING → ACTIVE`。

| 当前状态 | 允许动作（服务端 `ALLOWED_ACTIONS` 强校验） |
|---|---|
| DRAFT | submit / saveDraft / deleteDraft（deleteDraft 为预留） |
| SUBMITTED | accept / reject |
| REVIEWING | requestSupplement / approve / reject |
| SUPPLEMENT | resubmit / reject |
| APPROVED | provision（内部）/ provisionRetry |
| PROVISIONING | provisionRetry（卡单补偿） |
| PROV_FAILED | provisionRetry / approve |
| ACTIVE | 无（终态） |
| REJECTED | 无（终态；重新入驻需新建申请，USCC 在途冲突只拦在途三态） |

所有迁移在写主表的同一次调用中追加 `CarpaiMerchantReviewLog`；非法迁移返回 `409/40916`。

## 5. 校验规则（CarpaiMerchantOnboardingSupport）

- **USCC**：18 位；字符集 `0123456789ABCDEFGHJKLMNPQRTUWXY`（去除 I/O/S/V/Z）；按 GB 32100-2015 前 17 位加权（权重 `1,3,9,27,19,26,16,17,20,29,25,13,8,24,10,30,28`）计算第 18 位校验码。草稿允许空或非法时仅格式报错；提交时必须合法。
- **手机号**：`1[3-9]\d{9}`；座机：`0\d{2,3}-?\d{7,8}`。
- **邮箱**：常规 email 正则。
- **提交级必填**：uscc、enterpriseName、legalPersonName、shopName、storeType、contactName、contactPhone、contactEmail、categoryCodes、agreementAccepted=Y，且至少 1 个 `BUSINESS_LICENSE` 资质；`DEALER` 店型额外要求 `BRAND_AUTH` 资质。
- 所有字段错误聚合为一条 `422/42259`，`message` 以中文分号 `；` 连接，便于前端一次性展示。
- 资质登记：`qualType` 接受短码或 `MQT_*`；mimeType 限 `application/pdf、image/jpeg、image/png、image/jpg`；fileSize ≤ 10MB。
- 在途 USCC 冲突：同一 uscc 已存在状态 ∈ `[SUBMITTED, REVIEWING, SUPPLEMENT]` 的**其他**申请单时返回 `409/40916`，message 带原申请单号；终态/草稿不拦。

## 6. 鉴权矩阵

判定函数 `isReviewer(userLoginId)`：`admin` 直接放行；否则查 `UserLoginSecurityGroup` 当前时间窗口（fromDate ≤ now，thruDate 为空或 > now）内是否属于 `CARPAI_ONB_REVIEWER` 或 `FULLADMIN`（常量复用 `CarpaiTenantModeSupport.PLATFORM_ADMIN_GROUP`）。

| 能力 | 匿名 | 申请人本人 | 其他登录用户 | 审核员/FULLADMIN |
|---|---|---|---|---|
| GET config | ✅ | ✅ | ✅ | ✅ |
| 创建/更新/提交/补正自己的申请 | — | ✅ | 40433（不暴露存在性） | 不适用（审核动作另走审核端） |
| 登记资质 | — | ✅ | 40433 | — |
| 查看申请详情/资质 | — | ✅（PII 掩码在列表，详情本人也走掩码 `buildDetailView(reviewer=false)`） | 40433 | ✅ 明文 |
| 我的申请列表 | 40311 | 仅本人单 | — | — |
| 审核队列/详情/5 个审核动作 | 40311 | 40311（即使是本人单） | 40311 | ✅ |

> 越权访问统一返回 `404/40433`（「不存在或无权访问」），避免申请单号枚举；未登录访问需登录端点返回 `403/40311`。审核员访问审核端动作不校验申请归属（审核员不是申请人）。

审计：写操作追加 `CarpaiAuthAudit`，事件类型 `ONB_CREATE / ONB_SUBMIT / ONB_ACCEPT / ONB_SUPPLEMENT_REQ / ONB_APPROVE / ONB_REJECT / ONB_PROVISION`（结果 success/failure，reason 存申请单号/开店产物/失败摘要，截断 255）。业务审核痕迹另存 `CarpaiMerchantReviewLog`，两类审计用途不同。

## 7. 错误码（contracts/errors/error-codes.md §2.13）

| HTTP | code | 触发场景 | 客户端处理 |
|---|---|---|---|
| 403 | **40311** | 未登录；非审核员访问审核端；（申请人侧登录兜底） | 引导登录或提示无权限 |
| 404 | **40433** | 申请不存在，或当前用户非申请人/审核员 | 提示「申请不存在或无权访问」，不区分两种情况 |
| 409 | **40916** | 非法状态迁移、非 SUPPLEMENT 补正重提、在途 USCC 冲突、重复/无需的开店动作 | 刷新详情后按最新状态展示可执行动作 |
| 422 | **42259** | 主体/联系方式/USCC/材料/协议/资质元数据校验失败；补正或驳回 comment 为空 | 按 message 分号拆分定位字段 |
| 500 | 50001 | 未捕获异常；开店编排失败（申请落 PROV_FAILED，可重试） | 提示稍后重试；PROV_FAILED 时展示重试入口 |

> 规划阶段曾预占 40310，实施时发现该码已被直播 ATP（D4/D5）占用，ONB-1 顺延为 **40311**；error-codes.md 与本映射、OpenAPI 描述均以 40311 为准。

## 8. 幂等开店编排（provisionMerchantStore）

审核通过（或 PROV_FAILED 重试）时执行，全部步骤「先查后建」，重试安全：

1. 主单置 `PROVISIONING` 并写 PROVISION 流水；
2. `merchantPartyId` 为空时取 `Party` 序列，创建 `Party(partyTypeId=PARTY_GROUP,statusId=PARTY_ENABLED)` + `PartyGroup(groupName=enterpriseName)` + `PartyRole(MARKET_SELLER)` + `PartyIdentification(USCC, uscc)`；
3. 申请人 UserLogin 加入 `CARPAI_SELLER`（已存在生效组则跳过；新增 `UserLoginSecurityGroup` 带 `fromDate=now`）；
4. 经办人 `contactPartyId` → 企业 Party 的 `PartyRelationship`：关系类型按 `OWNER → EMPLOYMENT → ASSOCIATED` 顺序选择库中存在者，已存在同类型关系则跳过；
5. `ensureTenantProfile`：按 partyId 查 `CarpaiTenantProfile`，存在但非 SELLER 则更新为 SELLER/ACTIVE，不存在则创建；
6. `ensureProductStore`：先按 `payToPartyId=merchantPartyId` 查既有 ProductStore，存在则复用（PROV_FAILED 重试不重复建店），否则取新 productStoreId 创建；由于 `ProductStoreRole` 有 FK 指向 `PartyRole(partyId,VENDOR)`，先幂等补建企业的 `VENDOR` PartyRole，再确保 `ProductStoreRole(productStoreId, merchantPartyId, VENDOR, fromDate=now)`；
7. 经办人→企业关系：`PartyRelationship` 联合主键含 `roleTypeIdFrom/roleTypeIdTo`（PG NOT NULL），按库中种子可用性选择 `OWNER/OWNER→MARKET_SELLER`，回退 `EMPLOYMENT/EMPLOYEE`、`ASSOCIATED/ASSOCIATED`，并先给经办人补对应 PartyRole；关系状态使用 `statusId=PARTYREL_CREATED`（PARTY_REL_STATUS 合法值，不是 `ACTIVE`）；
8. Party 创建成功后**立即回写 `merchantPartyId` 并 store**，后续步骤失败重试时复用同一企业主体，避免孤儿 Party；
9. 成功：主单 `ACTIVE` + `activatedAt` + `provisionRef=JsonOutput`（含 merchantPartyId/sellerGroup/tenantProfileId/productStoreId/`storeProfileHint{code,ofbizStoreId,ofbizPartyId,name,currencyCode:CNY,status:active}`），写成功审计；
10. 任一步异常：主单回写 `PROV_FAILED` + `provisionError`（独立 try 保护回写本身），写 failure 审计，返回 `500/50001` 失败信封；审核员可调 `provision-retry` 或再次 `approve`（PROV_FAILED 允许）重入。

> `storeProfileHint` 是给 Medusa BFF 的投影载荷建议；BFF 在 approve/provision-retry 成功后可 upsert `store_profile`（store code、OFBiz party/store id、名称、active），OFBiz 仍是权威。

## 9. 与前端切片的边界

- **S5 Medusa BFF**：新增 OFBiz merchant client（JWT 换票/透传、超时与 502 包装），`src/api/store/onboarding/*` 代理申请人端点、`src/api/admin/onboarding/*` 代理审核端点；`lib/authz.ts` 增量能力 `merchant.seller`（申请人）与 `merchant.onboarding.review`（审核员）。BFF 不做业务裁决，只做认证、能力守卫与（可选）`store_profile` 投影。
- **S6 Storefront**：`/sell` 招商首页、`/sell/apply` 多步申请（草稿→资质元数据→提交）、`/sell/status/[applicationNo]` 时间线与补正；组件目录 `src/modules/merchant-onboarding/`；入口仅放页脚与首页 CTA，不改顶部导航 IA。
- **S7 Admin**：`src/admin/routes/onboarding/page.tsx` 队列（Tab/筛选/分页）与 `onboarding/[applicationNo]/page.tsx` 详情/审核动作；参照既有 `src/admin/routes/erp` 菜单注册与 admin route 的 session/bearer 鉴权范式。

## 10. 验证

```bash
# 五方一致性（REST/servicedef/Groovy/错误码/OpenAPI）
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --json

# OpenAPI lint（warning 可接受，error 必须为 0）
export PATH="/d/studying/Carpfamily/tools/node-v22.23.5-win-x64:$PATH"
contracts/node_modules/.bin/redocly.cmd lint contracts/openapi/sof-erp-commerce.yaml

# 编译 + 定向 CodeNarc
JAVA_HOME='D:\programs\JDK' ./gradlew.bat compileGroovy compileTestGroovy --console=plain
JAVA_HOME='D:\programs\JDK' ./gradlew.bat codenarcOnb \
  --init-script runtime/tmp/onb-codenarc.init.gradle --console=plain

# Jupiter 切片测试（suite=carpaimerchantonboarding）
JAVA_HOME='D:\programs\JDK' ./gradlew.bat compileTestGroovy \
  "ofbiz --test component=carpai-erp-bridge --test suitename=carpaimerchantonboarding" --console=plain
```

HTTP 冒烟与浏览器 E2E 证据在 S8 回填至 [.trae/specs/merchant-onboarding/evidence/](../../.trae/specs/merchant-onboarding/evidence/)。
