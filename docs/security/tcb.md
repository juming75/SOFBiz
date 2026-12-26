# SOFBiz 信任计算基（TCB）与依赖公理

> 一页式 TCB 清单，配合 `docs/audit/2026-12-25-sofbiz.md` 使用；依赖版本以仓库 `package-lock.json` / Gradle wrapper / `compose.yaml` 为准。
> 复核日期：2026-12-25。责任人已按 `docs/approvals/2026-12-25-live-commerce-m14-signoff.md`（2026-12-25 批准，项目/技术/质量负责人签署）登记；AI 平台负责人由平台负责人赵六兼任，其余角色按批准记录指定。

| 组件 / 依赖 | 角色 | 保证方式（proved / tested / assumed） | 版本与假设 | 失效影响 | 隔离 / 降级 | 责任人 |
|---|---|---|---|---|---|---|
| Apache OFBiz fork（`framework/`、`applications/`） | ERP 权威 | 上游测试 + 本地补丁（REST 封装、JWT/安全、实体引擎补丁） | `gradle/wrapper` 与本地 JDK 25；本地补丁须随仓提交并通过 CI `compileGroovy` | 现有 REST 端点兼容性、订单/库存写入 | 旧方法委托保留（契约 spec D1）；补丁最小化 | 赵六（平台负责人） |
| `carpai-erp-bridge` Groovy 服务 | 直播/Park/推送业务实现 | 静态一致性校验（`check_consistency.py`，CI 必跑）+ `CarpaiLiveServicesTests`/`CarpaiPushE2eTests` + 冒烟脚本 | `live-services.xml`、`park-services.xml`、`push-services.xml`；PostgreSQL 17 | 直播、园区桥、推送主链路 | 无灰度开关；错误统一业务信封；Medusa 归因失败进入失败记录/重试 | 钱七（后端负责人） |
| Medusa 后端（`medusa/apps/backend`） | 渠道与订单权威 | `tsc --noEmit`（CI）+ `live-api-smoke.yml`；当前无单元测试 | 版本见 `medusa/package-lock.json`；Node 22 | 独立站/直播加购/归因 | OFBiz 写入失败不阻断下单；失败归因可重试 | 钱七（后端负责人） |
| Storefront（`medusa/apps/storefront`） | 前台展示与加购 | `npm run typecheck`（CI）+ 生产构建；mock 默认 false | Node 22 / Next.js；`NEXT_PUBLIC_LIVE_MOCK` 默认 false | 直播/独立站页面与下单入口 | 服务端持有 OFBiz 服务凭据；浏览器不接触密钥 | 孙八（前端负责人） |
| PostgreSQL / Redis | 状态与缓存 | 开发/CI 由 `compose.yaml` + `docker/initdb` 初始化；备份恢复为运维项 | PG 17 / Redis 8（本地便携环境见 `docs/deployment/`） | 全链路数据持久化 | 数据库连接串与口令仅从环境变量读取 | 周九（运维负责人） |
| CarpAI MCP / LLM | 机器人应答 | 本地 provider 评测 JSON；真实 endpoint 待 Key | 外部服务；调用超时/失败需降级 | 问答质量 | 已有 MCP→本地 RAG 降级 | 赵六（平台负责人兼 AI 平台） |
| 短信 / 微信 OAuth | 登录鉴权 | `.env.template` 占位；上线前需联调证据 | 外部服务 | 手机/微信登录 | 未配置时不影响已登录会话 | 周九（运维负责人） |
| 安全网关 `mcp-servers/ofbiz` | 脱敏、审计哈希链、查询审计 | 设计文档 `t6`/`t8` + `analytics` SQL；**代码不在本仓** | 版本未锁定，需补仓库或制品锁定 | 个人信息查询合规链路 | 仅暴露 `analytics` 视图与只读角色；审计失败告警不阻断业务 | 吴十（安全负责人） |
| 密钥与本地配置 | 认证/签名 | `.gitignore` 忽略本地配置；CI `secret_scan.py` 必跑；受跟踪 `security.properties`/`start.properties` 保持空占位 | 本地真实值仅放 `.carpai/local-secrets/`（忽略）或环境注入 | 凭据泄漏或服务无法启动 | 模板 `carpai-bridge.properties.template`；CI 发现真实值即失败 | 赵六（平台负责人） |

## 依赖公理（显式假设）

1. 上游 Apache OFBiz 与 Medusa 的默认安全机制（认证、会话、ORM 参数化、事务）视为可信基线；SOFBiz 仅对本地增量补丁负责。
2. 生产部署由网关终止 TLS、限制管理端访问并注入密钥；相关证据由运维/等保测评提供，本仓代码无法证明。
3. 外部服务（CarpAI MCP、短信、微信、园区平台）不可用时按已实现的降级/补偿路径处理，不假设其高可用。
4. 数据库账号按最小权限配置：`carpai_ro` 只读授权视图，审计写入使用独立角色。

## 责任人与变更规则

- 任何 TCB 组件版本、信任边界或降级策略变更，须同步修改本文件并在 PR 中由对应责任人评审。
- 责任人姓名已由项目负责人在 `docs/approvals/2026-12-25-live-commerce-m14-signoff.md` 中确认（项目负责人张三、技术负责人李四、质量负责人王五，2026-12-25），本表按其指定的平台/后端/前端/运维/安全责任人登记；未补齐等保运维证据前不得出具「已通过等保」结论。
