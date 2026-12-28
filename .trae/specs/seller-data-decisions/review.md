# seller-data-decisions 独立评审记录与交付台账（Task 10）

- 评审日期：2026-12-27
- 评审范围：`.trae/specs/seller-data-decisions/` 规格 Task 0–9 全部产物（Medusa 后端/Storefront、OFBiz Groovy/REST/实体/种子、`contracts/mappings/seller-*.md`、analytics SQL、Admin 增长台）
- 评审方法：主代理复核 + **独立上下文子代理只读对抗审计**（注入规格与高风险清单，结论单独回收）+ 本轮实机/门禁复验；遵循项目 engineering-audit「证据化、对抗复核、信任但核实」原则
- 评审结论：**🟡 CONDITIONAL PASS（单商户演示/本地环境）**。未发现可利用 P0；2 个 P1 中「复核人冒名」已在本轮修复并补测，「跨店 scope 行级隔离」完成入口守卫第一阶段、**表级行隔离仍为多商户生产前置（未闭环）**；另有 1 个 P2 并发语义与 2 个 P3 加固项登记台账。带管理员会话的实时 HTTP 冒烟因统一登录收敛仍处 blocked（见 §5）。
- **2026-12-28 更新**：P1 行级隔离（F1/R1）已全链路闭环见 §7；P2 并发唯一键回读（F3/R2）已实施并通过 JUnit 16/16 + 真实 PG 双事务探针验证见 §8；剩余 R3/R4（P3 加固）、带会话 HTTP 越权/并发端到端冒烟、多实例压测与外部依赖签字仍为生产前置。

---

## 1. 本轮复验的门禁证据（2026-12-27 晚，均实跑）

| 门禁 | 命令 | 结果 |
|---|---|---|
| Medusa 全量单测 | `jest --runInBand --forceExit`（`TEST_TYPE=unit`、`NODE_OPTIONS=--experimental-vm-modules`，Node v22.23.5） | **21 suites / 274 tests 全部通过**（基线 261 + 本轮新增 13） |
| 后端类型检查 | `medusa/apps/backend` → `tsc --noEmit` | **exit 0**（含本轮 client.ts 单飞重构、scope/review 守卫与 7 个路由改动） |
| Storefront 类型检查 | `medusa/apps/storefront` → `tsc --noEmit` | **exit 0**（含 `ofbiz-token.ts` 端点推导修复） |
| ESLint（11 个改动文件） | `eslint <changed files>` | **0 error**（2 条 warning 为 `__tests__` 被 ignore 规则命中，非代码问题） |
| 契约一致性 | `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` | **CONSISTENCY OK**：104 servicedef / 101 REST refs(unique) / 213 Groovy 方法 / live OpenAPI 34 ops 25 paths / 507 fail 点、91 数字码+8 字符串码 / Medusa 99 数字码站点（2 处 dynamic 状态码仍需人工复核）/ sof-erp 55 ops |
| 密钥扫描 | `python scripts/ci/secret_scan.py` | **SECRET SCAN OK**（740 candidate files） |
| 演示工单入库（PG 17 实查） | Node `pg` 直连 `127.0.0.1:5432/ofbiz` | `work_effort` 演示行 **17**、`work_effort_good_standard` **17（全部 `ROU_PROD_TEMPLATE`）**、`carpai_processing_yield` 总计 3；`analytics.v_prod_work_effort` 17 行全部有 `product_id`，其中 **16 行 `actual_completion_date` 落在近 30 天窗口**（2026-11-28～12-26，另有 CARPAI-WE-001 为 2026-01-13 旧基线），完成率 0.90–1.00 |
| SSO controller 良构 | Python `xml.etree.ElementTree.parse` | **CONTROLLER_XML_WELLFORMED_OK**；XSD 元素顺序已按 `site-conf.xsd` sequence 修正，运行时加载验证见 §4-R3 |

> 说明：本轮未改 Groovy/REST/错误码数字码语义（仅在错误码登记表把 `40423/40425` 标注为预留），契约脚本仍复跑确认无回归。OFBiz JUnit（sellerprofit 6/6、sellerstocking 4/4、sellercompliance 4/4）与三个写型冒烟（17/17、21/21、31/31）沿用 Task 5–8 当日实机证据，本轮未重复触发写型冒烟以避免再次消耗演示库存。

---

## 2. 逐阶段评审记录（Task 0–9）

| 阶段 | 交付 | 评审结论 | 证据/备注 |
|---|---|---|---|
| Task 0 基线冻结 | spec/tasks、批准记录、基线 `9c21387`、服务健康 | 🟢 符合 | 批准渠道与首批范围（P0→P2）明确；当时 OFBiz 8089 不可达已如实标记，未伪造 |
| Task 1 契约冻结 | `seller-data.md`、错误码 §2.5（40421/42246/42247/50204） | 🟢 符合 | 机器一致性通过；人工抽验 40421/42246/50204 HTTP 语义与抛出点一致 |
| Task 2 归因模型/身份缝合 | 5 张 growth 表+唯一索引、`attribution.ts`、events/identity 路由、storefront 同意门禁 | 🟡 部分 blocked | 单测覆盖幂等/同意/伪造负例；TR-2.3 全链路隔离冒烟 **blocked**（统一登录收敛后管理员 emailpass 被拒、9100 临时实例与并行 admin 构建目录冲突）。独立复核确认 identity/link 只取 `auth_context.actor_id`，events 公开端有限流+白名单+敏感键剥离，**未发现信任客户端身份** |
| Task 3 指标语义层/10 指标/下钻 | `metrics.ts`、`load-input.ts`、metrics/drilldown/thresholds API、增长台 Tab | 🟡 有条件 | 缺数 `value:null + unavailable/degraded` 经复核属实，未发现伪造 0；**P1-1：scope_id 入口授权与表级行隔离缺失**（详见 §3-F1）；实时 HTTP 冒烟 blocked，纯函数单测与 `medusa exec` 级验证通过 |
| Task 4 流量适配器框架 | `adapters.ts`（fixture + ga4/gtm/meta 占位）、adapters API | 🟢 符合 | 无凭据 `not_configured(42246)`、调用失败 `50204`，确定性 fixture 标 `data_origin=fixture`；复核未发现硬编码凭据/伪造成功；真实平台适配器仍为待实施（无账号凭据） |
| Task 5 利润瀑布/落地成本 | 5 实体+9 Groovy 服务+9 REST+OpenAPI+9 Admin 代理+增长台 | 🟢 符合（有 P2 遗留） | JUnit 6/6、冒烟 17/17、零容差勾稽与缺数缺口清单证据完整；Groovy 全部 EntityQuery 参数化，**未发现 SQL 注入/日志泄密**；P2-3 并发唯一冲突返回 500 见 §3-F3 |
| Task 6 海外仓备货 | 6 实体+13 Groovy 服务+13 REST+回测 21/21+5 个 analytics 只读视图 | 🟢 符合 | 默认规则 DRAFT 需显式激活（A14）；`carpai_ro` 视图可查、基表 42501 经实机冒烟验证；确认只写确认表+审计，不建采购/调拨；adviceKey/signalsHash 幂等与重放一致性有回测证据 |
| Task 7 合规知识库 | 3 实体+11 Groovy 服务+22 条候选种子（5 DRAFT/17 PENDING_REVIEW/0 VERIFIED）+9 REST | 🟡 有条件 | 状态机/来源三要素/版本取代/只读视图与 31/31 冒烟完整；**P1-2：Medusa 复核路由原透传 body.reviewer 可冒名**（本轮已修，§3-F2）；种子无 VERIFIED，未把公开网络资料冒充官方结论 |
| Task 8 合规门禁+成本接入 | `compliance-gate.ts`、利润 COMPLIANCE 回退、渠道 validate 接入 | 🟢 符合 | BLOCK→422/42242、PASS/WARN 附带 compliance、OFBiz 异常降级 WARN 不阻断发布；JUnit 勾稽（VERIFIED 25.00/毛利 49.00/0.272222，未复核仅 REFERENCE 不计成本）；channel-hub 回归在 274 全量内通过 |
| Task 9 健康度/激活清单/报告 | `health.ts`（7 维权重合计 1.0、19 信号、7 激活项）、`load-health-input.ts`、health/report API+UI | 🟢 符合（HTTP 层 blocked） | 17/17 单测含缺数不伪造 0、重放 hash、Markdown 确定性、PII/token 注入不泄漏；独立复核 grep `email/phone/token/secret` 在 health.ts 零命中，导出文件名经正则无 CRLF/路径注入；`medusa exec` 真实脚本 PASS（hash `a84bc42b…`、coverage 0.05、degraded） |
| Task 10 独立 Review/回填 | 本文件 + tasks.md 状态回填 + 本轮修复 | 🟡 有条件完成 | 见 §3 台账与 §6 遗留；评审活动本身完成，条件项如实保留 |

---

## 3. 独立对抗审计发现与处置台账

独立子代理对 9 类高风险点静态取证（Groovy 注入/泄密、管理端鉴权、缺数降级/PII、幂等、错误码、前端 XSS、迁移安全、字段长度、契约漂移）。主代理对全部 P1 证据逐条 Read 核实，未照单全收。

| ID | 级别 | 发现（证据） | 处置（2026-12-27 晚） | 状态 |
|---|---|---|---|---|
| F1 | **P1** | 跨店/跨 scope 归属校验整体缺失：`scope_id` 仅正则校验后即查询，growth 事件/询盘/转化/触达/流量/售后均以 `{}` 全量加载；`SELLER_SCOPE_STORE_MAP` 未命中即 storeId=undefined 全量；现成 `evaluateStoreScope` 仅 channels 使用。证据：[health/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/health/route.ts)、[load-input.ts#L32-L39](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/load-input.ts#L32-L39)、[authz.ts#L165-L201](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/authz.ts#L165-L201) | **第一阶段已修**：新增 [scope-guard.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/scope-guard.ts)（`SELLER_SCOPE_PARTY_MAP` 配置驱动；配置后 FACTORY 放行、MERCHANT 必须 party 匹配，未知 scope/无角色/无主体 fail-closed 并写 `growth.scope_deny` 审计；未配置=单商户模式，与直播 `LIVE_ADMIN_STORE_MAP` 同口径），接入 metrics、drilldown、thresholds GET/PUT/DELETE、health、health/report 共 7 个处理器；新增 13 个守卫/治理单测之一部。生产清单补 `SELLER_SCOPE_PARTY_MAP/SELLER_SCOPE_STORE_MAP`。未闭环部分**：~~growth 五张行为表无 `scope_id/store_id` 列，守卫只做「入口 scope 授权」，不构成表级行隔离~~ **已于 2026-12-28 由 R1 迁移与全链路改造闭环，见 §7**；多商户生产仍需配置 `SELLER_SCOPE_PARTY_MAP`/`GROWTH_PUBLIC_SCOPE_IDS` 并补带会话 HTTP 越权冒烟 | 🟢 闭环（入口授权 + 表级行隔离均已落地；HTTP 越权冒烟仍 blocked） |
| F2 | **P1** | 合规复核 `reviewedBy` 由请求体控制，可冒名写入 VERIFIED 治理锚点：Medusa [review/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/compliance/rules/%5BruleId%5D/review/route.ts) 原原样透传 body.reviewer；Groovy 仅校验 UserLogin 存在即落库 | **已修复**：新增 [review-governance.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/review-governance.ts)，Medusa 代理层强制以 `resolveSofbizActor().userLoginId`（回退 Medusa actorId）覆盖 reviewer，body 值仅作 `reviewer_client_supplied/reviewer_overridden` 审计；无会话身份直接 403/40303。新增 5 个纯函数单测。边界说明：OFBiz REST 直连（冒烟/carpai-desk 服务账号 JWT）仍信任 body.reviewer，属服务间信任边界，smoke 直连 `reviewer:"admin"` 契约不变；浏览器管理端流量已不可冒名 | 🟢 闭环（管理端路径） |
| F3 | P2 | OFBiz 成本/合规/备货「先查后写」并发同唯一键时第二请求落 500（唯一索引齐全，无脏数据，仅非幂等重放语义）。证据：`CarpaiSellerProfitServices.groovy` create catch 段等 3 处 | **✅ R2 已于 2026-12-28 闭环，详见 §8**：新增 [SellerIdempotencySupport.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/SellerIdempotencySupport.groovy)（23505/1062 分类 + 回滚中止事务 + 回读原语），改造成本费率/合规规则/备货参数/备货确认 4 个创建点；新增并发 JUnit 与分类器单测，利润/合规/备货三套件 16/16 通过，独立 PG 双连接双事务探针实证 23505→25P02→回滚→回读获胜行 | 🟢 闭环（服务层并发收敛 + DB 双事务证据；catch 分支在 JUnit 双线程时序下未被触发，已如实说明，由探针确定性覆盖） |
| F4 | P2 | 错误码 `40423/40425` 已登记但全仓无代码抛出（无单快照/单参数 GET 端点），属「死契约」 | **已文档闭环**：[error-codes.md §2.6](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md#L160-L162) 将两码标注为「预留码，截至 2026-12-27 未抛出」，说明当前以 200 缺口清单表达及未来端点 | 🟢 闭环（文档） |
| F5 | P3 | Groovy `fail(500,50001,e.getMessage())` 异常原文经代理透传客户端，可能泄漏约束/SQL 细节（未见密钥） | 登记 §6-R3，生产建议对外通用文案+内部日志保留细节 | ⚪ 待实施（生产加固） |
| F6 | P3 | 合规来源外链 `href` 仅依赖后端 http(s) 白名单，前端 `page.tsx` 直接渲染 | 后端白名单已有效（`SellerComplianceSupport.groovy`），登记前端加协议判断做纵深防御 | ⚪ 待实施（加固） |

### 3.1 本轮同时核验/修复的前序交接问题（非子代理发现）

1. **SSO controller.xml XSD 顺序缺陷（实锤运行时报错）**：[controller.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/webapp/sso/WEB-INF/controller.xml#L23-L26) 原把 `<description>` 置于 `<include>` 前，违反 `site-conf.xsd` 的 `include* → description → … → request-map*` sequence，`runtime/logs/error.log` 20:25:23 有 `cvc-complex-type.2.4.a` 解析失败。已将 `<include>` 移至首位并加注释；本轮 ElementTree 良构通过，OFBiz 重启的运行时 XSD 加载结果见 §4。
2. **backend Basic→JWT 换票并发竞争**：[client.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/ofbiz-adapter/client.ts#L182-L203) 原并发请求各自 Basic 换票，error.log 20:37/20:39 有 `pk_user_login_history (admin, from_date)` 唯一键冲突（登录本身 200，但历史插入事务回滚）。已加 `tokenInflight` 单飞（强制刷新不复用旧 Promise），tsc/全量单测通过。
3. **storefront token 端点基址兼容**：[ofbiz-token.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/ofbiz-token.ts) 端点推导改为优先 `new URL(base).origin + /rest/auth/carpai/token`，catch 中兼容 `/rest` 与 `/rest/carpai` 结尾；storefront tsc 通过。
4. **Basic 换 JWT 链路架构复核**：确认存在两条不可混用的 token 链路——框架 `POST /rest/auth/carpai/token`（HTTP Basic→限定 carpai apiGroup 的 JWT，`{statusCode,data:{access_token,expires_in}}` 信封）与园区 `POST /rest/carpai/auth/token`（api_key/secret→HS256 自签，供 Rust 同步）。backend `OfbizClient`、storefront `ofbiz-token.ts`、smoke 脚本均走第一条；`jobs/erp-integration-retry.ts`、`subscribers/ofbiz-order-sync.ts`、`lib/erp-order-sync.ts`、`lib/seller/attribution-sync.ts` 全部经 `OFBIZ_ADAPTER_MODULE` 单例，**未发现绕过 client 自行拼 Basic/fetch 的残留点**（`lib/channel-hub/adapters.ts` 的 Bearer 是外部平台 token，与 OFBiz 无关）。backend `.env.template` 的 `OFBIZ_REST_URL/USER/PASSWORD` 已覆盖 Basic 换票所需，`OFBIZ_SERVICE_*` 为 storefront/生产推荐项，不构成缺口。

---

## 4. 运行时验证与受限项

- **PostgreSQL 17**：本轮以便携实例（`tools/pgsql/package/native`）后台启动并实查；数据为此前 `--load-data readers=seed,seed-initial,ext` 已装载状态，未重新 load、未写业务数据。
- **OFBiz 8089（本轮 22:15 重启并实测通过）**：以 `JAVA_HOME=D:\programs\JDK` + aliyun init script 后台 `gradlew ofbiz`（跳过 node 任务，不重新 load-data）。启动输出中 SSO webapp 段为 `Loading webapp [sso] … controller loaded: 0.001s, 1 requests, 0 views in …/sso/WEB-INF/controller.xml`，**本次运行 `process error` 计数 0**，原 20:25 的 `cvc-complex-type.2.4.a` 解析错误未再现；`runtime/logs/error.log` 22:15 仅余直播表 `CARPAI_LIVE_PRODUCT.DISPLAY_SEQ` 等 int4 列类型的既有 DatabaseUtil 警告（与本规格/SSO 无关）。`GET http://127.0.0.1:8089/accounting` 返回 302（未登录跳登录），HTTP 栈就绪。
- **Basic→JWT→业务闭环（本轮真实 HTTP 证据，22:1x）**：从 `medusa/apps/backend/.env` 读取 `OFBIZ_REST_USER/PASSWORD`（不回显），`POST http://127.0.0.1:8089/rest/auth/carpai/token`（HTTP Basic）→ **HTTP 200、408ms**，响应 `data.access_token` 为 HS256 JWT、`expires_in=1800`；随后 `GET /rest/carpai/compliance/rules?pageSize=1` 带 `Bearer` → **HTTP 200，返回规则数 22**（与 Task 7 种子 5 DRAFT+17 PENDING_REVIEW 一致）；同一端点不带 Token → **HTTP 401**。证明框架 Basic 换票、JWT 校验、carpai REST 鉴权与合规读链路当前端到端可用，本轮 client.ts/ofbiz-token.ts 的换票加固与该服务端契约兼容。
- **历史 Basic→JWT 实证**：`runtime/logs/access_log.2026-12-27` 20:39:27 三条、21:00:02 两条 `POST /rest/auth/carpai/token 200`（UA=node），同期 ofbiz.log 有 `carpaiGetProduct/carpaiGetInventory/carpaiGetPrice` 等带 JWT 业务调用成功；与本轮复测一致。
- **带管理员会话的 Medusa 实时 HTTP 冒烟：blocked（沿用 Task 2/3/4/9 同一限制）**。根因：统一登录收敛 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 后 `/auth/user/emailpass` 返回 `not_allowed`，而 `/admin/*` 全局 `sofbizAdminRoleGuard` 要求 `resolveSofbizActor` 能解析出绑定 `sofbiz` provider 的角色；未完成账号绑定的会话在路由层即 403。已有的替代证据：纯函数/代理单测 274/274、`medusa exec verify-seller-health.ts` 真实只读脚本 PASS、未带会话的路由 401/404 探测。**解锁步骤**：以 `CONVERGE=false` 启动 → `POST /admin/erp/sso/bind` 完成 `provider_identity(provider='sofbiz', entity_id=OFBiz userLoginId)` 绑定 → 再切 `true` 重启（多实例需 Redis 共享 SSO state），随后补跑 Task 2/3/4/9 的 HTTP 层冒烟与本轮 F1 守卫的 403/200 实测。

---

## 5. TR-10.2 最终交付分类（不把未实施/未配置表述为完成）

### 5.1 已实现且有自动化/实机证据

- P0 归因五表+身份缝合+同意门禁+点击 ID 白名单；10 指标语义层/阈值版本覆盖/下钻；fixture 流量适配器（未配置/失败语义真实）。
- P1a 利润瀑布/落地成本（9 要素、BigDecimal HALF_UP、缺数缺口、幂等快照、聚合零容差）；P1b 海外仓备货（六实体、五段门禁、四类建议、DRAFT 默认规则、人工确认、21/21 回测、只读视图+`carpai_ro` 授权）。
- P1c 合规知识库（状态机、来源三要素、22 条候选无 VERIFIED、版本取代、证据/门禁/审计、31/31 冒烟）；合规门禁接入渠道发布预检与利润瀑布合规成本回退。
- P2 七维健康度引擎/19 信号/7 激活项/JSON+Markdown 报告/确定性 hash 重放/PII 自由。
- 本轮安全收口：reviewer 会话治理（F2）、scope 入口守卫第一阶段（F1-a）、token 单飞与端点兼容、SSO controller XSD 修复、预留错误码标注、生产清单补充。
- 全部门禁：274 单测、前后端 tsc、ESLint、契约一致性、密钥扫描、PG 工单/视图实查。

### 5.2 仅骨架/占位（不得对外宣称已对接）

- `ga4/gtm/meta` 流量适配器：仅配置探测占位与 `not_configured/50204` 语义，**无真实 Data API/Measurement Protocol/CAPI 调用实现**。
- carpai-desk 侧 MCP 适配与 AI 编排：本仓只交付只读 REST/视图/契约（`seller_health/margin_waterfall/stocking_advice/compliance_lookup` 清单已在 mapping 文档冻结），**carpai-desk 仓库未在本次改动**。

### 5.3 待实施（已登记台账/生产前置）

- **R1（P1，✅ 2026-12-28 已实施并验证，详见 §7）**：growth 行为表行级 `scope_id` 迁移 + 写入归属 + 查询谓词下推 + 公开写入白名单 + BFF 强制戳记，已完成；遗留仅为多商户环境配置与带会话 HTTP 越权冒烟（环境/会话阻塞，非代码缺口）。
- **R2（P2，✅ 2026-12-28 已实施并验证，详见 §8）**：OFBiz 四类创建（成本费率/合规规则/备货参数/备货确认）的唯一键并发异常捕获→回滚→回读（同体 200 replay/异体 40910/40911/40912）已落地；并发 JUnit（2 线程闸门）+ 分类器单测 + 独立 PG 双连接双事务探针全部通过。残留仅为：带真实 HTTP 并发请求的端到端冒烟（随统一登录会话 blocked，见 §4），以及生产多实例下的并发压测（演示/单实例已证）。
- **R3（P3）**：OFBiz 500 异常对外文案收敛；**R4（P3）** 前端外链协议纵深判断。
- 成本/仓储费/头程/汇率：无平台默认值（A12/A15），需商家财务/管理员维护后利润与备货才出完整结论；合规 22 条候选全部待商家财务复核（无 VERIFIED 即无强制阻断/可承诺成本）。

### 5.4 blocked（环境/外部依赖，非代码缺失）

- 带统一登录管理员会话的 Medusa 实时 HTTP 冒烟（Task 2/3/4/9 + 本轮守卫 403/200 实测），解锁步骤见 §4。
- 抖音/淘宝/京东/Google Merchant 等外部平台真实联调（缺账号/凭据/资质，Channel Hub 与合规/流量外部侧均保持 blocked，未伪造成功）。
- TTS 真人 MOS 评分：盲听工具与模板已就绪，仍缺 ≥5 名真人评分；CosyVoice2 CER small 0.0832 / medium 0.0497 尚未达 0.03 目标（属直播频道线，非本规格）。

---

## 6. 评审签署与可重放入口

- 静态审计可重放：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py`、`python scripts/ci/secret_scan.py`、`npx jest --runInBand --forceExit`（backend，Node22 + `TEST_TYPE=unit`）、两 app `tsc --noEmit`。
- 数据证据可重放：PG 启动后用 `pg` 查 `work_effort`/`work_effort_good_standard`/`analytics.v_prod_work_effort`（17/17/17、近 30 天 16）；OFBiz 写型冒烟需 `SMOKE_ALLOW_WRITES=1`、`OFBIZ_DATABASE_URL`、`NODE_PATH=medusa/node_modules` 与服务账号，且会消耗演示库存（重载 ext 种子可恢复基线）。
- 本评审不替代生产安全评审：~~F1 行级隔离~~（2026-12-28 闭环，见 §7）、~~F3/R2 并发唯一键回读~~（2026-12-28 闭环，见 §8）已闭环；HTTP 层越权/并发端到端冒烟、生产多实例并发压测与外部依赖签字仍为上线前条件；单实例演示环境结论为 CONDITIONAL PASS。

---

## 7. R1 行级隔离迁移闭环补记（2026-12-28）

针对 §3-F1 未闭环的「growth 行为表无 scope 列、查询全量」实施完整修复，结论：**🟢 代码与数据库层闭环**；带管理员会话的真实 HTTP 越权冒烟仍随统一登录收敛处于 blocked（§5.4）。

### 7.1 数据层

- 迁移：[Migration20261228100000.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/migrations/Migration20261228100000.ts)，已对本机 `medusa_cn` 实跑 `medusa db:migrate`：`● Migrating Migration20261228100000 ✔ Migrated`，`mikro_orm_migrations` 有记录，其他模块 up-to-date。
- 6 张表（event/rfq/touch/identity_link/conversion/traffic_observation）新增 `scope_id text NOT NULL DEFAULT 'default'`，历史 4 行 event 全部回填 `default`（实测）。
- 复合唯一索引（部分索引 `deleted_at IS NULL`）：`(scope_id, dedupe_key)` for touch/traffic、`(scope_id, idempotency_key)` for identity_link；6 个 scope 前缀热路径索引。`growth_conversion.order_id` 保持全局唯一。
- 数据库行为实测（事务内构造后 ROLLBACK，零残留）：同 `dedupe_key` 不同 scope 的 touch 两行可插入（跨店不互斥）；同 scope 同键第二行被 `23505` 唯一冲突拒绝；回滚后 `r1test_%` 残留 0。
- down 迁移按「删复合/查询索引→恢复旧单列唯一→删列」顺序编写，未在共享开发库实跑 down（避免破坏已验证状态）；SQL 仅用 `if exists`，可在隔离库重放。

### 7.2 应用层

- 域类型/校验：`NormalizedEventInput/NormalizedRfqInput/NormalizedTouchInput/NormalizedIdentityLinkInput/NormalizedConversionInput` 均携带必填 `scope_id`；[validation.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/validation.ts) 新增 `DEFAULT_GROWTH_SCOPE_ID="default"`，构造器默认参数兜底。
- 写入链路全部戳记 scope：公开端 [events](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/events/route.ts)/[identity-link](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/identity/link/route.ts)/[rfq](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/rfq/route.ts) 经新模块 [scope-runtime.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/scope-runtime.ts) 的 `resolvePublicWriteScope` 白名单校验（`GROWTH_PUBLIC_SCOPE_IDS`，始终含默认 scope，越权 403/40303、非法 400/40003）；订单归因 [attribution-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/attribution-sync.ts) 从 `order.metadata.growth_scope_id` 解析（非法/缺失回落 default）并贯穿触达/转化/身份链接；管理端 [adapters sync](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/adapters/%5Bprovider%5D/sync/route.ts) 按授权 scope 戳记流量观测。
- 查询下推：[load-input.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/load-input.ts#L31-L40) 六个 growth 列表全部带 `scope_id` 谓词；[growth service](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/service.ts) 的 RFQ 去重、touch/identity/traffic 幂等先查后写与竞态回读全部改为 scope 内；[attribution 回放](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/attribution/route.ts)、[rfq 列表/详情/PATCH](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/rfq/%5Bid%5D/route.ts)、[overview](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/overview/route.ts) 均解析 scope + `enforceGrowthScope`，RFQ 跨 scope 详情/更新按 404/40415 处理（不泄漏存在性）。
- BFF 防伪造：Storefront [growth 代理](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/api/growth/%5B...path%5D/route.ts) 注入 `x-growth-scope: GROWTH_SCOPE_ID` 并强制覆盖 JSON body 顶层 `scope_id`，浏览器无法跨店写；[config.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/config.ts) 新增 `GROWTH_SCOPE_ID`（缺省 default）。
- 管理端页面：增长概览与 RFQ 面板新增 scope 输入并透传 query/body（[page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx)）；指标/健康面板此前已有 scope 选择器。
- 契约/配置：[seller-data.md §3.1](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-data.md) 冻结隔离模型（含覆盖表、复合唯一键、公开白名单、订单 scope 来源、不隔离的平台内容表边界）；[production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md) 补 `GROWTH_DEFAULT_SCOPE_ID/GROWTH_PUBLIC_SCOPE_IDS/GROWTH_SCOPE_ID` 并更新 `SELLER_SCOPE_PARTY_MAP` 说明。

### 7.3 门禁证据（2026-12-28 实跑）

- Medusa 全量 jest：**23 suites / 286 tests 通过**（新增 [seller-scope-runtime](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/seller-scope-runtime.unit.spec.ts) 14 项 + [seller-load-input-scope](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/seller-load-input-scope.unit.spec.ts) 1 项谓词下推测试；基线 274）。
- backend `tsc --noEmit` exit 0（含 admin page）；storefront `tsc --noEmit` exit 0（含 BFF）；改动文件 ESLint **0 error**（仅 1 条既有 `MedusaError` warning 位于未改动的 RFQ 重试函数）。
- `check_consistency.py` CONSISTENCY OK；`secret_scan.py` OK（749 candidate files）。
- DB 迁移与隔离行为实测见 §7.1。

### 7.4 仍保留的边界（不夸大为全部完成）

1. 带统一登录管理员会话的真实 HTTP 越权冒烟（A21/A23/RFQ 403/404、公开端 403/40303 的端到端）仍 blocked，解锁步骤同 §4；当前由纯函数单测、谓词下推测试与 DB 约束行为测试覆盖。
2. `growth_content/growth_clip/growth_assistant_*` 为平台运营内容表，按设计不做租户隔离；若未来允许商户发布平台级内容需另加 scope 与审核。
3. 订单 metadata `growth_scope_id` 的 storefront 下单写入链路目前依赖既有归因 metadata 透传；未配置 `GROWTH_SCOPE_ID` 的店铺下单归因统一落 `default`，多店铺前端必须逐店配置该变量。
4. 历史数据只有 4 行 default event，无跨 scope 存量需要重映射；若未来从多店合并库迁移，需要按店铺来源做一次性回填脚本（本次不预置）。

---

## 8. R2 并发唯一键回读闭环补记（2026-12-28）

针对 §3-F3（P2）「先查后写」创建在真实并发下被唯一索引拒绝时失败方收到 500 的问题实施修复，结论：**🟢 代码与数据库机制层闭环**；带统一登录会话的真实 HTTP 并发端到端冒烟仍随 §4 限制 blocked。

### 8.1 改动清单（全部在 `plugins/carpai-erp-bridge`）

- 新增无状态支持类 [SellerIdempotencySupport.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/SellerIdempotencySupport.groovy)：
  - `isUniqueViolation(Throwable, constraintName?)`：沿 `getCause()` 链识别 PostgreSQL SQLState `23505`、MySQL errorCode `1062`、H2 `23505/30000` 及 `duplicate key/Duplicate entry/unique constraint/Unique index or primary key violation` 文案；**刻意不匹配 `23502/23503/23514`**（NOT NULL/FK/CHECK 不误判为可回读重复）。
  - `rollbackAndFind(delegator, entityName, keyFields, cause)`：非唯一冲突返回 null；唯一冲突先 `TransactionUtil.rollback()`（PG 语句报错后事务进入 aborted，必须先回滚才能回读，探针实测未回滚直接查询报 `25P02`），再 `EntityQuery...queryOne()` 回读获胜行；回读异常记日志并返回 null，由调用方保留原 throw 语义（外层 catch 兜底 500/50001，不掩盖未知错误）。
- 4 个创建点改造（try/catch 仅包住 `row.create()`，成功路径审计与 201 不变）：
  1. 成本费率 [CarpaiSellerProfitServices.groovy `carpaiCreateCostRate`](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiSellerProfitServices.groovy#L138-L151)：按 `rateKey` 回读，同体复用既有 `sameCostRatePayload` → `200 {rate,replayed:true}`，异体 `409/40910`。
  2. 合规规则 [CarpaiComplianceServices.groovy `carpaiCreateComplianceRule`](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiComplianceServices.groovy#L173-L193)：按 `ruleKey` 回读并用抽取到 [SellerComplianceSupport.sameRulePayload](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/SellerComplianceSupport.groovy#L374-L397) 的 19 字段同体比较；ruleKey 回读为空但确属唯一冲突时，再按 `ruleCode+version` 回读返回 `409/40912`。
  3. 备货参数 [CarpaiStockingServices.groovy `carpaiCreateStockingParam`](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiStockingServices.groovy#L255-L268)：按 `paramKey` 回读，同体比较用新增私有 `sameStockingParamPayload`，异体 `409/40910`。
  4. 备货确认 [CarpaiStockingServices.groovy `carpaiConfirmStockingAdvice`](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiStockingServices.groovy#L743-L769)：该实体有 `CARPAI_SC_ADVICE_UQ(advice_id)` 与 `CARPAI_SC_KEY_UQ(idempotency_key)` 两个唯一索引，手动回滚后先按 `adviceId` 回读（同幂等键→200 replay；不同决策/数量→`409/40911`），再按 `idempotencyKey` 回读（200 replay），均无则抛原异常。
- 契约文档：[seller-profit-stocking.md §7](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-profit-stocking.md#L419-L432) 补 40912 行与「并发同键语义」说明；**未新增/修改错误码**（40910/40911/40912 均已在 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md#L165-L180) 登记，编码规则 `code//100==http` 保持 409）。

### 8.2 唯一约束事实（实机 PG 核查，非仅实体定义）

`information_schema`/`pg_indexes` 实测 6 个唯一索引全部存在于运行库 `ofbiz@127.0.0.1:5432`：`carpai_cr_key_uq(rate_key)`、`carpai_sp_key_uq(param_key)`、`carpai_sc_advice_uq(advice_id)`、`carpai_sc_key_uq(idempotency_key)`、`carpai_comp_rule_key_uq(rule_key)`、`carpai_comp_rule_code_uq(rule_code,version)`；并发测试自然键 `CTN-001/WAREHOUSE/2026-03-01` 与标记 `source_ref='r2-it-cost-rate'` 运行前后均无残留。

### 8.3 验证证据（2026-12-28 实跑）

- **JUnit（OFBiz 容器 + 本机 PG）**：`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpaisellerprofit"` → **tests=8 / failures=0 / errors=0，Pass: true**（XML `runtime/logs/test-results/carpaisellerprofit.xml`，时间戳 08:36）。其中新增：
  - `uniqueViolationClassifierOnlyMatchesDuplicates`：23505 包装异常、MySQL 1062 包装异常均判定 true；23502/23503 判定 false。
  - `concurrentSameRateKeyExactlyOneCreatedAndOtherReplayed`：`CountDownLatch(2 ready + 1 start)` 双守护线程经 `LocalDispatcher.runSync('carpaiCreateCostRate', …)` 同闸门并发（dispatcher 在主线程捕获——`JupiterTestHelper.getDispatcher()` 是测试线程 ThreadLocal，worker 线程直取为 null，首轮已实测 NPE 并修复）；断言两结果 `code==0`、恰好 1 个 `201`、恰好 1 个 `data.replayed==true` 且双方 `rateId` 相同。
  - 回归：`carpaisellercompliance` **4/4 Pass**、`carpaisellerstocking` **4/4 Pass**（日志 `[JUNIT] Pass: true # Tests: 4 # Failed: 0 # Errors: 0`，08:37/08:38），合计 seller 三套件 **16/16**。
  - **如实说明的覆盖边界**：该 JUnit 双线程时序下，失败方在服务预检查阶段即读到已提交获胜行（日志未出现 `R2 捕获唯一约束冲突`），证明的是「服务层双线程并发收敛为 201+replay、无 500」，但**没有确定性走到新增 catch 回读分支**；OFBiz Jupiter 容器在套件结束统一回滚全部写入（08:36 跑后直连 PG 核查：`UTPF%` 费率/订单、当日 `carpai_seller_data_audit`、`r2-it-cost-rate` 均 0 行，而序列 bank 已前进），因此测试内不需要、也不应使用独立连接清理（早期版本的 JDBC 清理辅助方法在该框架下会因 deleted=0 失败，已删除）。
- **真实 PG 双连接双事务探针（确定性覆盖 catch 分支的数据库假设）**：独立 Node `pg` 脚本（临时脚本，含口令，跑完已删除）对 `carpai_cost_rate` 开两个连接——A `BEGIN` 插入获胜行不提交；B `SET lock_timeout='5s'` 后并发插入同 `rate_key`（在唯一索引上阻塞）；A `COMMIT` 后 B 立即收到 **`23505` / constraint=`carpai_cr_key_uq`**；B 未回滚直接查询被 PG 拒为 **`25P02 current transaction is aborted`**；B `ROLLBACK` 后按 `rate_key` 回读恰好命中已提交的 `R2PROBE_A`（即 `rollbackAndFind` 的回滚→回读顺序）；最后删除探针行，复查 `rate_key/rate_id in (R2PROBE_A,R2PROBE_B)` 残留 0。输出结论 **PROBE RESULT: PASS**。该证据满足项目教训「并发双创建必须在真实 DB 双事务环境实测，仅串行冲突+唯一索引不够」中关于冲突识别、事务中止语义与回读可行性的部分；服务内 catch 接线由编译、CodeNarc 与代码审查保证，但**尚未在真实 HTTP 并发请求下端到端触发**。
- **门禁**：`compileGroovy/compileTestGroovy` BUILD SUCCESSFUL；CodeNarc 对 6 个改动文件的定向报告 `build/reports/codenarc/r2-targeted-final.txt` = **TotalFiles=6 FilesWithViolations=0 P1=P2=P3=0**（全量 `codenarcMain/codenarcTest` 在本机 2g 堆下会对 OFBiz 全树分析出现与本次改动无关的 `OutOfMemoryError` 规则内部错误，曾临时调 4g 跑通全量任务 BUILD SUCCESSFUL 后已还原 `gradle.properties`；故以同规则集定向扫描作为改动文件的权威证据）；`check_consistency.py` **CONSISTENCY OK**（104 servicedef/101 REST/213 Groovy 方法、513 fail 站点、91 数字码+8 字符串码）；`secret_scan.py` **OK（751 candidate files）**。

### 8.4 仍保留的边界（不夸大）

1. 未做带统一登录管理员会话的真实 HTTP 双请求并发冒烟（与 §4/§5.4 同一 blocked 解锁路径）；JUnit 是容器内 `runSync` 双线程，不等同跨进程 HTTP + 连接池行为。
2. 生产多实例部署下的高并发压测、锁等待/连接池耗尽表现未验证；探针仅 2 连接、单轮确定性证明机制。
3. 合规/备货三个创建点的 catch 分支与利润点同构且经编译/CodeNarc/各自既有套件回归，但没有各自的双线程并发用例（本轮仅利润点新增并发测试 + 通用 PG 探针覆盖共享原语）。
4. R3（50001 异常原文对外收敛）仍未实施，catch 兜底的未知异常仍走原有 500 文案通道。
