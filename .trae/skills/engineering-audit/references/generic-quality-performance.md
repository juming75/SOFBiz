# 通用质量 / 安全 / 架构 / 性能 / 依赖 / 合规补充清单

> 本文件是 [../SKILL.md](../SKILL.md) §3.1（A1–A8/C1–C6）、§3.2（双轴）、§3.4（等保）与 [stack-checks.md](stack-checks.md) 的**操作型补充清单与正反例库**，改编自通用六维审计实践。它**不替代**强制框架：所有条目产出的都是线索或候选发现，正式结论必须满足证据规则，P0/P1 必须经 [adversarial-refutation.md](adversarial-refutation.md) 复核。
>
> 统一判定格式：**排查方法（grep/命令/阅读路径） → 必需证据 → 常见误报/反例 → 映射条款**。阈值是排查入口而非自动违规判决；无具体后果与证据的风格命中最多 P3（见 [severity-mapping.md](severity-mapping.md)）。

---

## 1. 代码质量

### 1.1 死代码

- 排查：未使用 import/变量/函数/类/导出；注释掉的代码块；恒真/恒假分支；不可达 return 后语句。用编译器/linter 警告 + 跨文件引用搜索核实。
- 证据：符号定义 `path:line` + 全仓引用搜索结果（排除定义自身与生成产物）；导出符号需覆盖动态引用（插件 SPI、反射、路由装饰器、字符串注册、OFBiz 服务/XML 引用、Medusa 订阅器/工作流注册）。
- 误报/反例：框架约定入口（`main`、生命周期钩子、GraphQL/REST 处理器、Groovy 服务、entity 定义反射、测试夹具）；公共库对外 API；通过配置/XML/注解按名装配的 bean。
- 映射：C6 可读性、C4 小步可回滚、A5 交付物版本化。

### 1.2 重复逻辑

- 排查：相同字符串/常量（长度 >20 的非平凡字面量出现 ≥3 次）、复制的条件/数据转换/错误处理块、多处魔数。
- 升级条件：重复块已经发生**行为漂移**（同类校验/错误码/金额计算在不同副本不一致），或复制的是安全/资金/契约规则——此时不是风格问题，按 C1/A1 可升 P1/P2。
- 误报：偶然相似但变化方向不同；为隔离边界刻意复制（如独立部署单元）。
- 映射：C6、A1 契约一致性、A6 变更–证据联动。

### 1.3 复杂度与函数长度

- 参考阈值（仅人工入口）：圈复杂度 1–5 低 / 6–10 中 / 11–20 关注 / >20 必须阅读；函数 >60 行、嵌套 >3 层、`switch case` >10、长参数列表/布尔旗标、单文件 >400 行触发阅读。
- 证据：具体函数 `path:line` + 分支/职责分析 + 实际后果（缺陷历史、无法单测、修改需多点联动）。度量可用 linter/脚本粗采，标注是否精确。
- 误报：声明式配置、状态机分发表、序列化 DTO、生成代码；复杂度高但已被表驱动或穷尽测试覆盖。
- 映射：C6、C1（函数级契约）、A7 可演进性。

### 1.4 命名与注释

- 命名以**仓库既有约定**为第一依据（OFBiz 实体 `Carpai*` 前缀、REST 前缀、Medusa 命名规范等，见 AGENTS.md/既有范式）；通用 camelCase/PascalCase 表仅在仓库无约定时参考。
- 注释重点不是“覆盖率”，而是：过时注释（描述旧行为/旧字段/旧错误码）、误导注释（声称处理边界但代码没有）、被注释代码、无 owner/ticket 的 TODO/FIXME/HACK/XXX 聚集。
- 证据：注释行与实现 `path:line` 对照；注释与代码矛盾且可能误导调用方时按 C1/C6 记录。
- 映射：A2 决策可追溯、C6。

### 1.5 类型安全（TypeScript / 强类型语言）

- 排查：`: any`、隐式 any、`as unknown as` 强压、非空断言 `!`、`@ts-ignore`/`@ts-nocheck`、未类型化 Promise 与 API 响应。
- 纪律：每个压制应有原因注释与最小作用域；前后端/适配器边界（Medusa ↔ OFBiz、storefront ↔ Medusa）的响应类型必须与契约/实际序列化一致，错误码映射不得用 `any` 逃逸。
- 证据：`tsc`/`vue-tsc` 输出（或确认未启用 strict）+ 问题位置 + 可能的运行时后果。
- 映射：C1、A1 契约、A4 验证强度。详见 [stack-checks.md](stack-checks.md) §2。

### 1.6 错误处理与吞错

- 典型模式：空 `catch {}`、只 `console.log`/`printStackTrace` 不恢复不抛出、`.catch(() => {})`、忽略非 2xx、`void asyncFn()` 未 await 且无 catch、捕获后返回成功语义。
- 定级取决于**被吞掉的失败属于哪条链路**：鉴权/权限、订单/支付/退款/库存、审计留痕、数据归因、事务提交、消息投递、Webhook/订阅器 → 可 P0/P1；纯展示/可选埋点/本地缓存旁路 → P2/P3。
- 证据：catch 位置、吞掉的异常类型、调用方对成功返回的后续动作、是否有日志/指标/补偿。
- 映射：C1 失败行为、A3 依赖公理、A7 可运维。

### 1.7 资源泄漏

- 文件/流/Response/数据库连接/事务在**所有分支（含异常）**关闭或回滚；连接池 max/timeout；`try/finally`、using/Dispose、上下文管理器。
- 事件监听、`addEventListener`/`removeEventListener`、EventEmitter `on/off`、定时器、`requestAnimationFrame`、WebSocket/SSE/订阅、`AbortController` 在组件卸载/会话结束时清理。
- 后台任务：有界并发、取消/关停路径、panic/异常隔离、不跨 await 持锁（详见 [stack-checks.md](stack-checks.md) §1/§2 与 §5）。
- 证据：分配点与释放点 `path:line`、生命周期归属、长时运行观测（连接数/句柄/监听器增长需运行证据）。
- 映射：A7、C1、A4（运行时验证）。

---

## 2. 安全通用扫描面（OWASP 线索，正式判定交棒强文件）

以下为全量体检的扫描清单，用于保证覆盖面；**正式判定、等保映射与 P0 定级**以 [../SKILL.md](../SKILL.md) §3.4、[mlps-level3.md](mlps-level3.md)、[stack-checks.md](stack-checks.md) 与对抗复核为准。

1. **注入**：SQL/NoSQL/命令/LDAP/XPath/表达式/模板注入；字符串拼接、动态表名列名、Groovy 动态调用、`eval`/反序列化；参数化/绑定/白名单证据。
2. **认证**：弱口令/默认账号/后门、慢哈希、登录限速锁定、会话/JWT 失效与轮换、MFA、密钥 fail-fast。
3. **访问控制**：默认拒绝、服务端强制、对象归属与租户/店铺过滤、批量接口逐项校验、管理端/用户端分离、403/404 响应纪律、前端隐藏不等于授权。
4. **敏感数据**：密钥/令牌/口令/PII 不入库不入日志不进前端 bundle；git 历史中的敏感文件名与值扫描（用 `collect_evidence.py`，只输出键名与长度）；响应/导出/日志脱敏。
5. **安全配置**：debug/actuator/swagger 暴露、CORS `*`+credentials、安全响应头、TLS 配置、默认 mock/debug 开关生产强制关闭、端口最小化、错误响应不泄漏堆栈/SQL/内网地址。
6. **XSS / CSRF**：`v-html`/`innerHTML`/未转义富文本/`javascript:` URL；Cookie SameSite/CSRF token；CSP。
7. **依赖漏洞**：见 §5；CVE 需核对实际解析版本与可达利用前置条件。
8. **XXE / 反序列化 / 文件上传**：XML 外部实体、不安全反序列化类型白名单、上传扩展名+MIME+magic bytes+大小+存储路径与执行隔离。
9. **日志与监控**：登录/敏感操作/审计事件字段完整（时间、主体、来源、对象、结果、traceId）、追加写防篡改、保留期、审计失败告警、日志自身不含敏感明文。
10. **SSRF / 出口控制**：URL 白名单、重定向与 DNS rebinding 考虑、内网/元数据地址拦截、协议与端口限制、云凭证边界。

每条安全候选发现必须回答：输入入口 → 鉴权/校验现状 → 可利用路径（谁能触发、需要什么权限/配置）→ 实际影响 → 已有防线（测试/网关/约束/框架默认）。答不出“可利用路径”的降级为待确认线索。

---

## 3. 架构

- **分层违规**：展示层/Controller 直接拼 SQL 或操作数据层；业务规则泄漏到前端/脚本；适配器（Medusa/OFBiz bridge）绕过统一契约与错误码。
- **循环依赖**：模块/包/服务间环；构建器/模块图证据；Groovy/XML 服务间相互调用形成的隐式环也要看。
- **接口设计与 SRP**：上帝类/万能服务、接口包含调用方不需要的方法、抽象粒度、里氏替换、布尔旗标参数切换多类职责。
- **抽象程度**：为假想需求的过度抽象（Speculative Generality） vs 大量相似代码未抽象；抽象是否隐藏了真实边界与失败模式。
- **API 一致性**：路由命名、HTTP 状态码、统一响应/错误体、分页/幂等/版本化、错误码注册表与 OpenAPI/实现一致（联动 `ofbiz-contract-check` 技能）。
- 证据：依赖/引用路径、模块目录与契约文件、ADR；每条架构发现需说明“边界被破坏后的具体代价”（变更联动、测试困难、租户隔离风险等），否则按风格建议 P3。
- 映射：A1 契约与非目标、A2 决策追溯、A3 信任边界、C6。

---

## 4. 性能

> 静态模式匹配只能产生怀疑（通常 🟡）；性能承诺与 P1 定级需要执行计划、压测、APM/日志或数据库实测证据（A4 验证到最终产物、A7 性能预算）。`EXPLAIN ANALYZE`、压测、故障注入属于可能影响环境的操作，需用户授权。

### 4.1 数据访问（N+1 / SQL）

- 循环内 await 查询、ORM lazy loading 隐含查询、逐条 insert/update、循环内远程 API 调用；应批量化（`IN`/`ANY`/`unnest`、`saveAll`、批量 endpoint）并控制并发。
- 缺索引/索引失效（函数包裹列、隐式类型转换、前导通配 LIKE）、过滤+排序缺联合索引、`ORDER BY` 无索引、深分页 `OFFSET`、无界 `LIMIT`、大表 `COUNT(*)`、长事务与连接占用。
- 动态 SQL 拼接同时是安全问题（§2.1）；租户/店铺过滤缺失同时是越权问题。

### 4.2 内存与资源

- 无界全局缓存/Map/数组、闭包持有大对象、监听器/定时器/订阅累积、大对象深拷贝、流未分块导致整文件入内存。
- 证据：分配/持有路径、淘汰策略（TTL/LRU/容量）、堆/句柄/连接观测。

### 4.3 CPU 与算法

- 嵌套循环 O(n²) 及以上、可用 HashSet/Map 的线性查找、热路径重复编译正则、循环内字符串拼接（应用数组 join/StringBuilder）、不必要的序列化/深拷贝与重复计算。

### 4.4 缓存与并发

- 可缓存的不变/读多写少数据；缓存键是否含租户/店铺/语言维度；TTL、失效、击穿/雪崩、写后一致性与降级；并发重复请求的 in-flight 去重、debounce、过期响应覆盖新状态（竞态序号/AbortController）。
- 证据：缓存设计与失效路径、并发测试或真实双事务/压测证据；项目教训：并发双创建必须在真实 DB 双事务环境实测，串行冲突测试与唯一索引兜底不能替代竞态验证。

---

## 5. 依赖

### 5.1 命令矩阵（可用时运行并记录精确输出；不可用记入“无法运行项”）

| 生态 | 命令 |
|---|---|
| npm | `npm audit --audit-level=high`；`npm outdated`（线索）；`depcheck`（未使用依赖，需人工确认真实入口/动态引用） |
| pnpm | `pnpm audit --audit-level high`；`pnpm outdated` |
| yarn | `yarn audit`（classic）/ `yarn npm audit`（berry） |
| Rust | `cargo audit`；`cargo deny check`（配置 cargo-deny 时） |
| JVM/Gradle | 配置 OWASP dependency-check 后 `gradlew dependencyCheckAnalyze`；否则核对版本、lockfile 与依赖树 |
| Python | `pip-audit` 或 `safety check`（环境可用时） |

### 5.2 检查点与证据纪律

- lockfile 入库且与包管理器一致；依赖版本固定策略（应用可复现，库可语义化范围）；dev/prod dependencies 错位。
- 废弃/停止维护包、被公告投毒或接管的包、为单一小功能引入巨型依赖、安装脚本（postinstall）风险。
- CVE 报告必须核对：实际解析版本（lockfile/依赖树）、漏洞可达性（受影响代码路径是否被使用、是否有缓解配置）、暴露面（仅构建期 vs 运行时对外）。不得把 audit 输出条数直接等同正式发现数量；每条可利用 CVE 走证据与 Refuter。
- 许可证：根 LICENSE 与依赖许可证清单（`license-checker`/`cargo license`/`pip-licenses` 等可用时）；GPL/AGPL/LGPL 等传染性或商用限制只做**线索**，兼容性结论需人工/法务确认，Agent 不下法律结论。
- 映射：A3 依赖公理、A5 可复现、A6 门禁、C6 仓库卫生。

---

## 6. 合规与工程规范补充

- **编码标准**：优先适用仓库 `AGENTS.md`、`CONTRIBUTING.md`、`.trae/skills/**`、linter/formatter 配置与既有范式；通用风格表仅在仓库无约定时使用。规范轴与规格轴的执行见 [spec-axis-review.md](spec-axis-review.md)。
- **日志标准**：统一日志框架与级别语义（error 可行动失败 / warn 降级重试 / info 业务里程碑 / debug 诊断）；结构化字段；禁止密钥、令牌、口令、完整证件/支付敏感信息与原始敏感载荷；日志保留与审计要求见 [mlps-level3.md](mlps-level3.md) §1.3/§1.6。
- **个人信息保护**：最小必要采集、告知/同意路径、查询/导出/删除/匿名化授权、第三方共享边界、测试与演示数据脱敏；AI 生成内容按项目合规要求显式标识（如虚拟主播生成标识）。
- **API 版本化**：公开 REST/事件/错误码/schema 的版本声明、向后兼容与废弃窗口；破坏性变更先改契约与注册表再改实现（A1/A6）；OFBiz 服务与 REST 一致性可联动 `ofbiz-contract-check` 技能。
- **审计留痕与人的判断**：风险接受、豁免、签字按 A8 与 [findings-lifecycle.md](findings-lifecycle.md) 的 wontfix/关闭批准要求留痕，不允许只有 AI 身份的豁免。

---

## 7. 每条检查项的统一记录格式

候选发现沿用 [adversarial-refutation.md](adversarial-refutation.md) §2 的发现卡；进入报告前补齐：

```text
排查方法：使用的 grep/命令/阅读路径（可重放）
必需证据：path:line 或 命令 + 关键输出
误报排除：调用方保证 / 框架默认 / 测试覆盖 / 已接受风险
映射条款：A? / C? / MLPS 控制域 / Standards|Spec 轴
初步定级：P0|P1|P2|P3（五档）+ 置信度 high|medium|low
```

没有“必需证据”的条目只能作为线索或 NEEDS-EVIDENCE，不得写成正式发现。

---

**来源与版权说明**：本文件由 SOFBiz engineering-audit 技能本地维护，结构与部分检查口径借鉴并改写自 GitHub `qwert702/skill-engineering-audit`（master 锁定 `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，自述 v2.2.0，README 声明 MIT）中的 `references/audit-dimensions.md` 与 `references/code-quality-checklist.md`。截至融合时该仓库完整 tree 中未见根 `LICENSE` 文件，因此本文采用原创改写而非逐字复制；如后续确认授权或上游补齐 LICENSE，可按 MIT 条款使用其原文。本文件内容服从本技能 [SKILL.md](../SKILL.md) 的证据与对抗复核规则。
