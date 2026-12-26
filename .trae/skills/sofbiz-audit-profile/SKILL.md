---
name: sofbiz-audit-profile
description: SOFBiz/Carpfamily 审计画像，补充 OFBiz、Medusa、直播、M3 拆单、M4 结算与错误码契约要点。Use for SOFBiz/CarpAI/OFBiz/Medusa/live-commerce/M3/M4 audits. Do not use as generic method or code edits.
---

# SOFBiz 工程审计项目画像

本技能是 `engineering-audit` 的**项目薄层画像**，不是独立审计方法论。审计时先遵循用户级全局 `engineering-audit` 技能中的证据规则、双轴审查、对抗复核、schema 校验、修复台账和关闭批准要求；本文件只补充 SOFBiz 仓库的技术地图、高风险热路径、可重放命令和项目约定。

画像只能细化证据位置或加严要求，不能放宽通用技能的证据、Refuter、schema、人工签字和状态关闭规则。若本画像与当前仓库文件、CI 或可重放命令冲突，以当前仓库证据为准，并把过期画像记为文档漂移发现。

## 1. 与 engineering-audit 的分层关系

- **通用核心**：用户级全局 `engineering-audit` 提供 A1–A8/C1–C6、等保映射、Finder/Refuter、报告 schema、证据采集和台账生命周期；其独立源码源另行维护源码级 CI。
- **项目画像**：本技能记录 SOFBiz/Carpfamily 的模块边界、业务风险、契约文件、本机环境和历史教训；仓库内只保留本画像及其 profile 校验脚本。
- **仓库边界**：SOFBiz 仓库不再保存完整 `.trae/skills/engineering-audit/` 副本，避免全局核心与仓库副本漂移；仓库 CI 只校验 `.trae/skills/sofbiz-audit-profile/` 自身的元数据和本地链接。
- 不把项目专属业务规则复制回全局核心；新增 OFBiz/Medusa/直播/M3/M4 规则优先更新本画像或仓库 `docs/audit/`。

下文 `<EA_SKILL_DIR>` 表示本机用户级全局核心目录。CN 版 TRAE 在 Windows 上通常为 `%USERPROFILE%\.trae-cn\skills\engineering-audit`，PowerShell 可先执行 `$env:EA_SKILL_DIR = Join-Path $HOME '.trae-cn\skills\engineering-audit'`；离线复现时以实际安装路径为准。

## 2. 仓库技术地图

| 区域 | 路径 | 审计重点 |
|---|---|---|
| OFBiz ERP 桥 | `plugins/carpai-erp-bridge/api/`、`servicedef/`、`src/main/groovy/`、`entity/`、`smoke/` | REST/服务/Groovy/实体一致性、店铺权限、错误信封、归因、售后、冒烟脚本 |
| Medusa 后端 | `medusa/apps/backend/src/` | 管理端/店铺隔离、订单与结算模块、订阅器、工作流、迁移、API 路由、适配器 |
| Storefront | `medusa/apps/storefront/src/` | 直播页、结账/购物车/订单、SSE/轮询降级、mock 默认值、XSS 与 token 存储 |
| 跨端契约 | `contracts/openapi/`、`contracts/errors/error-codes.md`、`contracts/mappings/`、`contracts/examples/` | OpenAPI、错误码注册表、核心对象映射、示例与实现一致性 |
| 规格与证据 | `.trae/specs/live-commerce-channel/`、`.trae/specs/platform-m3-m7/`、`.trae/specs/platform-m3-b2b/`、`.trae/specs/platform-m3-settlement-b1/` | 验收标准、任务状态、评审/压测/Runbook/交接证据；目录可能随并发工作增减 |
| 审计台账 | `docs/audit/` | 整仓报告、专项台账、修复证据、人工批准记录 |
| CI | `.github/workflows/` | 主 CI、直播安全/API 冒烟、M3/M4 冒烟、SOFBiz 审计画像 CI；通用 engineering-audit 核心 CI 在独立技能源码源 |
| 本地密钥 | `.carpai/local-secrets/`、各 `.env` | 必须被忽略；仓库只保留 `.template` 或 `__ENV__` 占位配置 |

## 3. 首选机械证据命令

在仓库根目录执行；Windows PowerShell 5 不支持 `&&` / `||`，多条命令分开执行或使用 `;` 配合 `$LASTEXITCODE`。

```powershell
# 通用证据采集（使用用户级全局 engineering-audit 核心）
python "<EA_SKILL_DIR>/scripts/collect_evidence.py" --root . --json

# OFBiz/REST/servicedef/Groovy/OpenAPI/错误码/Medusa 路由契约
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --json

# 契约与检查器回归测试
node --test scripts/tests/contracts.test.mjs scripts/tests/contract-checker.test.mjs

# SOFBiz 项目画像 frontmatter 与本地链接校验
python .trae/skills/sofbiz-audit-profile/scripts/validate_profile.py

# 全局 engineering-audit 核心资产、链接和合成 fixture 校验
python "<EA_SKILL_DIR>/scripts/check_skill_assets.py"

# 审计报告 schema 自检
python "<EA_SKILL_DIR>/scripts/validate_audit_report.py" --self-test

# 密钥扫描
python scripts/ci/secret_scan.py
```

若本机 `node` 不在 PATH，使用已安装 Node.js 22+ 的绝对路径调用；不要在可提交的项目文件中固化某一用户目录。需要真实服务、数据库写入、压测、故障注入或 smoke 写操作时，必须先获得用户明确授权；直播/M3/M4 smoke 通常还要求显式环境变量和 `SMOKE_ALLOW_WRITES=1`，且不得内置凭据。

## 4. 契约与错误码硬规则

- 直播 REST 统一前缀为 `/rest/carpai/live`；接口在 `carpai.rest.xml`、`live-services.xml` 和 Groovy 服务之间必须保持服务名、HTTP 方法、路径和错误码一致。
- 错误码唯一事实源是 [error-codes.md](../../../contracts/errors/error-codes.md)。检查器只把 `HTTP | code | ...` 表头加 Markdown 分隔行的正式表识别为注册表，不得从普通“旧码/新码”“序号/编号”表采集。
- `40104`、`40301` 是服务层 `fail()` 业务信封码，属于注册表 §2；§3 是默认不进入业务信封的传输层错误。
- Medusa 路由中的 `res.status(...)` 与业务 `code` 可能跨行；动态状态变量（如 `res.status(status)`）必须进入 `http_alignment_unverified` 人工复核，不能静态判定完全对齐。
- OFBiz `OrderHeader.externalId` 与 `OrderItem.externalId` 列宽仅 varchar(20)。Medusa 长订单/行 ID 必须使用确定性短键 `M/L + sha256 前 19 位`；创建、归因、重试和对账必须同口径。
- Medusa 调 OFBiz REST 需带 `Accept-Language`，否则空 locale 可能导致登录或标签资源异常；服务账号配置不得写入仓库。

## 5. 直播电商高风险热路径

- 直播间归属 `ProductStore`，保留一店一直播间唯一约束，同时数据模型允许未来一店多间。
- 所有直播写入口必须做店铺归属和资源归属校验；仅店铺管理员或对应主体用户可写，禁止跨店越权。
- 观众身份优先取 `guestToken` / `partyId`，忽略客户端传入的 `liveMessageId` 或 `roleTypeId=ROBOT`，防止代理覆盖身份、伪造机器人绕过限流和审核。
- 限流桶应按真实观众/主体隔离；管理端代理必须有店铺映射和资源级 session 校验，异常路径 fail-closed。
- 消息审核、 moderation 留痕、SSE 断线补拉、游标/序列号和重复消息处理需要对抗性证据。
- AI/虚拟主播生成内容必须显式标识，满足生成合成内容标识要求；Live2D 模型和商用资产许可需单独核对。
- 直播归因复用现有 `OrderHeader` / `OrderAttribute` 链路，不新增直播订单表；`order.placed` 订阅器与管理端 retry 必须共用同一归因桥接逻辑和终态查询。

## 6. M3 多店拆单与 M4 结算/售后高风险点

- M3 多店铺拆单必须验证店铺解析、整数最小货币单位分摊、`order_store_split` 持久化、按店铺创建 OFBiz 订单、对账和售后路由。
- 金额计算禁止浮点分摊；尾差、退款、退货和售后状态回传要有确定口径与幂等键。
- M4 结算单、对账单、迁移和快照文件需核对 migration 幂等、可回滚、金额字段精度、店铺/租户隔离和状态机合法性。
- 并发双创建、重复下单、重复归因、重复结算必须在真实数据库双事务或等价并发环境验证；串行测试加唯一索引不能替代竞态证据。
- 售后遵循“Medusa 登记申请 → OFBiz Return/Claim 执行 → 状态回传”的边界；跨系统部分成功要有重试、对账或人工补偿记录。
- 日对账差异为 0 的证明应使用隔离、可重复执行的合成数据集；不得直接承诺历史脏数据为 0。

## 7. OFBiz/Groovy/数据库约束

- OFBiz `StatusType.statusTypeId`、`EnumerationType.enumTypeId` 主键列宽约 20，自定义类型 ID 必须精简并同步 seed/demo 数据。
- Groovy 中 `GenericEntity` 只有 `set(name, value)`，不要使用不存在的 `setLong` / `setBigDecimal` / `setInteger` / `setTimestamp`。
- `EntityQuery.where(Object...)` 仅支持成对参数；`IN`、OR、组合条件需用 `EntityCondition.makeCondition` 构造。
- `contactMechId` 等 ID 统一从对应序列取号，避免多个实体序列都从相近初始值开始造成主键冲突。
- 配置使用 `__ENV__` 占位符从环境注入；修改 `carpai-bridge.properties` 后，本地 OFBiz 运行时还需同步到 `build/resources/main` 副本，或重新构建/重启。
- Groovy 服务返回响应时显式写 UTF-8 字节流并设置固定长度/正确流模式，避免对端收到空体或解析失败。
- 演示数据使用独立 ext reader，不混入生产 seed；本地 PostgreSQL/Redis 端口和库名以当前运行环境为准。

## 8. Medusa 结账与异步桥接注意事项

完整结账链路通常包括：取 region/country → 创建 cart → 商品 metadata 映射 OFBiz 产品 → 添加直播/普通行 → 设置 email 与地址 → 选择 shipping method → 创建 payment collection/session（如 `pp_system_default`）→ complete cart。

`order.placed` 订阅器异步执行 OFBiz 订单创建与归因。自动化测试必须等待 `live_order_attribution` 或等价归因状态进入终态后，再还原商品 `metadata.ofbiz_product_id`，否则桥接可能映射不到商品。

## 9. 安全与等保补充

- 被跟踪的 `framework/security/config/security.properties` 等配置不得包含真实口令、JWT、服务 token 或私钥；本地密钥仅放 `.carpai/local-secrets/` 或未跟踪 `.env`。
- 等保 S3 脱敏视图只输出必要脱敏字段，并仅授权只读角色；人工批准、签字和豁免必须有具名责任人，AI 不得代签。
- 审计日志、审核记录、权限变更和资金/订单状态变更应保留主体、时间、来源、对象、结果和 trace 关联；日志不得输出密钥、token、完整支付数据或不必要 PII。
- 安全冒烟和 API 冒烟脚本不得内置凭据；CI 使用 GitHub Secrets，本地运行使用显式环境变量。
- 根目录 `*.log` 多为本地运行产物，默认未跟踪；可作为临时证据摘要，但不应提交，也不能替代可重放脚本或 CI 运行记录。

## 10. Windows / 本机运行约定

- Shell 为 PowerShell 5：使用 `;` 分隔命令，用 `$LASTEXITCODE` 判断退出码；不要使用 bash 的 `&&`、`||`、`mkdir -p`、`rm -rf`、`grep -r`。
- Python 命令优先 `python`，失败时尝试 `py` 或 `python3`。
- 仓库 `.git/hooks/pre-push` 可能执行 Gradle `checkstyleMain checkstyleTest codenarcMain codenarcTest`，需要 `JAVA_HOME` 和 `java` 在 PATH；hook 失败时不得使用 `--no-verify` 绕过，应修复环境或报告阻塞。
- 本机常见开发端口：OFBiz `8089`、Medusa `9000`、Storefront `8123`、PostgreSQL `5432`、Redis `6379`；并发会话可能启动/停止服务，审计时以实际端口和进程证据为准。
- Gradle 构建可能需要 `--init-script tools/aliyun-mirror.gradle`，并按仓库既有约定排除 npmInstall/nodeSetup/前端构建等任务；除非用户要求完整构建，否则优先运行与变更模块直接相关的测试和静态门禁。

## 11. 报告与台账约定

- SOFBiz 审计报告默认写入 `docs/audit/YYYY-MM-DD-sofbiz-<scope>.md`，机器报告使用同名 `.json`；修复台账使用 `docs/audit/findings-ledger-<scope>.md`。
- 既有整仓报告：`docs/audit/2026-12-25-sofbiz.md`；契约检查器专项台账：`docs/audit/findings-ledger-contract-check-tooling.md`。
- 本地命令输出只能证明本机验证；GitHub Actions 远端运行号、URL 和结论应在 CI 完成后补入报告或台账。
- `fixed_pending_verify` 不得由 AI 自行改成 `closed`；关闭需远端 CI 证据、具名独立复核或人工批准。
- 上线放行类审计需核对最新 Runbook、交接文档、外部依赖和签字状态；真实 MCP、小程序、商用 Live2D/RTC、外部安全测评或人工签字属于外部依赖，不应误报为普通代码缺陷，也不能由代码测试替代。
