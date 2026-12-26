# 栈级检查细则（Rust / Vue-TS / Java-Groovy / 横切）

## 1. Rust

在环境允许时运行并记录精确输出：

```bash
cargo clippy --all-targets -- -D warnings      # 或按包 -p
cargo fmt --all -- --check
cargo test
cargo audit            # 配置了 cargo-deny 时同时跑 cargo deny check
```

扫描与判定：

- **unwrap / expect / panic**：`rg -n '\.unwrap\(\)|\.expect\(|panic!\(|unreachable!\(|todo!\(|unimplemented!\('`
  - 请求处理、后台任务、解析器、启动路径不得因用户/外部输入 panic；合法不变量必须写清；只给数量不算发现，必须看上下文。
- **吞错**：`let _ =`、`.ok()`、`.ok_or`、`unwrap_or_default()`、空 `Err(_) => {}`。每一处必须是有意的（有日志或文档化降级）；隐藏数据丢失或鉴权失败即 🟡/🔴。
- **配置静默默认**：对密钥、运行模式、限流/阈值用 `unwrap_or` / `unwrap_or_else`；生产默认 mock/debug；缺少 fail-fast 校验。
- **后台任务健壮性**：`tokio::spawn` 错误有日志与上下文；panic 隔离（`catch_unwind` 或 supervisor）；单轮错误不退出循环；设置 `MissedTickBehavior`；有界并发；无无界内存缓存；不跨 `.await` 持锁；阻塞任务（`std::fs`、CPU 密集、同步 DB）移出 async 运行时；有关停/取消路径；重跑幂等；慢轮次可观测（warn/指标）；每租户作用域正确恢复（`spawn` 丢请求上下文）。
- **SQL 与索引**（只读检查；`EXPLAIN (ANALYZE, BUFFERS)` 需授权）：
  - 动态 SQL（`format!` / 字符串插值）注入；值必须绑定 `$1`；标识符走白名单。
  - 热查询/后台查询：大表或分区表顺序扫描；缺分区/时间谓词；函数包裹索引列；不可用索引的谓词；过滤+排序缺联合索引；`ORDER BY` 无索引；深分页 `OFFSET`；无界 `LIMIT`；大表 `COUNT(*)`。
  - **N+1**：在 `for` / `map` / `stream` 中逐行 `query` / `fetch_one` / `fetch_all`；每实体的 latest 子查询放大成本；用 `ANY($1)` / `unnest` 批量；并发上限。
  - 长查询移到后台预计算/队列，请求路径加超时；检查连接池耗尽（长事务、占用连接、`max_connections`）。
  - 多语句写入包事务；缺少租户过滤或作用域错误 = IDOR 风险。
- **其他**：服务代码里的 `println!/eprintln!/dbg!`（应用 `tracing`）；错误响应泄漏 SQL/堆栈/路径；`unsafe` 需有理由与不变量说明。

## 2. Vue / TypeScript

运行（可用时）：`vue-tsc --noEmit`（或项目 type-check 脚本）、ESLint、build。检查 `tsconfig` `strict` 是否开启、`any` / `@ts-ignore` / `@ts-expect-error` 是否大面积压制。

- **类型**：响应类型对齐后端契约；API/store 边界不出现 `any` 逃逸；不用 `as unknown as` 强压不匹配；状态用可辨识联合；错误码映射一致。
- **空值**：区分 `null` / `undefined` / 缺失 / 空；`??` 默认值掩盖真实失败（如 null 计数显示为 0）；可选链隐藏状态缺失；数组/对象访问守卫；表单空值与缺字段区分。
- **重复请求**：轮询无并发保护（in-flight guard）；相同并发请求去重；输入触发 debounce；用 `AbortController` 取消过期请求；避免 watcher/循环/多组件同时挂载造成请求风暴。
- **状态竞态**：过期筛选/路由的异步响应覆盖新状态（序号 token 或 abort）；loading/error 标记竞态；`watch`/`onMounted` 清理定时器、监听、websocket、订阅；切换租户/用户时 store 缓存失效；乐观更新回滚；跨组件共享状态直接改动。
- **安全**：`v-html`、`innerHTML`、URL 参数 → XSS；token 存储（localStorage 暴露面）；路由守卫与后端鉴权一致性；前端权限隐藏不是访问控制；`VITE_*` 环境变量会打进客户端包。
- **静默失败**：空 `catch {}`、`.catch(() => {})`、忽略非 2xx 响应、吞掉错误提示。

## 3. Java / Groovy / 其他栈

- 异常吞没：空 `catch`、只 `printStackTrace` 不记录上下文、捕获后返回成功语义。
- 动态调用与脚本：Groovy 动态属性/方法名拼接、反射调用、字符串拼 SQL（OFBiz `EntityFindOptions`/`EntityCondition` 优先）。
- 事务与一致性：服务方法是否包在同一事务；部分成功是否有补偿/幂等；唯一约束冲突是否被识别并转为业务错误码。
- 契约与错误码：错误码是否走统一注册表与编码规则；`fail(http, code, ...)` 与 HTTP 状态一致；未捕获异常统一兜底且保留上下文。
- 日志：错误日志带模块与操作上下文，不打印密钥/PII；关键业务节点有 info 级审计或结构化日志。
- 依赖与配置：密钥/口令不得出现在被跟踪配置中；本地配置需 `.gitignore` + `.template`；构建产物与生成物策略明确。

## 4. 横切检查

- **死代码**：未用函数/组件/导出/路由/命令/配置键/开关/注释代码；用编译器与 linter 警告 + `rg` 核实；保留的公共 API 需有说明。
- **重复逻辑**：同一业务规则或 SQL/常量复制到模块/层（后端/前端/脚本）；行为已分叉的复制为 P1。
- **注释与实现**：注释描述旧行为、过期限制/单位/范围、无 owner/ticket 的 TODO、被注释的代码；注释应解释「为什么」并与代码一致。
- **日志级别**：`error` 仅用于可行动失败；`warn` 降级/回退/重试；`info` 生命周期与业务里程碑；`debug` 诊断（生产默认不输出）；服务代码禁用 `println!/dbg!`；字段结构化；不含密钥/令牌/口令/PII/原始敏感载荷；热路径避免 info 级刷屏；用户可见错误带上下文但不含堆栈/DB 内部细节；核对日志保留/配置一致。
- **可读性与维护性**：超大文件/职责混杂、魔法数字、生成物入库、命名不一致。

## 5. 依赖、许可证、复杂度与资源泄漏（通用补充线索）

> 本节是跨栈速查，操作型正反例与证据要求见 [generic-quality-performance.md](generic-quality-performance.md)；严重级口径见 [severity-mapping.md](severity-mapping.md)。所有阈值只是人工排查入口，不是自动违规判决。

### 5.1 依赖与漏洞命令矩阵（可用时运行并记录原始输出；不可用记入“无法运行项”）

| 生态 | 命令（按仓库实际包管理器选择） |
|---|---|
| npm | `npm audit --audit-level=high`；`npm outdated`（线索）；未使用依赖用 `depcheck` 但需人工确认真入口/动态引用 |
| pnpm | `pnpm audit --audit-level high`；`pnpm outdated` |
| yarn | `yarn audit`（classic）/ `yarn npm audit`（berry） |
| Rust | `cargo audit`；配置 cargo-deny 时 `cargo deny check` |
| JVM/Gradle | 已配置 OWASP dependency-check 时 `gradlew dependencyCheckAnalyze`；否则只做依赖版本与 lockfile 人工核对 |
| Python | `pip-audit` 或 `safety check`（环境可用时） |

检查点：lockfile 入库（与 `collect_evidence.py` 的 lockfiles 对齐）、dependencies/devDependencies 错位、废弃/停止维护包、为小功能引入巨型依赖、版本范围失控。CVE 必须核对“当前实际解析版本 + 可达利用前置条件 + 暴露面”，不得把 audit 输出条数直接当正式发现。

### 5.2 许可证合规线索

根 `LICENSE` 是否存在；依赖许可证清单（可用 `license-checker` / `cargo license` / `pip-licenses` 时）；GPL/AGPL/LGPL 等传染性许可证与商业分发/SaaS 交付的兼容性只作为线索，需人工/法务确认，审计 Agent 不下法律结论。

### 5.3 复杂度 / 长度阈值（仅人工入口）

圈复杂度 >20、函数 >60 行、嵌套 >3 层、单文件 >400 行、长参数列表/布尔旗标、TODO/FIXME/HACK 聚集——命中后必须阅读上下文，说明可维护性后果或与缺陷的关联；纯风格且无后果者最多 P3（与 [spec-axis-review.md](spec-axis-review.md) 的护栏一致）。

### 5.4 资源泄漏通用清单

文件/流/Response/连接/事务在所有分支（含异常）关闭或回滚；连接池大小与超时；事件监听、定时器、WebSocket/SSE/订阅、`AbortController` 在组件卸载/会话结束时清理；后台任务有界并发、取消与 panic 隔离（与 §1 Rust、§2 Vue 交叉引用，不重复展开）。

### 5.5 API 版本化与兼容性

公开 REST / 错误码 / 事件 schema 的版本声明、向后兼容与废弃策略；破坏性变更先改契约与错误码注册表再改实现（联动 A1/A6 与 `ofbiz-contract-check` 技能）。

---

**来源说明**：本节命令矩阵与阈值线索借鉴并改写自 GitHub `qwert702/skill-engineering-audit`（锁定 commit `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，自述 v2.2.0，README 声明 MIT；该仓库 tree 中暂未见根 LICENSE），并按 SOFBiz 技术栈与本技能证据规则本地化。
