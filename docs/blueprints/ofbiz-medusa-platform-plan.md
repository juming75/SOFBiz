# OFBiz + Medusa 平台开发计划

> 范围：纸箱厂 / 线缆厂 / 车载称重传感器厂（三类制造）+ 钢材批发与零售 + 京东式独立站 + carpai-desk 分析接入。
> 状态：M0 基线已完成（JDK 25、Redis 兼容层、Medusa 脚手架），待进入 M1。
> 最后更新：2026-11-27

## 1. 目标与边界

**一个平台、四个业态、一套底座。**

- 平台统一收款、内部结算（A 模式：平台是销售者，工厂通过内部结算获得货款）。
- **OFBiz 是主数据、库存、生产、采购、成本、财务的唯一权威。**
- **Medusa 只负责交易与客户自助**：目录、价格展示、购物车、报价、订单、售后登记。
- **carpai-desk 只读接入**，做生产/仓库/采购/成本/销售分析与健康度诊断，不回写业务数据。

## 2. 技术栈与语言边界

| 系统 | 语言 / 运行时 | 框架 | 数据库 | 职责 |
|---|---|---|---|---|
| OFBiz | **Java 25**（辅以 Groovy、minilang、XML、FTL） | Apache OFBiz trunk | PostgreSQL | ERP：主数据/库存/生产/采购/成本/财务 |
| Medusa | **TypeScript / Node.js 22** | Medusa 2.23 | PostgreSQL | 交易：目录/报价/订单/支付/售后登记 |
| 独立站 | **TypeScript** | Next.js（SSR） | — | 前台：首页/类目/店铺/详情/购物车/结算 |
| carpai-desk | **Rust**（核心）+ Python MCP 适配器 | carpai-core / MCP | 只读 | 分析：指标、诊断、报告 |

原则：**语言可以多，边界必须少而清晰**；不跨语言共享数据库写入，集成只走 API/事件。

## 3. 总体架构

```mermaid
flowchart TB
  U[客户 / 企业采购] --> SF[Next.js 京东式独立站]
  SF -->|Store API + BFF| M[Medusa 交易层]
  M -->|商品/库存/价格同步<br/>订单/售后回写| A[集成适配层]
  A -->|REST / 服务调用| O[OFBiz ERP]
  C[carpai-desk] -->|MCP 只读| O
  C -->|MCP 只读| M
  O --> PG[(PostgreSQL 集群)]
  M --> PG
```

```
客户
 │
 ▼
Next.js 独立站（4 个店铺，少量类目）
 ├─ 首页 / 类目 / 搜索 / 店铺页 / 详情 / 购物车 / 结算 / 订单中心
 ├─ B2B：公司账户、报价(RFQ)、审批、账期、批量加购
 └─ 行业工具：纸箱报价器 / 线缆选型 / 传感器选型 / 钢材规格矩阵
        │
        ▼
Medusa（交易权威）
 ├─ 目录 / 价目表 / 阶梯价 / 促销 / 购物车 / 订单
 ├─ 店铺归属（Sales Channel + store_profile）
 └─ 报价 → 合同 → 定金 → 订单
        │
        ▼
集成适配层（同步 / 事件 / 对账）
        │
        ▼
OFBiz（ERP 权威）
 ├─ 商品主数据 / BOM / 工艺路线 / MRP
 ├─ 库存（仓库/垛位/批次/序列号/双计量）
 ├─ 采购 / 生产工单 / 质检 / 成本 / 财务
        │
        ▼
carpai-desk（只读分析）
 └─ 指标查询 + 结构索引 + 健康度诊断 + 报告
```

## 4. 模块结构图

### 4.1 物理目录

```
D:\studying\Carpfamily\
├─ SOFBiz\                              # 统一仓库（fork 自 apache/ofbiz-framework）
│  ├─ applications\                     # Java 25 / Gradle 9.9.1
│  │  ├─ datamodel\                     # 实体主模型
│  │  ├─ product\                       # 商品 / 价格 / 供应商
│  │  ├─ order\                         # 销售订单 / 退货
│  │  ├─ facility\                      # 仓库 / 库存 / 发运
│  │  ├─ manufacturing\                 # BOM / 工单 / MRP
│  │  ├─ accounting\                    # 发票 / 应收应付 / 总账
│  │  └─ humanres\                      # 人力（可选）
│  ├─ framework\                        # entity / service / web 引擎
│  ├─ plugins\
│  │  ├─ ecommerce\                     # 官方商城插件（参考）
│  │  └─ carpai-erp-bridge\             # 只读 REST 桥接
│  ├─ medusa\                           # 商城子系统（TypeScript / Node 22 / Medusa 2.23）
│  │  └─ apps\backend\src\modules\
│  │     ├─ store-profile\              # 已建：店铺 ↔ OFBiz Party/Facility
│  │     ├─ settlement\                 # 已建：订单拆分行 / 结算单
│  │     ├─ order-attribution\          # 计划：下单归属与拆单
│  │     ├─ pricing-sync\               # 计划：价格/阶梯价同步
│  │     └─ ofbiz-adapter\              # 计划：商品/库存/订单/售后适配
│  ├─ contracts\                        # 跨语言契约（OpenAPI + 字段映射，唯一事实源）
│  │  ├─ openapi\sof-erp-commerce.yaml  # 5 个核心端点
│  │  └─ mappings\core-objects.md       # 6 个对象写路径与字段映射
│  └─ docs\blueprints\                  # 本计划
│
└─ tools\
   ├─ node-v22.23.5-win-x64\            # Medusa 运行时
   ├─ jdk-25.0.5.1+2\                   # OFBiz 运行时
   └─ gradle-9.9.1\                     # OFBiz 构建
```

分支约定：`trunk` 与上游 `apache/ofbiz-framework` 保持一致（只读同步），`main` 为 SOFBiz 产品主线（框架修复 + `plugins/` 定制 + `medusa/` 子系统）；向上游回馈的补丁单独走分支与 PR，不混入 `main` 历史。

### 4.2 系统模块

```
┌──────────────────────────────────────────────────────────────┐
│                        独立站（Next.js）                      │
│  首页 │ 类目 │ 店铺 │ 详情 │ 报价 │ 购物车 │ 结算 │ 订单中心  │
└───────────────────────────┬──────────────────────────────────┘
                            │ Store API / BFF
┌───────────────────────────▼──────────────────────────────────┐
│                       Medusa 交易层                          │
│  目录 │ 价目表 │ 阶梯价 │ 促销 │ 购物车 │ 报价 │ 订单 │ 售后  │
│  store-profile │ settlement │ order-attribution（计划）      │
└───────────────────────────┬──────────────────────────────────┘
                            │ 同步 / 事件 / 对账
┌───────────────────────────▼──────────────────────────────────┐
│                         OFBiz ERP                            │
│  商品 │ BOM │ 工艺 │ MRP │ 库存 │ 采购 │ 生产 │ 质检 │ 成本  │
│  销售订单 │ 发运 │ 发票 │ 应收应付 │ 总账                     │
└───────────────────────────┬──────────────────────────────────┘
                            │ MCP 只读
┌───────────────────────────▼──────────────────────────────────┐
│                       carpai-desk                            │
│  ofbiz_query / ofbiz_rest / ofbiz_index / medusa_query       │
│  指标字典 │ 健康度评分 │ 异常归因 │ 诊断报告                 │
└──────────────────────────────────────────────────────────────┘
```

## 5. 四业态建模要点

| 业态 | 核心模型 | 特殊规则 | 商城侧特色 |
|---|---|---|---|
| 纸箱厂 | 产品族=箱型；选项=尺寸/楞型/材质/印刷 | 面积计价、印刷版费、原纸损耗率、刀模管理 | 输入尺寸即时报价、上传印刷文件 |
| 线缆厂 | 产品族=型号；选项=芯数/截面/长度/电压 | 铜价联动（铜重×铜价+加工费）、盘号/批次、定尺切割 | 选型器、铜价提示、定尺下单 |
| 传感器厂 | 产品族=量程/精度/输出；多层 BOM | 序列号追溯、标定记录、保修、质检报告 | 参数选型、样品/批量询价 |
| 钢材批发/零售 | 材质+规格+产地+标准 | 理计/实重、磅差、炉号、加工成材率、锁价 | 规格矩阵、多仓库存、锁价时效 |

共同底座：单位换算（kg/m/㎡/个）、批次/序列号、多仓、客户等级价、报价审批。

### 5.1 经销商模式（DEALER）统一口径与裁剪矩阵（2026-12-28 发布）

历史语境的"批发商/批发零售/商户销售/卖家"在产品形态与配置口径上统一命名为**经销商模式（`DEALER`）**：经销商不使用含制造域的全量 ERP，OFBiz 切换为「进销存 + 成本 + 结算」裁剪版（关闭生产制造、人力等域，服务端权限与模式守卫强制，而非仅隐藏菜单）。交付分三种形态：无系统商户走 **A 平台多租户**或 **B 裁剪发行独立部署**；已有进销存/ERP 的大商户走 **C 外部进销存适配**（外部为库存/成本/采购权威，OFBiz 保留渠道分配桶、平台订单与结算对账）。

权威矩阵（业态差异、模块裁剪、资产索引、准入缺口与批准栏）：[dealer-edition-trim-matrix.md](./dealer-edition-trim-matrix.md)。

## 6. 里程碑与交付物

| 里程碑 | 内容 | 交付物 | 验收标准 |
|---|---|---|---|
| **M0 基线** ✅ | 版本/环境/口径决策 | 技术决策、环境清单 | OFBiz 可启动；PG/Redis 满足要求 |
| **M1 主数据与库存底座** | 商品、单位、BOM、仓库、批次 | 实体/字段清单、种子数据 | 4 类产品各 10 个 SKU 建档；单位换算正确；库存事务可追溯 |
| **M2 行业模型** ✅ | 四业态 BOM/工艺/价格规则 | 行业模型说明、OFBiz 配置 | 纸箱/线缆/传感器/钢材 4 个端到端样例全部跑通 |
| **M3 商城 MVP** | Medusa B2B Starter + 4 店铺 + 行业工具 | 可下单前台 | 4 店混购、一次支付、按店拆单 |
| **M4 集成与结算** | 商品/库存/价格/订单/售后同步 + 对账 | 接口契约、同步任务、对账报表 | 订单回写成功率 100%；日对账差异 0 |
| **M5 生产与成本** | 工单、MRP、报工、成本核算 | 生产/成本流程 | 3 个 MTO 场景跑通；成本差异可解释 |
| **M6 分析接入** | carpai-desk MCP + 指标 + 健康度 | 指标字典、诊断报告 | 6 维指标可查；诊断可下钻到单据 |
| **M7 上线运营** | 合规、监控、备份、压测 | 上线清单 | 关键链路压测通过；备份可恢复 |

## 7. 工作流

| 工作流 | 主要任务 | 负责系统 |
|---|---|---|
| W1 平台底座 | PG 分库、Redis、部署、监控 | 基础设施 |
| W2 主数据 | 商品/BOM/工艺/单位/客户/供应商 | OFBiz |
| W3 交易商城 | B2B Starter、店铺、报价、价格表 | Medusa + Next.js |
| W4 集成 | 接口契约、幂等、事件、对账 | 适配层 |
| W5 生产 | MRP、工单、报工、质检 | OFBiz |
| W6 成本 | 标准成本、实际成本、差异分析 | OFBiz |
| W7 分析 | MCP、指标、健康度、报告 | carpai-desk |
| W8 合规 | ICP、发票、隐私、等保 | 平台 |

## 8. 数据归属与集成契约

| 数据 | 权威方 | 同步方向 | 幂等键 |
|---|---|---|---|
| 商品/SKU/规格 | OFBiz | → Medusa | `productId` + `skuCode` |
| 价格/阶梯价 | OFBiz 价目表 | → Medusa price list | `priceListId + sku` |
| 库存 ATP | **OFBiz** | → Medusa 库存缓存 | `sku + facility` |
| 报价/合同 | Medusa（报价）→ OFBiz（合同） | 双向 | `quoteId` |
| 订单 | Medusa 创建 → OFBiz 销售订单 | 双向状态 | `externalId = medusaOrderId + storeCode` |
| 售后/质量异议 | Medusa 登记 → OFBiz Return/Claim | 双向 | `afterSaleId` |
| 发票/应收/成本 | **OFBiz** | 不回写商城 | `invoiceId` |

硬规则：
1. Medusa 不写库存、不记总账；
2. 跨系统只走 API/事件，不共享表；
3. 所有写接口必须幂等，且有对账任务兜底。

契约落点见 `contracts/`：
- `contracts/openapi/sof-erp-commerce.yaml`：商品/库存/价格查询、订单受理、状态回传 5 个端点；
- `contracts/mappings/core-objects.md`：6 个核心对象的权威写入方、同步方向、幂等键与字段映射。

## 9. carpai-desk 分析接入

### 9.1 MCP 工具

| 工具 | 作用 | 状态 |
|---|---|---|
| `ofbiz_query` | 声明式安全网关查询（仅 analytics 视图/宽表，域+设施+门店作用域与财务列隔离，不接受原始 SQL） | 已实现 |
| `ofbiz_rest` | 调用 `api/*.rest.xml` 端点 | 已实现 |
| `ofbiz_index` | 组件/实体/服务/界面结构索引 | 已实现 |
| `medusa_query` | Medusa 只读订单/报价/客户数据 | 计划 |
| `platform_metrics` | 语义层：按指标名取数 | 计划 |

### 9.2 指标域

| 域 | 指标 |
|---|---|
| 生产 | 工单达成率、在制、MRP 缺料、良率/报废、BOM 准确率 |
| 仓库 | 库存周转、库龄/呆滞、盘点差异、ATP 准确率 |
| 采购 | 供应商准时率、到货合格率、采购价指数（纸/铜/钢） |
| 成本 | 标准 vs 实际、材料价差、工时/制造费用、成材率 |
| 销售 | 履约率、毛利、客户贡献、退货/质量异议、报价转化率 |

输出：六维健康度评分 + 异常清单 + 归因下钻 + 自然语言诊断报告。先做订单/库存/采购，再做生产/成本。

## 10. 风险与门禁

| 风险 | 影响 | 应对 |
|---|---|---|
| OFBiz trunk 仅支持 JDK 25 | 构建失败 | 已装 Temurin 25.0.5.1；Gradle 9.9.1 已切到该 JDK |
| Redis 版本过旧 | Medusa 无法用 Redis | 已用 Memurai 4.1.2（Redis 7.2 协议）；旧 Redis 3.0 已停用 |
| 单位/小数精度 | 结算错误 | 基本单位用 kg/m/㎡ 整数，展示层换算 |
| 价格波动/锁价 | 亏损 | 报价带有效期，下单校验，过期转人工 |
| 库存同步延迟 | 超卖 | OFBiz 预占 + 商城缓存 + 安全库存 |
| 行业适配深度 | 返工 | M2 先做每业态端到端样例再放量 |
| 团队双栈 | 交付慢 | Java 负责 OFBiz，TypeScript 负责 Medusa/前台，边界固定 |

## 11. 当前基线（已核实）

| 项 | 状态 |
|---|---|
| OFBiz | trunk，源码位于 `ofbiz\`；JDK 25 可运行，Gradle 9.9.1 已就绪；HTTP `8089`（AJP 8009、HTTPS 8443） |
| PostgreSQL | `ofbiz`（849 表；含 4 张 Carpai 自定义实体表）、`ofbizolap`、`ofbiztenant`（6 表）；`loadAll` 成功；数据源 `localpostgres / localpostgresolap / localpostgrestenant`，连接池上限 `30 / 10 / 5`（PG `max_connections=100`） |
| JDK 25 | Temurin `25.0.5.1+2`，免安装于 `tools\jdk-25.0.5.1+2` |
| Gradle | `9.9.1`，位于 `tools\gradle-9.9.1` |
| Node | `22.23.5`，免安装于 `tools\node-v22.23.5-win-x64` |
| Medusa | `2.23.1`，`medusa\apps\backend`，PG 库 `medusa_cn`，`/health` 200 |
| Redis | Memurai `4.1.2`（协议 7.2.5），旧 Redis 3.0 已停止并禁用 |
| 自定义模块 | `store-profile`、`settlement`、`ofbiz-adapter`；表 `store_profile`、`order_store_split`、`settlement_statement`、`ofbiz_order_status_event` 已建 |
| M1 自定义实体 | `CarpaiCalibrationRecord`、`CarpaiWeightInspection`（`calibration_result` / `inspection_result` 已改名为非保留字并重建表）、`CarpaiProcessingYield`、`CarpaiPriceLock` |
| M2 端到端样例 | 纸箱 `CTN-001`、线缆 `CBL-001`、传感器 `SEN-001`、钢材 `STL-001`：报价→订单→工单→库存→成本全部跑通；钢材走工艺路线 `M2-ROUTING-STL-001`（开平剪切/打包），用 `createProductionRun` + `createProductionRunTaskCosts` 生成工时成本；`gradlew "ofbiz --test component=carpai-erp --test case=m2QuoteToCost"` 4 passed（用例结束回滚，不落库） |
| M2 工艺路线数据 | `CostComponentCalc M2-LABOR-RATE`（28 元/千秒，`perMilliSecond=1000000`）、`WorkEffort ROUTING` + 2 个 `ROU_TASK`、`WorkEffortGoodStandard ROU_PROD_TEMPLATE`、`WorkEffortAssoc ROUTING_COMPONENT`、2 条 `WorkEffortCostCalc` |
| OFBiz 框架补丁 | `framework/entity/.../jdbc/DatabaseUtil.java`：主键元数据查询改用数据库物理表名（小写），修复 PostgreSQL 下 `IS NOT a primary key` 误报；启动日志 `Reviewed 1664 primary key fields`、0 告警。升级 trunk 时需复核该补丁 |
| 契约落地（2026-11-28） | 契约 v0.1.0 五个端点已实现：OFBiz `carpai/products|inventory|prices|orders`（JWT + `{code,message,traceId}` 增量信封）；Medusa `ofbiz_adapter` 模块 + `/hooks/ofbiz/order-status`（HMAC + `eventId` 幂等）。curl 验收 201/200/409/404、Node 冒烟 `10021` 均通过；另对 `framework/rest-api` 追加 `carpai` apiGroup 权限与信封字段，升级 trunk 时需复核 |

## 12. 下一步

1. **M0 收尾（已完成 2026-11-28）**：PostgreSQL 数据源（8089 + 池上限 30/10/5）已配置并重启验证，`loadAll` 成功；
2. **M1（已完成 2026-11-28）**：四业态商品/单位/仓库/批次字段清单与模型已落地（`502` 行种子数据，含工艺路线）；
3. **M2（已完成 2026-11-28）**：四业态报价→订单→工单→库存→成本样例全部跑通；钢材含工艺路线与工时成本，其余三业态待补工艺路线；
4. **M3 前置**：引入 Medusa B2B Starter，补报价/审批/账期；
5. **M4 前置（已完成 2026-11-28）**：商品/库存/价格/订单四组接口契约已定义并落地（5 端点，见 `contracts/openapi/sof-erp-commerce.yaml` 与 `docs/specs/ofbiz-medusa-contract/`）。
