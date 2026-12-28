# SOFBiz 仓库与价格模块工程审计报告

> **迁移说明（2026-12-26 第二阶段）**：下文机械取证命令中的 `.trae/skills/engineering-audit/` 是审计时点路径；该完整核心已迁移至用户级全局技能源（通常为 `~/.trae-cn/skills/engineering-audit`），SOFBiz 画像现位于 [.trae/skills/sofbiz-audit-profile/SKILL.md](../../.trae/skills/sofbiz-audit-profile/SKILL.md)。当前工作区已删除旧仓库副本但尚未提交；如需复现审计时点文件，请查看迁移前提交 `3bb94c7` 或后续删除提交的父提交。

## 0. 审计信息

| 项 | 填写 |
|---|---|
| 被审项目 / 代码库 | SOFBiz（`d:\studying\Carpfamily\SOFBiz`）— OFBiz（ERP 仓：原料/半成品/成品/售后仓）+ carpai-erp-bridge + Medusa（商品仓/价格） |
| 审计范围 | 仓库（库存模型、仓间调拨、销售扣减、退货回补）与价格（进货价/成本构成、出货价、低于进货价异常报警与人工确认）相关实现、契约、规格、种子数据与测试 |
| 版本基准 | 分支 `main`，`3bb94c73dc832cbcc788ed16c0591c668206e4f5`；工作区脏：10 modified / 19 untracked（并行 M4 任务产物，未提交，本轮未触碰） |
| 模式 | full（模块聚焦：warehouse + pricing；focus=all；depth=standard） |
| 审计日期 / 审计人 | 2026-12-26 / engineering-audit（Finder + 独立 Refuter） |
| 证据来源 | 仓库源码（`file:line`）、种子 XML、OpenAPI 契约、规格/蓝图/任务清单、`collect_evidence.py` 输出、独立子代理盘点与反驳复核 |
| 总体结论 | 🔴 不通过 |
| 结论依据（一句话） | 用户要求的 5 条仓库规则与 3 条价格规则在当前代码中均无实现闭环：无半成品/售后仓、无成品仓→商品仓调拨、无销售扣减 ERP 库存、无退货回补、无进货价成本模型、无低于进货价告警与人工确认；契约/任务状态却声称「OFBiz 为唯一硬扣减点」「一仓对一 location」「TR-3.3 已完成」，形成规格-实现漂移。 |
| 审计模式与基点 | full；focus=all / depth=standard；无 `--diff-base` |
| 机器报告校验 | 本轮未产出 JSON 机器报告，未运行 `validate_audit_report.py`（不声明 schema 合规/CI 可用） |

机械取证命令（2026-12-26 执行）：

```powershell
git rev-parse --abbrev-ref HEAD; git rev-parse HEAD; git status --short
python .trae/skills/engineering-audit/scripts/collect_evidence.py --root .
```

关键输出摘要：`branch/HEAD = main / 3bb94c73...`；`dirty/untracked = 10 / 19`；`CI workflows = 12`；`contracts = 24`；`specs = 28`；`adr files = 0`；FLAGS 含 `A5/C4 工作区不干净`、`A8 近 20 提交仅 1 名作者`、`A6 CI 工作流未监听当前分支 main（分支过滤：[]）`、`A2 未发现 ADR`。

---

## 1. 审计三问

| # | 问题 | 判定 | 关键证据 |
|---|---|---|---|
| Q1 | 承诺清楚吗？ | 🟡 | 接口契约存在（`contracts/openapi/sof-erp-commerce.yaml:58,83,112`；`contracts/mappings/core-objects.md:12,48-54,105`），但用户本轮给出的 5 条仓库规则与 3 条价格规则未被写成任何验收规格/非目标；已批准 spec 仅登记了价格/库存的小范围缺口（`docs/specs/ofbiz-medusa-contract/spec.md:60-63` D5）。 |
| Q2 | 承诺被机器验证过、且验证到最终产物吗？ | 🔴 | 无任何测试/门禁/最终产物验证上述规则：库存读服务仅 `carpaiGetInventory`（`plugins/carpai-erp-bridge/servicedef/services.xml:38-48`）；无调拨/减库存/退货入库调用（对 `plugins/carpai-erp-bridge` grep `transferInventory|receiveInventory|createInventoryItem|adjustInventory|reserveProductInventory|FacilityLocation|ProductStoreFacility` 无命中）；Medusa 商品仓为静态种子 `stocked_quantity: 1000000`（`medusa/apps/backend/src/migration-scripts/initial-data-seed.ts:830-838`）。 |
| Q3 | 没被验证的部分写明并有人签字了吗？ | 🟡 | D5 如实登记了 partyId/阶梯价缺口（`docs/specs/ofbiz-medusa-contract/spec.md:60-63`），`ofbiz-sync` 注释承认 `metadata.ofbiz_atp` 只是 v1 快照（`medusa/apps/backend/src/jobs/ofbiz-sync.ts:23`）；但仓库/定价/成本模型无专门非目标与签字，且任务清单把未实现的 TR-3.3 标为 `completed`（`.trae/specs/platform-m3-m7/tasks.md:80-108`）。 |

---

## 2. 结论摘要

### 业务规则逐条对照

| # | 业务规则 | 现状 | 判定 |
|---|---|---|---|
| R1 | ERP 仓含物料仓、半成品、成品仓、售后仓，与商品仓隔离 | 仅 8 个 `WAREHOUSE`（3 组 `_RM/_FG` + 钢材 2 仓，`plugins/carpai-erp/data/CarpaiErpSeedData.xml:77-84`），无 `FacilityType` 区分、无半成品/WIP 仓、无售后仓、无 `FacilityLocation`、无 `ProductStoreFacility` | 🔴 |
| R2 | 成品仓划拨到商品仓：成品仓 -1、商品仓 +1 | 无调拨/划拨服务或脚本；Medusa 与 OFBiz 库存无任何写联动（`medusa/apps/backend/src/subscribers/` 仅 `ofbiz-order-sync.ts`、`live-order-attribution.ts`，均只处理 `order.placed` 建单/归因） | 🔴 |
| R3 | 商品仓数量随销售量减少 | 仅 Medusa 内建 reservation 扣减自身 `stocked_quantity`，与 OFBiz 成品仓无关；OFBiz 建单刻意绕过库存检查（`docs/specs/ofbiz-medusa-contract/spec.md:53`；`CarpaiBridgeServices.groovy:355-443` 无库存/预留动作） | 🔴 |
| R4 | 商品仓售后退货 -1、生产仓售后仓 +1 | Medusa 售后路由只落 `erp_after_sales_case` 并推 OFBiz（`medusa/apps/backend/src/lib/erp-after-sales-sync.ts:88-107`），未调用原生 return/库存移动；OFBiz 仅建 `ReturnHeader(needsInventoryReceive:'Y')`/`ReturnItem(receivedQuantity:0)`（`CarpaiAfterSaleServices.groovy:82-141`），无收货、无售后仓入库 | 🔴 |
| R5 | OFBiz 产品价（含制造毛利）为 Medusa 进货价基础；进货价 = OFBiz 价 + 物流/资金/人工成本 | OFBiz 仅单一 `ProductPrice(DEFAULT_PRICE, productPricePurposeId="PURCHASE")`（`CarpaiErpSeedData.xml:87-439`），无 `SupplierProduct`、无物流/资金/人工成本组件（仅钢材工时费率 `:499`）；Medusa 无成本/进货价字段（`medusa/apps/backend/src` grep `unitCost|成本|毛利|进货价|出货价|margin|landed|bottomPrice|floorPrice` 无命中）；`ofbiz-sync` 仅把 OFBiz 单价覆盖到 "OFBiz ERP" 价目表（`medusa/apps/backend/src/jobs/ofbiz-sync.ts:105-139`） | 🔴 |
| R6 | 出货价 > 进货价合理，否则异常报警 + 人工确认（促销/尾货甩卖例外） | 全仓无低于成本检测、无价格底线、无促销/清仓例外审批、无报警与人工确认记录；直播价守卫仅校验「直播价不高于原价」（`CarpaiLiveServices.groovy:831-839`），不比较成本 | 🔴 |
| R7 | 隔离但数据打通（成品仓↔商品仓） | 仅单向只读同步：每 30 分钟把**全仓** ATP 求和写入 `metadata.ofbiz_atp`（`ofbiz-sync.ts:66-70,83`），无写回、无成品仓维度 | 🟡 |

### 亮点（保留）

1. 库存读接口与契约已成型：`carpaiGetInventory`（`servicedef/services.xml:38-48`，实现 `CarpaiBridgeServices.groovy:91-145`）返回 onHand/ATP/reserved，支持 `facilityId` 过滤；契约 `contracts/openapi/sof-erp-commerce.yaml:83-110,734-759`。
2. 定价接口与口径有基础：`carpaiGetPrice`（`CarpaiBridgeServices.groovy:147-207`）支持 `CarpaiPriceTier`/`ProductPrice`/`CarpaiPriceLock` 优先级；价格锁/阶梯实体已建模（`plugins/carpai-erp/entitydef/entitymodel.xml:62-77,105-121`）。
3. 已知缺口采取如实登记而非造假：spec D5、`ofbiz-sync.ts:23` 注释、蓝图 `docs/blueprints/m1-data-model-fields.md:37,43-48` 已把仓库/采购价/成本字段列为规划项。

### 主要缺口

| # | 严重度 | 缺口 | 证据 | 风险 |
|---|---|---|---|---|
| F1 | P1 | 仓储网络与仓间调拨链路缺失（R1/R2/R3/R7） | `CarpaiErpSeedData.xml:77-84`；`initial-data-seed.ts:126-142,830-838`；`services.xml:38-48`；`CarpaiBridgeServices.groovy:355-443` | 库存账实不符；销售后成品仓永不扣减；无法核算与追溯 |
| F2 | P1 | 退货回补链路断裂（R4） | `CarpaiAfterSaleServices.groovy:82-141`；Medusa subscribers/jobs 清单；`CarpaiAfterSaleServices.groovy:217-262` | 售后退货不入库、售后仓无数据；财务与库存对不上 |
| F3 | P1 | 进货价成本模型与低于进货价告警/人工确认缺失（R5/R6） | `CarpaiErpSeedData.xml:87,499`；`ofbiz-sync.ts:105-139`；`CarpaiLiveServices.groovy:831-839` | 亏损订单无预警、无审批留痕；毛利不可核算 |
| F4 | P2 | 库存快照与直播配额口径失真 | `ofbiz-sync.ts:66-70,83`；`CarpaiParkBridgeServices.groovy:254-262`；`CarpaiLiveServices.groovy:792-797` | 可售量虚高/丢失分仓语义；直播超卖风险 |
| F5 | P2 | 规格/任务状态与实现漂移 | `contracts/mappings/core-objects.md:12,48-54,105`；`.trae/specs/platform-m3-m7/tasks.md:80-108` | 评审误判已闭环；后续排期与验收失真 |
| F6 | P3 | 硬编码与模型语义局限 | `m3-multi-store.ts:39-66`；`ofbiz-sync.ts:73-75`；`CarpaiErpSeedData.xml:87` | 扩展新仓/多仓/多规格时漂移与误用 |

---

## 3. 工程审计清单判定（A1–A8 / C1–C6）

| 项 | 判定 | 证据 | 缺口 / 备注 |
|---|---|---|---|
| A1 契约与非目标可审计 | 🟡 | `contracts/openapi/sof-erp-commerce.yaml:58,83,112`；`contracts/mappings/core-objects.md:12,48-54,105` | 读接口有契约；**写侧（调拨/扣减/退货入库/低于成本告警/人工确认）无接口、无错误码、无规格**；本轮业务规则未写成验收标准 |
| A2 决策与上下文可追溯 | 🔴 | `.trae/specs/platform-m3-m7/tasks.md:80-108` Task 3 标 `completed`；`contracts/mappings/core-objects.md:48-54` 声明未实现；`collect_evidence.py` FLAG `A2 未发现 ADR` | TR-3.3「Medusa 原生 return/refund 状态变化可被订阅或查询补偿捕获」无任何实现/证据却标完成；映射契约与实现相悖 |
| A3 信任边界与依赖公理 | 🟡 | `docs/specs/ofbiz-medusa-contract/spec.md:53` 明确「不使用 storeOrder：避免其触发库存检查」；`CarpaiBridgeServices.groovy:355-443` | 契约要求「OFBiz 是唯一硬扣减方」（`core-objects.md:53`），但 OFBiz 订单链路不扣减、Medusa 不通知，导致硬扣减点实际不存在；跨系统库存归属无校验 |
| A4 验证强度分级且到最终产物 | 🔴 | 无仓库/价格联动测试；`plugins/carpai-erp/src/test/groovy/.../CarpaiM2FlowTests.groovy:222-240` 仅测试内 `receiveInventoryProduct`，非线上服务；`CarpaiErpSeedData.xml:489-492` 为静态库存 | R1–R6 均无机器证据到最终产物；现有通过项只证明「能读」，不证明「能管」 |
| A5 可重放与可复现 | 🟡 | `collect_evidence.py`：`dirty/untracked = 10/19`；`tests = 285` | 工作区存在并行任务未提交产物；本轮审计无库存/定价复现脚本与数据核对脚本 |
| A6 变更–证据联动 | 🟡 | `collect_evidence.py`：`CI workflows = 12`，FLAG `A6 CI 工作流未监听当前分支 main（分支过滤：[]）` | 仓库/价格链路无对应 CI 测试；任何改动不会触发针对库存/价格一致性的门禁 |
| A7 非正确性维度显式缺口 | 🔴 | 无库存对账/差异报表、无告警/人工确认留痕（全仓 grep `毛利|进货价|belowCost|margin|priceGuard` 无运行时实现） | 账实一致、审计留痕、异常升级与人审闭环均未定义 |
| A8 人的判断留痕与度量 | 🟡 | `collect_evidence.py`：近 20 提交仅 1 名作者 `deepseek-carp-dev`；M14 等已有批准记录（`docs/approvals/`） | 仓库/价格模块无验收签字、无成本价与售价例外的人工确认流程 |
| C1 函数/接口级契约与失败行为 | 🔴 | `CarpaiBridgeServices.groovy:262-400`（建单无库存检查）；`CarpaiAfterSaleServices.groovy:83-141` | 无调拨/退货入库函数契约；无「库存不足/负库存/低于成本价」失败语义与错误码 |
| C2 证据来自机器而非作者自述 | 🔴 | `.trae/specs/platform-m3-m7/tasks.md:94-108` 以自述 completion evidence 声称售后闭环完成；与实际代码（无 return 订阅、receivedQuantity=0）不符 | TR-3.3 以文档自述替代机器证据 |
| C3 对抗性证据 | 🟡 | 本轮审计已执行 Finder→独立 Refuter（4/4 CONFIRMED，见 §6） | 变更侧无并发/重复退货/负库存/超额划拨等对抗测试 |
| C4 小步与可回滚 | 🟡 | `collect_evidence.py` FLAG：近 20 提交 3 个跨度 >400 行；工作区脏 | 无跨系统库存迁移的回滚/补偿方案 |
| C5 缺陷 → 沉淀闭环 | 🟡 | 上一轮整仓审计产物在 `docs/audit/2026-12-25-sofbiz.md` | 本轮缺口尚未进入台账/排期；无稳定指纹跟踪 |
| C6 可读性与可维护性 | 🟡 | `CarpaiErpSeedData.xml:77-84` 仅靠 facilityId/名称后缀区分仓型；`m3-multi-store.ts:39-66` 硬编码 4 店→4 仓 | 无 `FacilityType`/元数据建模；同步仅覆盖 `variants[0]`（`ofbiz-sync.ts:73-75`）；`ProductPrice` 以 `PURCHASE` 用途承载销售价（`CarpaiErpSeedData.xml:87`）语义不清 |

---

## 4. 双轴审查结果（Standards / Spec）

| 轴 | 发现数 | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|
| Standards | 2 | 0 | 0 | 0 | 2 |
| Spec | 4 | 0 | 3 | 1 | 0 |

### Standards 轴

| ID | 位置 | 问题 | 严重度 |
|---|---|---|---|
| S1 | `plugins/carpai-erp/data/CarpaiErpSeedData.xml:77-84`；`medusa/apps/backend/src/lib/m3-multi-store.ts:39-66` | 仓型靠命名约定、店铺-仓映射靠代码硬编码，无 FacilityType/元数据建模，新增仓型/店铺需改代码 | P3 |
| S2 | `medusa/apps/backend/src/jobs/ofbiz-sync.ts:73-75,105-139` | 价格同步只覆盖 `variants[0]`，且用「删除旧价→重建」替代更新，未保留促销叠加语义与审计轨迹 | P3 |

### Spec 轴

| ID | 位置 | 规格依据 | 问题 | 严重度 |
|---|---|---|---|---|
| P-1 | `CarpaiErpSeedData.xml:77-84`；`initial-data-seed.ts:830-838`；`CarpaiBridgeServices.groovy:355-443` | 用户规则 R1/R2/R3 + `contracts/mappings/core-objects.md:12,48-54,105`（一仓对一 location、OFBiz 唯一硬扣减点） | 契约要求的仓库映射、调拨、硬扣减全部未实现 | P1 |
| P-2 | `CarpaiAfterSaleServices.groovy:82-141,217-262`；`medusa/apps/backend/src/subscribers/` | 用户规则 R4 + `.trae/specs/platform-m3-m7/tasks.md:103`（TR-3.3） | 售后退货不入库、无售后仓；任务却标完成 | P1 |
| P-3 | `CarpaiErpSeedData.xml:87,499`；`ofbiz-sync.ts:105-139`；`CarpaiLiveServices.groovy:831-839` | 用户规则 R5/R6 | 无进货价成本构成（物流/资金/人工）、无低于进货价报警与人工确认 | P1 |
| P-4 | `ofbiz-sync.ts:16-17,66-70,83`；`CarpaiParkBridgeServices.groovy:254-262`；`CarpaiLiveServices.groovy:792-797` | `contracts/mappings/core-objects.md:12,48-54`（按 `productId+facilityId` 取 ATP） | 全仓求和、无成品仓维度；直播配额与真实库存脱钩 | P2 |

---

## 5. 正式发现（经独立反驳复核，全部 CONFIRMED）

| ID | 严重度 | 维度/轴 | 位置 | 问题 | 证据（摘要） | 影响 | 建议修法 |
|---|---|---|---|---|---|---|---|
| F1 | P1 | Both / A1·A3·C1 | OFBiz 种子与服务；Medusa seed/subscribers | 无半成品/售后仓，无成品仓→商品仓划拨，销售不扣减 OFBiz 成品仓 | `CarpaiErpSeedData.xml:77-84`（仅 8 个 WAREHOUSE）；`services.xml:38-48`（唯一库存读服务）；`initial-data-seed.ts:126-142,830-838`（European Warehouse，stocked_quantity 1000000）；`CarpaiBridgeServices.groovy:355-443`（建单无库存）；`spec.md:53`（刻意绕过库存检查）；grep 无调拨/领料/预留实现 | 库存账实永久不一致，毛利与产销存无法核算 | 新增 FacilityType 与仓种子（原料/半成品/成品/售后）；实现 `carpaiTransferInventory`（源-1 目标+1、事务、幂等键、库存流水、并发/负库存校验）与 Medusa 商品仓映射；销售出库走 OFBiz 硬扣减或明确补偿对账 |
| F2 | P1 | Both / A2·C1·C2 | `CarpaiAfterSaleServices.groovy:83-141,217-262`；Medusa returns 链路 | 售后退货不改商品仓、不入售后仓；返回单仅占位 | `ReturnHeader needsInventoryReceive:'Y'`、`ReturnItem receivedQuantity:0`；无 `InventoryItem` 调整；Medusa 无 return 订阅器；`tasks.md:103` TR-3.3 标 completed 无证据 | 退货库存漂移、售后仓空账、任务状态失真 | 订阅/编排 Medusa 原生退货收货事件；OFBiz 实现收货服务（售后仓 +N、关联原单与质检结果）与商品仓回补；关闭任务前补机器证据 |
| F3 | P1 | Both / A4·A7·C1 | `CarpaiErpSeedData.xml:87-439,499`；`ofbiz-sync.ts:105-139`；`CarpaiLiveServices.groovy:831-839` | 无进货价成本模型，无出货价≤进货价异常报警/人工确认 | 仅单一 `ProductPrice(PURCHASE)`；Medusa 无成本字段；同步只覆盖售价；全仓无低于成本/底线/例外审批逻辑 | 亏损销售无告警与审批留痕，毛利不可核算，不满足内控要求 | 引入 `SupplierProduct`/成本组件（物流/资金/人工）与 Medusa 成本快照（purchase_cost/landed_cost）；成交价≤进货价时阻断并写异常事件，走人工确认/促销-清仓例外审批（含原因、审批人、有效期、审计日志） |
| F4 | P2 | Spec / A7 | `ofbiz-sync.ts:16-17,66-70,83`；`CarpaiParkBridgeServices.groovy:255-262`；`CarpaiLiveServices.groovy:792-797,1433-1448` | 库存快照全仓求和、无成品仓维度；直播配额独立计数 | `getInventory(ofbizId)` 不传 facilityId 并 reduce 求和；park 桥累计 `quantityOnHandTotal`；直播校验仅 `stockQuota-stockSold` | 可售量口径含原料仓，直播超卖风险 | 按 `metadata.ofbiz_facility_id`/店铺仓取成品仓 ATP；直播配额接入真实库存或登记豁免并加超卖拦截 |
| F5 | P2 | Spec / A2·C2 | `contracts/mappings/core-objects.md:12,48-54,105`；`.trae/specs/platform-m3-m7/tasks.md:80-108` | 契约与任务状态声称已实现的库存约束与实现矛盾 | 映射契约声明「一仓对一 location」「OFBiz 唯一硬扣减点」「Medusa 仅保存快照」；任务 Task 3 completed | 评审/发布依据失真 | 修正映射契约状态为未实现并拆出验收任务；回退/重标 TR-3.3 状态并补证据 |
| F6 | P3 | Standards / C6 | `m3-multi-store.ts:39-66`；`ofbiz-sync.ts:73-75`；`CarpaiErpSeedData.xml:87` | 店铺-仓硬编码；同步仅首变体；PURCHASE 用途承载售价 | 见上 | 扩展多仓/多变体时漂移 | 配置化映射、遍历全部变体、区分销售/采购价用途或新增成本字段 |

---

## 6. 对抗式复核记录

### 已确认（CONFIRMED）

| ID | 反驳要点（Refuter 尝试） | 反驳者证据 |
|---|---|---|
| F1 | 检查 OFBiz 内建库存流转是否已被调用、Medusa 是否自动同步 | grep `调拨|移库|TransferInventory|reserve` 无命中；`CarpaiErpSeedData.xml:77-84`；`initial-data-seed.ts:132,830-838`；`CarpaiBridgeServices.groovy:355-412`；`spec.md:53`；`contracts/mappings/core-objects.md:12,48-54,105` 反而声明已要求但未实现；种子库存行全在成品仓不构成实现的依据 |
| F2 | 检查 OFBiz ECA/收货服务、Medusa return 订阅与回调 | 仅 2 个订阅器（`order.placed`）；`after-sales/route.ts` 只写 `erp_after_sales_case`；`CarpaiAfterSaleServices.groovy:84-93,125-138,230-262` 无收货/无 InventoryItem；`hooks/ofbiz/after-sale-status/route.ts:80-95` 只更新状态；`tasks.md:103` 完成但无实现/证据 |
| F3 | 检查 Medusa 成本字段、同步口径、是否有促销例外审批 | Medusa src 无 cost/purchase/margin 命中；`ofbiz-sync.ts:48-57,71-76,105-139` 仅覆盖售价；`CarpaiLiveServices.groovy:831-839` 只比原价；spec D5 仅登记 partyId/阶梯价，不豁免成本模型 |
| F4 | 检查是否传了 facilityId、种子是否恰好只有成品仓 | `ofbiz-sync.ts:66-70,83` 不传 facilityId 并求和；`CarpaiBridgeServices.groovy:101-115` 返回全部仓；`CarpaiParkBridgeServices.groovy:255-262` 同样累计；`CarpaiLiveServices.groovy:792-797` 用独立配额。减轻项：注释已标 v1 快照、种子库存全在成品仓、直播配额有独立 spec（`live-commerce-channel/spec.md:59,66`），故降为 P2 |

### 已反驳（REFUTED）

无（4 条候选全部 CONFIRMED）。

### 待补证（NEEDS-EVIDENCE）

无。

---

## 7. 等保三级（MLPS Level 3）映射（仅代码可证部分）

| 控制域 | 结论 | 代码/配置证据 | 需运维/测评证据 | 缺口 |
|---|---|---|---|---|
| 身份鉴别 | 🟡 | REST 服务令牌/登录沿用既有桥接鉴权（前轮整仓审计已核） | 口令策略、双因素 | 仓库写接口尚未实施，无从验证 |
| 访问控制 | 🟡 | 库存读接口按服务凭证访问；前轮已修直播写入口店铺归属校验 | 网络分区、最小权限账号 | 调拨/退货入库/成本修改接口未建，权限模型未定义 |
| 安全审计 | 🔴 | 无库存移动审计日志、无价格异常/人工确认审计记录 | 日志集中留存与审计员审查 | 仓库/价格关键操作不可追溯 |
| 入侵防范 | 🟡 | 既有网关/限流（前轮） | 主机加固、堡垒机 | — |
| 数据完整性 | 🔴 | 无调拨流水、无库存对账、无售价底线校验与审批 | 备份一致性 | 账实一致无代码保障 |
| 数据保密性 | 🟡 | 成本/进货价字段未实现，无泄露面；TLS 由部署保证 | 传输加密与密钥管理 | 成本模型落地时需定密级与脱敏 |
| 数据备份恢复 | 🛠️ | 代码不可证 | 备份演练 | — |
| 剩余信息保护 | 🛠️ | 代码不可证 | 测评 | — |
| 个人信息保护 | 🟡 | 沿用前轮 S3 脱敏视图与授权（`carpai_ro`） | 生产部署证据 | — |
| 通信传输 / 边界 / 管理中心 | 🛠️ | 代码可证部分沿用前轮 | 测评/运维 | — |

---

## 8. 信任边界与依赖公理（TCB）

| 组件 / 依赖 | 角色 | 保证方式 | 版本与假设 | 失效影响 | 隔离/降级 | 责任人 |
|---|---|---|---|---|---|---|
| OFBiz `InventoryItem` / `carpaiGetInventory` | 库存权威 | assumed（契约声明为唯一硬扣减点，代码未执行） | `plugins/carpai-erp-bridge` | 销售/退货不扣减，账实不符 | 无自动对账 | 后端（待指定） |
| Medusa `stock_location` / `inventory_level` | 商品仓可售快照 | assumed（静态种子 1,000,000） | Medusa v2；`initial-data-seed.ts:830-838` | 可售虚高、超卖 | 仅内建 reservation | 后端 |
| `ofbiz-catalog-sync` job | 价格/ATP 单向同步 | tested 部分（同步逻辑有测试） | 每 30 分钟，`ofbiz-sync.ts` | 价格/ATP 陈旧 | 失败仅记日志 | 后端 |
| 直播配额 `stockQuota/stockSold` | 直播可售上限 | tested（冒烟覆盖） | `CarpaiLiveServices.groovy:792-797` | 与真实库存脱节 | 独立计数 | 后端 |
| 物流/资金/人工成本数据源 | 进货价构成 | **不存在** | — | 无法核算毛利、无低价告警 | — | 业务/后端 |

---

## 9. 证据包现状

| 证据 | 现状（位置） | 可重放？ | 备注 |
|---|---|---|---|
| 契约文件 | `contracts/openapi/sof-erp-commerce.yaml:58,83,112,734-802`；`contracts/mappings/core-objects.md:12,48-54,105` | 是 | 仅读接口；映射契约与实现相悖 |
| 机器门禁日志 | 12 个 CI workflow；`collect_evidence.py` 输出（本报告 §0） | 是 | 无仓库/价格联动检查 |
| 自动化测试 | `plugins/carpai-erp/src/test/.../CarpaiM2FlowTests.groovy:222-240` | 部分 | 仅测试内收货，非线上服务 |
| 真实环境实测 | 本轮未执行（只读审计，不跑部署/迁移/压测） | 否 | — |
| TCB 清单 | 本报告 §8 | 否（手工） | 责任人待指定 |
| 人审/批准签字 | `docs/approvals/`（M14 等）；本轮无签字 | 是 | 仓库/价格模块无验收签字 |

---

## 10. 抽检全链路（1–2 个核心模块）

| 环节 | 产物 | 结果 / 断点 |
|---|---|---|
| 仓库划拨链路：契约 | `contracts/mappings/core-objects.md:12,48-54,105` 声明「一仓对一 location / OFBiz 唯一硬扣减点」 | ✅ 契约存在 |
| 实现 | `CarpaiErpSeedData.xml:77-84`；`services.xml:38-48`；`medusa/apps/backend/src/subscribers/` | ❌ 断点：无半成品/售后仓、无调拨服务、无扣减调用 |
| 门禁 | `.github/workflows/*` | ❌ 断点：无对应测试/检查 |
| 最终产物验证 | `initial-data-seed.ts:830-838` 静态 1,000,000；`ofbiz-sync.ts:66-70` 只读快照 | ❌ 断点：库存不随业务流转 |
| 定价链路：契约 | `sof-erp-commerce.yaml:112-143,769-802` | ✅ 读报价契约 |
| 实现 | `CarpaiBridgeServices.groovy:147-207`；`ofbiz-sync.ts:105-139`；`CarpaiLiveServices.groovy:831-839` | ❌ 断点：无进货价成本构成、无低价检测/人工确认 |
| 门禁 | 同上 | ❌ 断点：无低价规则测试/错误码 |
| 最终产物验证 | 种子单一 `ProductPrice(PURCHASE)` | ❌ 断点：成本/进货价无数据 |

---

## 11. 优先修复清单

**P0（发布前必须）**
1. 无本轮 P0。

**P1**
1. F1：补齐仓储模型（`FacilityType`：原料/半成品/成品/售后；对应种子仓）与成品仓→商品仓调拨服务（事务、幂等键、库存流水、负库存/并发校验），打通 Medusa 销售扣减 OFBiz 成品仓或明确补偿对账机制。
2. F2：实现退货回补闭环：订阅/编排 Medusa 原生退货收货事件，OFBiz 收货入售后仓（+N）并使商品仓 -N，保留质检结果与单据关联。
3. F3：建立进货价成本模型（OFBiz 产品价 + 物流/资金/人工成本 → Medusa 进货价）与成交价≤进货价异常告警/人工确认（促销/清仓例外审批 + 审计留痕 + 字段级权限）。

**P2**
1. F4：ATP 快照/园区桥接/直播配额改为成品仓维度口径，或登记非目标并加超卖拦截。
2. F5：修正 `core-objects.md` 与 `platform-m3-m7/tasks.md` 的状态与 completion evidence，回退 TR-3.3 或补机器证据。

**P3**
1. F6：店铺-仓映射配置化、同步覆盖全部变体、区分销售/采购价用途。

---

## 12. 修复台账与跨轮次趋势

本轮未建立台账（用户未要求跟踪修复）。后续如需跟踪，按 `docs/audit/findings-ledger-<scope>.md` 与稳定指纹规则登记，关闭必须附复验命令与输出。

| 轮次 | 日期 | base/HEAD | 模式 | P0 | P1 | P2 | P3 | 已关闭 | 健康分(可选) | 报告/台账 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-26 | `3bb94c7` | full（warehouse+pricing） | 0 | 3 | 2 | 1 | 0 | 100-15-4-1=80（仅供参考，不覆盖 🔴） | 本报告 |

---

## 13. 机器可读输出（可选）

本轮未生成 `docs/audit/2026-12-26-warehouse-pricing.json`，未运行 `validate_audit_report.py`，不声明 schema 合规或可用于 CI 阻断。

---

## 14. 未检查项 / 无法运行项 / 审计局限

- 本轮为只读审计，未启动 OFBiz/Medusa、未执行可写冒烟、未修改任何代码/配置/种子数据。
- 未审计 Medusa 核心库（`node_modules/@medusajs/core-flows`）内部实现细节，仅依据订阅器/自定义模块与核心流程入口判断；原生 reservation 行为未做运行时验证。
- 工作区存在并行任务未提交改动（10 modified / 19 untracked），本轮未将其纳入判定，但 `collect_evidence.py` 已将其作为 A5/C4 线索记录。
- 组织/治理侧（TCB 责任人指定、业务方对成本构成与低价例外口径的确认）需人工补充；等保基础设施项需运维/测评证据。
- 现有 285 项测试未覆盖仓库/价格业务规则，测试通过不构成对本报告结论的反证。

---

## 15. 修复进展回填（2026-12-26 增量）

**复评结论（2026-12-26 第二轮）**：F1/F2/F3 三项 P1 均已实现并通过实机冒烟（见下表证据），F4/F5 已修，F6 部分。模块判定从 🔴 不通过上调为 🟡 有条件通过：剩余项为 P2/P3（演示箱包 SKU 的 Medusa inventory item 种子、直播配额接入真实库存、销售出库 OFBiz 硬扣减、成本自动回填与展示层同步），不阻塞演示与单实例使用，但**不得据此宣称生产就绪**。

| 发现 | 状态 | 本次变更 | 验证证据 | 剩余 |
|---|---|---|---|---|
| F1（P1 成品仓→商品仓调拨） | 🟢 已闭环（2026-12-26 补） | ① 仓库类型化 + 半成品/售后/商品仓镜像种子（`CarpaiErpSeedData.xml` 新增 `CARPAI_WH_RAW/WIP/FG/AS/GOODS` 与 `_WIP/_AS/_GW/CARPAI_FAC_GOODS`）；② 调拨流水实体 `CarpaiInventoryTransfer`（`entitymodel.xml`）；③ OFBiz 服务 `carpaiTransferInventory`（事务 + `requestId` 幂等 + 源仓 ATP 校验 + 分批 `createInventoryItemDetail` 扣减/入库 + 并发 advisory lock，错误码 40412/42231/42232/40901）与 `POST /rest/carpai/inventory/transfer`；④ 契约 `sof-erp-commerce.yaml` 新增 `InventoryTransferRequest/Result/Envelope`，错误码注册表登记；⑤ Medusa adapter `transferInventory`、纯函数 `lib/inventory-allocation.ts`（店铺→FG/GW 映射与校验）、Admin `POST /admin/erp/inventory/allocate`（先 OFBiz 划拨，再按商品仓镜像仓 onHand 绝对对齐 Medusa 库存水平 + 审计）；⑥ 单测 `inventory-allocation.unit.spec.ts` 5 项 | `gradlew compileGroovy` BUILD SUCCESSFUL；`check_consistency.py` CONSISTENCY OK；`node --test scripts/tests/*.test.mjs` 18/18 pass；jest `inventory-allocation.unit.spec.ts` 5/5 pass。**实机冒烟（ext 种子重载 + OFBiz 8089）**：CTN-001 FG=1200 → POST `/rest/carpai/inventory/transfer` {qty:50,requestId:smoke-trans-001} 返回 201 transferId=10000，FG=1150/GW=50；同 `requestId` 重放返回 200 `idempotentReplay=true`、余额不变；SEN-001（ATP=0）qty=10 返回 422 code=42231；2 并发相同请求（qty=100，同 requestId）一 201 replay=false、一 201 replay=true，GW 终值=150（非 250）证明 advisory lock 防重复扣减。**Medusa 侧关联实测**：`product_variant_inventory_item` 共 20 条，覆盖 8 个演示服饰 SKU（SHIRT/SHORTS）；CTN/CBL/SEN 演示箱包 SKU 未建 Medusa inventory item，调用 allocate 前需先建库存项（已列为演示数据前置，不影响 ERP 侧调拨闭环） | 演示箱包 SKU 的 Medusa 库存项待补种子；CTN-001 FG=1050/GW=150 为残留测试余额（演示数据可接受） |
| F2（P1 退货回补） | 🟢 已闭环（2026-12-26 补） | ① 实体 `CarpaiReturnReceipt` / `CarpaiReturnReceiptItem`（幂等锚点 + 逐行收货明细）；② OFBiz 服务 `carpaiReceiveReturn`（`POST /rest/carpai/after-sales/{channelAfterSaleId}/receive`）：按 `requestId` 幂等、校验累计实收不超过申请量、商品仓 ATP 不足拒收、商品仓 -N / 售后仓 +N（分批 `InventoryItemDetail`）、回写 `ReturnItem.receivedQuantity`，收齐后置 `needsInventoryReceive=N`、写 `ReturnStatus` 并推进 `CarpaiAfterSaleLink`；③ 默认渠道售后仓 `CARPAI_FAC_GOODS_AS` 种子；④ Medusa adapter `receiveReturn` + 纯函数 `lib/return-receipt.ts`（稳定幂等键推导、正整数/行键校验、仅 return/exchange 可收）+ Admin `POST /admin/erp/after-sales/{id}/receive`（编排收货并回写 `erp_after_sales_case.status=received`，全程审计）；⑤ 错误码 42233（超收/非正数）；⑥ 单测 `return-receipt.unit.spec.ts` 5 项 | `plugins/carpai-erp-bridge/smoke/warehouse-pricing-smoke.cjs` **22/22 PASS**（含：创建退货→收货 GW 150→149 / AS 0→1、`receivedQuantity=1`、同 `requestId` 重放 200 `idempotentReplay=true` 且余额不变、超收 999 返回 422 code=42233、清理调拨回补）；Medusa 编排实测 **8/8 PASS**（fixture case `mretS1`：Admin receive 200 → OFBiz receiptId=10020、case=received、GW 150→149、AS 0→1、重放 `idempotentReplay=true`、清理后余额复原）；jest 5/5 | 触发方式为 Admin 编排端点（Medusa 2.23 的原生 `receive-complete-return` 工作流不发文事件，无法用事件订阅；如需全自动，应在 Admin 退货收货页接入该端点） |
| F3（P1 进货价成本模型与低价告警/人工确认） | 🟢 已闭环（2026-12-26 补） | ① 实体 `CarpaiProductCost`（产品价 + 物流/资金/人工/其他 + 合计进货价）、`CarpaiPriceException`（促销/清仓例外审批）、`CarpaiPriceAudit`（守卫/审批审计）；② 服务 `CarpaiPricingServices.groovy`：`carpaiGetProductCost` / `carpaiUpdateProductCost`（成本非负、landedCost 服务端计算）/ `carpaiEvaluatePrice`（成交价 ≤ 进货价→42236，仅 APPROVED+有效期内+渠道匹配+不低于 floorPrice 的例外可放行）/ `carpaiRequestPriceException` / `carpaiApprovePriceException`（仅 `CARPAI_PRC_APPROVER`/`FULLADMIN`，REQUESTED→APPROVED/REJECTED 状态机）；③ REST `/rest/carpai/costs/{productId}`、`/prices/guard`、`/prices/exceptions`、`/prices/exceptions/{id}/approve`；④ 直播挂车价接入守卫（`checkLivePriceGuard` 保留原价上限并新增进货价下限，促销价需 `priceExceptionId`）；⑤ Medusa adapter + 纯函数 `lib/pricing-guard.ts` + Admin `POST /admin/erp/pricing/evaluate`、`/pricing/exceptions`、`/pricing/exceptions/{id}/approve`；⑥ 错误码 40304/40413/40414/40906/42235/42236/42237 | `warehouse-pricing-smoke.cjs`：成本基线可读、更新后 landed=3.85（3.5+0.2+0.05+0.1）、负数成本 42235、成交价=进货价 42236、高于进货价 PASS、未审批例外不放行、审批后 `ALLOWED_BY_EXCEPTION`、重复审批 40906、低于 floorPrice 42236；Medusa Admin 端点实测：evaluate PASS、低于成本 42236、例外申请 201→审批 200→携带 exceptionId 放行 200；jest `pricing-guard.unit.spec.ts` 6/6 | 成本组件目前手工维护（无采购单自动回填）；`ofbiz-sync` 尚未把进货价写入 Medusa 商品元数据（展示层可后续接入） |
| F4（P2 库存快照全仓求和） | 🟢 已修复（代码） | `medusa/apps/backend/src/jobs/ofbiz-sync.ts` 改为仅统计可售仓（成品仓 `_FG`/`_01` 与商品仓镜像仓 `_GW`/`CARPAI_FAC_GOODS`），排除原料/半成品/售后仓，并新增 `metadata.ofbiz_atp_by_facility` 分仓明细 | 单测 `isSellableFacility` 覆盖 5 项排除/允许用例；需实机 cron 验证元数据 | 直播配额 `stockQuota/stockSold` 仍为独立计数，未接入真实库存 |
| F5（P2 规格/任务状态漂移） | 🟢 已修正 | `contracts/mappings/core-objects.md` 更新库存/仓库现状与未完成项；`.trae/specs/platform-m3-m7/tasks.md` Task 3 回退为 `in_progress` 并记录 TR-3.3 未闭环 | 文档 diff | — |
| F6（P3 硬编码与语义局限） | 🟡 部分 | 店铺→仓映射集中到 `ALLOCATION_FACILITIES`；销售价复用 `PURCHASE` 用途、同步仅 `variants[0]` 未变 | 代码审查 | 价格用途拆分、全变体同步、映射配置化 |
| 附：统一登录三类角色（Phase 1） | 🟢 实机冒烟通过（2026-12-26 补） | 临时用户 `smoke_merchant`（CARPAI_MERCHANT）/`smoke_buyer`（CARPAI_BUYER）以 SHA-1 `{SHA}` 哈希口令 ofbiz 直接落库，覆盖 FACTORY/MERCHANT/BUYER 三分支 | `POST /rest/carpai/auth/unified-login`：admin/ofbiz→200 role=FACTORY；smoke_merchant/ofbiz→200 role=MERCHANT；smoke_buyer/ofbiz→200 role=BUYER；错误密码与未知用户均 401 code=40105；`POST /auth/sso-exchange` 三角色均 200 且返回 JWT；同 ticket replay 401 code=40102。途中修复 2 项 P1：① `EmailAddress` 实体不存在（500）→ 改用 `ContactMech.infoString`；② `CarpaiSsoTicket.ticketHash` 列宽 varchar(60) 不足装 SHA-256（64 hex）→ 改 `id-vlong` 并对存量表 ALTER 为 varchar(255) | 临时用户仅用于演示，未进 ext 种子；等保要求真实用户走统一注册流程后再补 |

---

## 16. 修复进展回填（2026-12-27 增量）

**复评结论（2026-12-27 第三轮）**：上一轮遗留的两个“演示/闭环阻塞”项已在代码与实机冒烟层面闭环：① 演示箱包 SKU（CTN-001/CBL-001/SEN-001）的 Medusa 商品/变体/inventory item/库存水平种子已补齐并落库；② 销售出库在 OFBiz 订单建单同事务内执行唯一硬扣减（商品仓镜像仓优先、不足由对应成品仓补扣、短缺登记不产生负库存、按 orderId 幂等）。模块判定维持 🟡 有条件通过：F1/F2/F3 三项 P1 仍为闭环，但仍有非阻塞 P2/P3 残余（直播配额接入真实库存、进货价成本自动回填与 Medusa 展示层元数据同步、价格用途拆分/全变体同步），**仍未达生产级要求，不得据此宣称生产就绪**。

| 发现 | 状态 | 本次变更（2026-12-27） | 验证证据 | 剩余 |
|---|---|---|---|---|
| F1 残余：演示箱包 SKU 的 Medusa 库存项 | 🟢 已闭环 | 新增 `medusa/apps/backend/src/scripts/seed-package-skus.ts`：幂等创建 `CTN-001`（12.8/150，`CARPAI_FAC_CTN_GW`）、`CBL-001`（28/120，`CARPAI_FAC_CBL_GW`）、`SEN-001`（96/80，`CARPAI_FAC_SEN_GW`）商品、变体、inventory item、库存水平（`European Warehouse`），product/variant metadata 写入 `ofbiz_product_id`、`ofbiz_goods_facility_id`、`package_sku_seed:true`，并用 `product_variant_inventory_item` 关联 | `medusa exec src/scripts/seed-package-skus.ts` 执行成功；DB 复查确认三 SKU 的 `product`/`product_variant`/`inventory_item`/`inventory_level` 与 variant↔inventory_item 关联存在，metadata 含 `ofbiz_product_id`；重复执行按 handle/sku 幂等跳过 | ext 种子中 CTN/CBL/SEN 的成品仓（`_FG`）初始有余额（1200/5000/0）、商品仓镜像仓（`_GW`）初始为 0，销售硬扣减会自动从 FG 补扣（见下行）；本轮冒烟真实消耗 CTN-001 2 件，演示环境重放基线需 `--load-data readers=seed,seed-initial,ext` |
| 销售出库 OFBiz 硬扣减（上一轮 P2 残余，属库存扣减链路核心缺口） | 🟢 已闭环（单机/单事务实机验证） | ① 实体 `CarpaiSalesDeduction`（`orderId` 唯一索引 `CARPAI_SD_ORDER_UQ`、`channelOrderId`、`statusId` 取 `DEDUCTION_PENDING/COMPLETED/SHORTAGE`（≤20 字符）、汇总字段）与 `CarpaiSalesDeductionItem`（逐行请求/扣减/短缺、`fallbackFacilityId/fallbackDeductedQuantity`、`inventoryItemId`）；② `CarpaiBridgeServices.carpaiCreateOrder` 同事务在订单持久化后调用 `deductSalesInventoryForOrder`：advisory lock（`carpai-deduct-order:<orderId>` + 按 `(product, facility)` 排序加锁防重复/防交叉死锁）、FEFO（按 `datetimeReceived` 升序）分批 `createInventoryItemDetail` 扣减、优先扣商品仓镜像仓（`CARPAI_FAC_<P>_GW`/`CARPAI_FAC_GOODS`），不足时从对应成品仓 `CARPAI_FAC_<P>_FG` 补扣并记录 fallback 字段；库存不足不产生负库存，登记 `OrderAttribute(attrName='CARPAI_INVENTORY_SHORTAGE', attrValue='Y')` 并在响应 `warnings` 返回提示；响应新增 `inventoryDeduction`；③ 新增 REST `POST /rest/carpai/orders/{orderId}/inventory-deduct`（幂等补扣/重放）与 `GET /rest/carpai/orders/{orderId}/inventory-deduction`（无扣减单返回 `DEDUCTION_PENDING` 空明细，不存在订单 404/40401）；④ OpenAPI `sof-erp-commerce.yaml`、错误码注册表与 `contracts/mappings/core-objects.md` 同步（硬扣减唯一方、幂等与 allocate 对账口径）；⑤ Medusa adapter 新增 `getOrderInventoryDeduction`/`deductOrderInventory` 与 `ErpSalesDeductionDocument` 类型 | **实机冒烟 `plugins/carpai-erp-bridge/smoke/sales-deduction-smoke.cjs` 12/12 PASS**（真实 OFBiz 8089 + PG17）：建单自动扣减优先商品仓镜像仓、不足自动由成品仓补扣（断言 `fallbackDeductedQuantity` 与 GW/FG 余额按预期变化；本次演示种子 GW=0，实际全部由 FG 补扣）、相同 `channelOrderId` 重放 200 且 `idempotentReplay:true` 不重复扣减、`POST /orders/{id}/inventory-deduct` 重放 200、`GET` 扣减单与建单响应一致、不存在订单 404/40401、SEN-001 库存不足返回 `DEDUCTION_SHORTAGE` + warning 且不产生负库存（余额不变）。`gradlew compileGroovy` 通过；Medusa `tsc --noEmit` 通过 | ① 本扣减为“出库消耗”，不做自动库存回补，退货回补统一走 F2 `carpaiReceiveReturn`；② 高并发多实例/大批量 SKU 压测未单独开展（已做顺序与幂等冒烟）；③ 补扣/修正依赖幂等端点与对账，未提供“人工冲销”管理端页面；④ `fallback` 补扣逻辑意味着演示环境下商品仓镜像仓会先扣 GW、余额不足自动从 FG 补扣，若需严格“仅扣商品仓”需先通过调拨把库存划到镜像仓 |

---

## 17. 共同底座残余闭环（2026-12-28 增量，工厂版/经销商版共用）

**复评结论（2026-12-28 第四轮）**：在不裁剪工厂版/经销商版共同底座的前提下，继续补齐 D2 主体-店铺-仓库映射、D3 采购收货成本自动回填与 Medusa admin-only 成本快照、价格用途拆分/全变体同步、D4 直播 ATP 软配额、D5 销售扣减人工冲销。模块判定维持 🟡 有条件通过：本地 PG17 + OFBiz 8089 已完成种子重载、Medusa 迁移、契约/类型/单测与 D5 真实写入冒烟；仍未完成 Jupiter 套件、D3 真实采购收货 ECA、D4 直播策略 HTTP/UI 与生产级多实例/权限账号矩阵验证，**不得据此宣称生产就绪**。

| 切片 | 状态 | 本次变更 | 验证证据 | 剩余/限制 |
|---|---|---|---|---|
| D2 主体-店铺-仓库映射配置化 | 🟢 代码+实机只读验证 | 新增 `CarpaiFacilityMapping` 实体/种子/经销商演示仓；`carpaiListFacilityMappings`、`carpaiUpsertFacilityMapping`、`carpaiResolveFacilityMapping`、`carpaiSetFacilityMappingStatus`；评分=精确商品 1000/前缀 500/品类 100/店铺(`storeId` 或 `storeCode` 任一)50/Party 20+priority；Medusa `store_profile.facility_mappings` JSON 投影、admin `/admin/erp/facility-mappings*` 代理与 `facility-mapping.ts` 纯函数 | OFBiz ext 种子重载 BUILD SUCCESSFUL；`GET /rest/carpai/facility-mappings?limit=10` 200 且有种子；`POST /facility-mappings/resolve` 对 `FM_CBL_AS`（storeId=M3_CBL/storeCode=cable/productPrefix=CBL）解析 200；Medusa `facility-mapping.unit.spec.ts` 16/16、相关回归合计 29/29；`tsc --noEmit` 0；ESLint 0 error | Jupiter `CarpaiFacilityMappingServicesTests` 已补 storeId 用例但未在本轮执行；映射 Admin UI 未做；直播场次 `storeId=9000` 与品类/商品前缀的实际数据组合仍需业务种子核对 |
| D3 采购成本回填+admin-only 快照 | 🟡 代码+迁移+只读接口验证；真实收货 ECA 未跑 | 新增 `CarpaiPurchaseCostBackfill`、`CarpaiCostSnapshot`；`receiveInventoryProduct` commit ECA（仅 PURCHASE_ORDER，失败不回滚物理收货）；可售仓移动加权平均更新 `CarpaiProductCost.basePrice`，RAW/WIP 仅写快照；重试/手工补偿 REST；Medusa 新增 `erp_cost` 模块与 `erp_cost_snapshot` 表、`/admin/erp/cost-snapshots` 只读路由、`/admin/erp/purchase-cost-backfills/{id}/retry` 代理、adapter `listCostSnapshots/retry*`；成本不写入公开商品 metadata | Medusa `Migration20261228144500` 已对 `medusa_cn` 执行成功；`GET /rest/carpai/cost-snapshots?limit=5` 200/code=0/items 数组；`erp-cost-sync.unit.spec.ts` 3/3、`erp-catalog-variants.unit.spec.ts` 5/5；`tsc --noEmit` 0；ESLint 0 error；OpenAPI/契约检查通过 | 未构造 PURCHASE_ORDER + ShipmentReceipt 实跑 ECA 与重试台账；当前成本快照表可能为空，只读验证只证明接口/鉴权/查询可用；Medusa 成本 Admin 页面未做 |
| 价格用途拆分+全变体同步 | 🟢 代码+静态验证 | `carpaiGetPrice` 优先 `ProductPricePurposeId=CARPAI_SALES`，缺失且显式允许时回退 PURCHASE，响应增加 `pricePurpose/priceFallback`；种子补 `CARPAI_SALES` 与 CTN/CBL/SEN/STL 销售价；Medusa `ofbiz-sync.ts` 遍历 `listErpVariantTargets`，按变体 SKU/metadata 映射 OFBiz productId，分别同步价格/ATP/成本投影 | `check_consistency.py` CONSISTENCY OK；`erp-catalog-variants` 5/5；`erp-cost-sync` 3/3；后端 `tsc --noEmit` 0；OpenAPI 生成类型成功 | 未实跑 Medusa `ofbiz-sync` job 对多变体商品的端到端同步；历史商品仍依赖 metadata 映射，缺映射时只做兼容跳过 |
| D4 直播 ATP 软配额 | 🟡 代码+单测；HTTP/UI 未冒烟 | 新增 `CarpaiLiveStockPolicy` 与 `carpaiLiveGet/UpsertStockPolicy`；`INDEPENDENT` 维持手工配额，`FACILITY_ATP` 汇总 ATP 减安全库存并与手工剩余配额取 min；响应标注来源/降级/`hardDeductionAuthority=OFBIZ_ORDER_TRANSACTION`；Medusa 新增 `live-atp-quota.ts` 5/5 与 admin `/admin/live/products/{id}/stock-policy` GET/POST 代理（接入资源级店铺守卫） | `live-atp-quota.unit.spec.ts` 5/5；后端 `tsc --noEmit` 0；ESLint 0 error；直播 OpenAPI 36 ops/26 paths 契约一致 | 未启动 Medusa Admin 做 HTTP/UI 验证；未跑 `live-quota-race-smoke.cjs`；ATP 是预校验软上限，不替代订单事务硬扣减 |
| D5 销售扣减人工冲销 | 🟢 实机冒烟通过（单机/本地 PG） | 新增 `CarpaiSalesDeductionReversal/Item`、`carpaiCreate/Get/ListSalesDeductionReversals`、REST `/sales-deduction-reversals` 与 `/{reversalId}`、Medusa admin 代理；requestId+SHA-256 指纹幂等，同键异体 40915，累计冲销不得超过原明细，超额 42257，`CUSTOMER_RETURN` 引导走 `carpaiReceiveReturn`；append-only + 正向 `InventoryItemDetail` 回补目标仓，不改/删原扣减单；错误码 40309/40432/40915/42257 | **`sales-deduction-reversal-smoke.cjs` 11/11 PASS**（OFBiz 8089 + PG17，SMOKE_ALLOW_WRITES=1）：建单扣减→冲销 201→库存正向回补→同 requestId 重放 200 且不重复移动→同键异体 40915→超额 42257→CUSTOMER_RETURN 被引导售后→原扣减单不变→GET/List 过滤通过；`sales-deduction-smoke.cjs` 回归 12/12 PASS；`gradlew compileGroovy compileTestGroovy` BUILD SUCCESSFUL；OpenAPI 补路径/schema 后 `redocly lint` 退出码 0（仅既有 localhost warning）、`gen:ts` 成功、`check_consistency.py` CONSISTENCY OK | 未做低权账号 403 矩阵（当前 admin 属 SUPER，代码兼容 FULLADMIN/SUPER/`CARPAI_INV_ADJUSTER`）；未做按原 GW/FG 出账仓精确拆分回补，当前按请求 `targetFacilityId` 落账；无 Admin UI；本地 PG 首次建表因长表名/索引名冲突遗留过空的长名表与索引，已通过 `table-name=CARPAI_SDR_HDR/CARPAI_SDR_ITM` 修复，全新库无此历史包袱 |

**本轮实机修复记录**：① `ofbiz-component.xml` 的 `entity-resource type="model"` 必须显式带 `reader-name="main"`，否则 XML 不装载；② OFBiz `Facility.facilityId` 物理列宽 varchar(20)，经销商演示仓改用 `CDLR_*` 短键；③ 长实体默认表名/主键与索引名触发 PG 30 字符截断冲突，D5 显式指定短表名 `CARPAI_SDR_HDR/ITM`；④ 本地 admin 实际安全组为 `SUPER`（非 `FULLADMIN`），新增管理服务兼容 `SUPER`；⑤ `numeric` 字段经 GenericValue 返回 Long，优先级读取改为 `(row.get('priority') as Number)?.intValue()`；⑥ `EntityQuery.where(null)` 在 Groovy 下有重载歧义，改为条件非空才调用；⑦ 销售扣减 GET 响应补回 `deductionItemId/deductionId`，否则冒烟与 D5 客户端无法定位明细。

**最终静态/迁移状态**：Medusa 四个新增/相关 Jest 套件合计 29/29 通过；后端 `tsc --noEmit` 通过；改动文件 ESLint 0 error；OFBiz `compileGroovy compileTestGroovy` 通过；契约检查 121 servicedef / 117 REST refs / 248 Groovy methods / 69 sof-erp OpenAPI ops 一致；Medusa 两个新迁移已应用到本地 `medusa_cn`；OFBiz `seed,seed-initial,ext` 重载成功。**未运行项**：OFBiz Jupiter 测试、CodeNarc 全量、Medusa 全量测试、D3 采购收货真实 ECA、D4 直播配额并发冒烟、Admin UI/浏览器验收、生产多实例与权限账号矩阵。
