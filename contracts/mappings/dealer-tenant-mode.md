# 经销商模式（DEALER）租户模式与守卫契约（D1）

> 版本：v1.0（2026-12-28）
> 切片：D1「tenantMode 数据字段 + 经销商权限组 + 服务守卫 + 新错误码段」，对应
> [../../docs/blueprints/dealer-edition-trim-matrix.md](../../docs/blueprints/dealer-edition-trim-matrix.md) §9.2-D1。
> 权威实现：OFBiz `carpai-erp`（实体/种子）+ `carpai-erp-bridge`（服务/REST/ECA）。
> 本文件是 REST、servicedef、Groovy、OpenAPI、错误码注册表五方一致性的人类可读映射。

## 1. 边界与权威

1. `tenantMode` 是 **Party/租户级数据字段**，权威存储为 OFBiz 实体 `CarpaiTenantProfile`（`partyId` 唯一）；多租户 A 形态不使用全局环境变量描述具体租户。
2. 模式取值 `FACTORY | DEALER`（枚举 `CARPAI_TENANT_MODE`）；经销商交付形态 `dealerDeployment = MULTI_TENANT | STANDALONE_TRIM | EXTERNAL_ERP`（枚举 `CARPAI_DLR_DEPLOY`），仅 DEALER 必填。
3. 经销商**权限组** `CARPAI_DEALER` 负责菜单/屏幕/原生服务的粗粒度授权（不授予 `MANUFACTURING`/`HUMANRES`/`OFBTOOLS`）；**模式守卫**负责即使账号持有更宽权限，只要其主体档案为 DEALER，被登记的关闭域写服务仍在服务端被阻断。两者是纵深防御，不是二选一。
4. Medusa 侧本切片**不新增 tenantMode 字段/双权威**：管理端导航裁剪继续使用 `lib/authz.ts` 的角色 capability 矩阵（`MERCHANT` 角色）；需要模式视图时由 BFF 代理 `GET /admin/erp/...`（后续切片）或前端直连本契约 OFBiz 端点。
5. 关闭功能**不删库表、不卸载主干组件**；ECA 是追加式扩展，删除 `bizac.xml` 中对应规则即可恢复，升级漂移可控。

## 2. 数据模型

### 2.1 CarpaiTenantProfile（[entitymodel.xml](../../plugins/carpai-erp/entitydef/entitymodel.xml)）

| 字段 | 类型 | 约束/说明 |
|---|---|---|
| `tenantProfileId` | id-vlong | PK，`delegator.getNextSeqId` 取号 |
| `partyId` | id | **唯一索引 `CARPAI_TP_PARTY_UQ`**；租户主体 Party |
| `tenantMode` | id | `FACTORY/DEALER`（`CARPAI_TENANT_MODE`） |
| `dealerDeployment` | id | 可空（FACTORY 为空）；DEALER 必填 |
| `externalErpVendor` | id-long | 形态 C 厂商标识：`kingdee/yonyou/guanjiapo/industry-wms/custom` |
| `statusId` | id | `ACTIVE/DISABLED`（`CARPAI_TENANT_STATUS`），仅 ACTIVE 参与解析 |
| `createdByUserLogin/createdDate/updatedByUserLogin/updatedDate` | 审计字段 | 仅平台管理员可写 |

审计复用 `CarpaiAuthAudit`：拒绝事件 `eventType=DLR_DOMAIN_DENY`（15 字符，`eventType` 列为 varchar(20)），`result=failure`，`reason=<DOMAIN>:<targetService>`（截断 255）；档案变更 `eventType=TENANT_UPSERT`，`result=success`，`reason=created|updated:CarpaiTenantProfile:<partyId>`。

### 2.2 种子与演示数据

- 生产 seed（[CarpaiErpSeedData.xml](../../plugins/carpai-erp/data/CarpaiErpSeedData.xml)）：`SecurityGroup CARPAI_DEALER`（无附加权限）+ 3 个枚举类型与枚举值。
- ext 演示（[CarpaiDealerDemoData.xml](../../plugins/carpai-erp/data/CarpaiDealerDemoData.xml)，仅 `readers=...,ext`）：
  - 主体 `CARPAI_DLR_DEMO`（PartyGroup）；
  - 账号 `carpai_dealer` / 口令 `ofbiz`（`{SHA}` 哈希沿用 OFBiz 官方 demo，**仅本地演示，生产必须改密/走统一注册**）；
  - 组：`REST-API` + `CARPAI_DEALER` + `CARPAI_MERCHANT`；
  - 档案：`UTP_DEALER_DEMO` → DEALER / MULTI_TENANT / ACTIVE。
- 装载/变更后必须 `--load-data readers=seed,seed-initial,ext` 并重 启 OFBiz（新实体建表 + 种子生效，项目既定教训）。

## 3. 模式解析（carpaiGetTenantMode）

服务：`carpaiGetTenantMode`（auth=true，GET `/rest/carpai/tenant/mode`）。解析顺序：

1. 无 `userLogin`（系统/内部/EEC 无上下文）→ `source=SYSTEM`，按 FACTORY 口径放行；
2. `FULLADMIN` 组成员或 `admin` → `source=PLATFORM_ADMIN`（有效模式 FACTORY，不被守卫拦截）；
3. `UserLogin.partyId` 命中 ACTIVE `CarpaiTenantProfile` → `source=PROFILE`，模式取档案；
4. （预留）上下文 `productStoreId` → `ProductStore.payToPartyId` 对应档案；
5. 环境变量 `CARPAI_TENANT_MODE=FACTORY|DEALER`（单租户 B/C 部署）→ `source=ENV`；
6. 兜底 `source=DEFAULT_FACTORY`（保证升级后既有工厂行为不变）。

返回 `data` 见 OpenAPI `TenantModeView`：`tenantMode/source/partyId/dealerDeployment/externalErpVendor/closed/enforcedClosedDomains/knownDomains/profile`。

## 4. 守卫链路（两条，共用同一判定）

### 4.1 REST 自检

`GET /rest/carpai/tenant/domains/{domain}/guard[?targetService=...]` → `carpaiCheckTenantDomain`：

- 合法 `domain` 见 `CarpaiTenantModeSupport.KNOWN_DOMAINS`（含 `MANUFACTURING/HUMANRES` 与开放域）；非法 → `422/42254`。
- DEALER 且 domain ∈ `ENFORCED_CLOSED_DOMAINS = [MANUFACTURING, HUMANRES]` → `403/40305`，写 `DLR_DOMAIN_DENY`；其余 `200 {allowed:true}`。

### 4.2 服务 ECA（模式层强制点，与 stock RBAC 纵深防御）

[bizac.xml](../../plugins/carpai-erp-bridge/servicedef/bizac.xml) 在目标服务 **`auth` 事件**同步调用 `carpaiDealerDomainGuard`（`auth=false`，`use-transaction=true`）。ECA `<set>` 注入常量 `domain/targetService`（ECA action 不支持 field-map 传值）。

已核对框架源码（`ServiceEcaAction` / `ServiceDispatcher`）的三条关键语义，配置与测试均按此实现：

1. **必须显式 `ignore-failure="false"`**：ECA `<action>` 的 `ignore-failure` 默认值为 `true`，会吞掉守卫返回的 `responseMessage=fail`；当前 9 条规则均已显式关闭。守卫 fail 后 `ServiceDispatcher` 在调用目标引擎前跳过执行（IN 校验与引擎均不执行，OUT 校验对 failure 结果也跳过，见 `ModelService.validate` 的 `resultServiceContainsError`）。
2. **审计独立提交**：ECA `<action>` 的 `new-transaction` 默认为 `true`，守卫在独立事务中写 `CarpaiAuthAudit(DLR_DOMAIN_DENY)` 并提交；即使外层目标服务随后因 stock 权限异常回滚，拒绝审计仍持久（满足安全审计要求）。
3. **与 OFBiz 原生权限是两层**：`auth` 事件 ECA 在 `ServiceDispatcher.checkAuth` **之前**执行，但 ECA fail Map 只跳过引擎调用，`checkAuth` 仍会无条件执行。因此：
   - 标准 `CARPAI_DEALER` 账号（未授予 `MANUFACTURING_*`/`HUMANRES_*`）→ 第一道 stock RBAC 直接抛 `ServiceAuthException`（HTTP 403），目标引擎同样不执行；
   - 持有更宽 stock 权限但主体档案为 DEALER 的账号（越权误配/内部宽权账号）→ 第二道模式 ECA 返回 `responseMessage=fail` + 40305 文案并写审计。

当前登记的受控写服务（curated 首批，新增时追加同构 ECA）：

| 域 | 目标服务 |
|---|---|
| MANUFACTURING | `createProductionRun`、`addProductionRunRoutingTask`、`createProductionRunTaskCosts`、`createMrpEvent`、`createBOMAssoc` |
| HUMANRES | `createEmployment`、`createEmployee`、`createPartyQual`、`createPerfReview` |

放行：系统/无登录内部调用、`FULLADMIN`/admin、FACTORY 主体、未正向解析为 DEALER 的上下文。守卫自身抛异常时记录 error 并 fail-open（避免守卫缺陷拖垮全平台制造服务）；**拒绝只发生在已确认 DEALER 命中关闭域时**，多租户生产部署的主体映射必须显式配置。

> 覆盖边界：ECA 是「模式驱动的纵深防御」，不是 OFBiz 全量服务的完整授权矩阵；未登记 ECA 的制造/人力服务仍由 `CARPAI_DEALER` 权限组与 OFBiz 原生授权拦截。后续按客户实际调用面扩充 ECA 清单。

### 4.3 邻接域口径登记（2027-01-01 评审结论：不扩 ECA，如实登记边界）

审计发现「ECA 仅挂制造 5 + 人力 4 共 9 条，MES/QC/直播/订单域无强制」，逐域核实后结论如下（均不改变 `ENFORCED_CLOSED_DOMAINS = [MANUFACTURING, HUMANRES]`）：

| 域 | 口径 | 依据 |
|---|---|---|
| QC（`CarpaiQc*`） | **经销商保留域，不关闭**。QC 是 carpai-erp-bridge 自建实体/服务，非 OFBiz stock；IQC 挂采购收货（`receiveInventoryProduct`，经销商开放域）、OQC 挂发货（`shipOrder`，开放域），进货到货抽检是经销商刚需；`IPQC/FCT` 虽为制造邻接类型，但自动建单只挂收货/发货事件，制造工单源头已被上表 5 条 ECA 拦截 | 服务层另有 `CARPAI_QC_INSPECTOR/CARPAI_QC_REVIEWER/FULLADMIN` 角色闸门（40312）；`CARPAI_DEALER` 组无 QC 组绑定，最小权限账号本来就进不去 |
| MES（`/mes/v1/*`） | **不入租户模式守卫体系**。`auth="false"` 服务按设计无 OFBiz 会话，`resolveTenantContext` 只会解析为 SYSTEM 放行，挂 ECA 是空操作；鉴权是 API Key + HMAC + 时间窗 + Nonce | 制造写源头已被 ECA 拦截：DEALER 主体建不出 `WorkEffort`，MES 回传（完工/工时/质量/领料）失去可挂对象；下发/进度查询（`carpaiMesDownloadWorkOrder`/`GetWorkOrderStatus`）查的是制造工单，DEALER 无工单可查。~~残余风险：实例级 API Key 不区分租户~~ **已由 MES-TENANT-1 消除（2027-01-01）**：租户级凭据表 `CarpaiMesCredential`（secret 绑定 partyId）+ 回传三级归属校验（403/40313）+ 出站租户端点，详见 [mes-integration.md §7.1](mes-integration.md) |
| 直播（`CarpaiLive*`） | **开放域（现状口径，评审确认保持）**。`LIVE` 在 `KNOWN_DOMAINS` 开放清单中；裁剪矩阵 §4.4 直播为经销商可选形态 | 无需 ECA；写权限沿用直播切片自有的店铺写校验（`live-admin-guard` 模式）与审计 |
| 订单 | **经销商核心开放域，不适用守卫**。进销存/结算正是 DEALER 裁剪版保留能力；`changeOrderStatus` 挂的 ECA 是 Medusa 推送（commit 事件），与模式守卫无关 | 无 |

> 该表是「无 ECA ≠ 无防线」的逐域说明：QC/MES/直播/订单各自有独立防线（角色闸门/HMAC+源头拦截/店铺守卫/开放域设计），不是守卫遗漏。

## 5. 档案管理（平台管理员）

| 端点 | 服务 | 说明 |
|---|---|---|
| `GET /tenant/profiles` | `carpaiListTenantProfiles` | 仅 `FULLADMIN`，否则 `403/40306` |
| `POST /tenant/profiles` | `carpaiUpsertTenantProfile` | 按 `partyId` upsert；仅 `FULLADMIN` |

POST 体：`{partyId, tenantMode, dealerDeployment?, externalErpVendor?, statusId?}`。

- 校验失败 → `422/42254`（枚举非法、DEALER 缺 deployment、长度超限、statusId 非法）；
- 新建 → `201 {created:true, profile}`；同 party 更新 → `200 {updated:true, profile}`；
- 唯一索引并发冲突兜底 → `409/40913`（预查 + `23505/CARPAI_TP_PARTY_UQ` 识别）；
- 非管理员读写 → `403/40306`（防经销商自行切换 `tenantMode` 提权）。

## 6. 错误码（已登记 [../errors/error-codes.md](../errors/error-codes.md) §2.9）

| HTTP | code | 语义 |
|---|---|---|
| 403 | 40305 | DEALER 访问已关闭域写服务被模式守卫阻断（ECA/自检，审计 DLR_DOMAIN_DENY） |
| 403 | 40306 | 非 FULLADMIN 读写租户模式档案 |
| 404 | 40429 | 租户档案 ID 不存在（预留，按 ID 查询端点） |
| 409 | 40913 | 同 partyId 档案唯一冲突 |
| 422 | 42254 | 模式/形态/域参数校验失败 |

编码规则满足 `code // 100 == HTTP` 且序号在 1..99；不得与仓储并行切片的 40307/40430/40914/42255 混用（该段属于未跟踪的 warehouse-foundation 在制切片，由其负责人登记）。

## 7. 测试与验收

- Jupiter：[CarpaiTenantModeServicesTests.groovy](../../plugins/carpai-erp-bridge/src/test/groovy/org/apache/carpai/bridge/test/CarpaiTenantModeServicesTests.groovy)，testdef `carpaidealertenant`。**2026-12-28 实机运行 2/2 通过**（`Tests: 2, Passed: 2, Failed: 0, Errors: 0`，报告 `runtime/logs/test-results/carpaidealertenant.xml`）：
  1. 非管理员 40306、参数 42254、建档 201、同 party 更新、列表、`TENANT_UPSERT` 审计；
  2. DEALER 模式解析、自检 40305/开放域 200/非法域 42254、FACTORY 与 admin 放行；
  3. **ECA 端到端**：测试通过 `grantStockPermission` 建测试组 `UT_D1_MFG` 并授予 `MANUFACTURING_CREATE`（模拟持宽权的 DEALER 账号），调 `createProductionRun` 返回 `responseMessage=fail` 且 errorMessage 含 `MANUFACTURING`；`DLR_DOMAIN_DENY` 审计 ≥3 且含 `createProductionRun` 目标名。未授 stock 权限的最小权限 dealer 由框架 `checkAuth` 先抛 `ServiceAuthException`（见 §4.2 两层模型，不重复在 Jupiter 断言框架行为）。
- 运行命令（注意 `--test` 属性必须分别重复传入）：

```powershell
$env:JAVA_HOME="D:\programs\JDK"
.\gradlew.bat compileTestGroovy "ofbiz --test component=carpai-erp-bridge --test suitename=carpaidealertenant" --console=plain
```

- 运行前提：PG17 运行中（127.0.0.1:5432/ofbiz，ofbiz/ofbiz），已建 `carpai_tenant_profile` 表并装载 `CARPAI_DEALER` 组与 D1 枚举/演示种子；`JAVA_HOME=D:\programs\JDK`。
- 数据装载（2026-12-28 终态已验证）：`ofbiz --load-data readers=seed,seed-initial,ext` 全量 **BUILD SUCCESSFUL**，D1 种子与 [CarpaiDealerDemoData.xml](../../plugins/carpai-erp/data/CarpaiDealerDemoData.xml)（8 values）随 reader 正常入库（`carpai_dealer/ofbiz`、`CARPAI_DEALER` 绑定、`UTP_DEALER_DEMO` DEALER 档案，PG 计数已核验）。期间曾遇到两个已解决问题：① 枚举类型 ID `CARPAI_DEALER_DEPLOYMENT`（24 字符）超 `EnumerationType` 主键 varchar(20)，已更名 `CARPAI_DLR_DEPLOY`；② 并行 warehouse-foundation 切片的 model 资源曾缺 `reader-name="main"` 导致全量装载中断，该切片随后自行补齐（当前 [ofbiz-component.xml](../../plugins/carpai-erp-bridge/ofbiz-component.xml) 26-27 行已合规）。单独装载文件时 `--load-data file=` 必须用无盘符相对路径（盘符冒号会被 Gradle 任务名解析误判为项目分隔符）。
- HTTP 冒烟（2026-12-28 本机 OFBiz 8089 实跑通过，demo 数据已还原 DEALER）：
  1. `carpai_dealer/ofbiz` Basic 换 JWT 成功；`GET /rest/carpai/tenant/mode` → 200 `tenantMode=DEALER/source=PROFILE/partyId=CARPAI_DLR_DEMO/dealerDeployment=MULTI_TENANT`；
  2. `GET /rest/carpai/tenant/domains/MANUFACTURING/guard` → **HTTP 403 + code=40305**（中文消息含域与目标服务）；`INVENTORY` → 200 `allowed=true`；非法域 `BOGUS` → HTTP 422 + code=42254；
  3. dealer 调 `GET /tenant/profiles` → HTTP 403 + code=40306（非管理员不可查档案）；
  4. admin（`admin/ofbiz`）列档案 → 200 且含 `UTP_DEALER_DEMO`；`POST /tenant/profiles` 切 `tenantMode=FACTORY`（body 中 `dealerDeployment` 用规范码 **`MULTI_TENANT`**，不是枚举 ID `DD_MULTI`）→ code=0；同一 dealer JWT 再查 mode 立即变 FACTORY、MANUFACTURING guard 变 200 放行（证明模式数据驱动而非账号固定）；切回 DEALER 后 guard 恢复 403/40305；
  5. 审计表 `carpai_auth_audit` 实测：`DLR_DOMAIN_DENY/result=failure` 与 `TENANT_UPSERT/result=success` 均落库（ECA action 独立事务，拒绝审计持久）。
  6. 原生制造写入口的 stock RBAC 拦截路径由 Jupiter E2E（授宽权后 ECA 仍阻断）+ 框架 `checkAuth` 语义共同覆盖；未在 HTTP 层直连 `createProductionRun`（REST 未暴露该 stock 服务），生产部署后建议经真实制造写端点补一轮越权冒烟（见矩阵 D1 残余项）。
- 静态收口：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py`（本切片相关项必须通过；若全树因并行在制切片报错，需确认报错文件不属于本切片并在交付说明中列明）。

## 8. 与经销商裁剪矩阵的对应关系

- 本文件实现矩阵 §9.2-D1 的后端主体：数据级字段、`CARPAI_DEALER` 权限组、服务端守卫、审计、错误码段、契约与测试。
- 仍未完成的 D1 外延（不在本切片冒充完成）：
  - OFBiz 后台经销商专属菜单 profile/屏幕级裁剪的可视化验收（当前靠权限组隐藏 + ECA 强制）；
  - Medusa Admin 按 `tenantMode` 动态导航（当前按 MERCHANT 角色 capability）；
  - 多实例/多租户生产部署下的跨 scope 越权冒烟与 `CARPAI_TENANT_MODE` 环境变量在 B/C 形态部署清单中的固化；
  - 40429 对应的按 ID 档案查询端点（当前列表/upsert 按 partyId，码段预留）。
