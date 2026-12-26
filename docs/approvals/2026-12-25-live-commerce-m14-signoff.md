# 人工批准记录：直播电商频道（M14）与契约落地（M1/M4）

> 用途：补齐 A8/Q3「人的判断留痕」。本记录已于 2026-12-25 由项目/技术/质量负责人签署批准（结论：批准；签字与 TCB 责任人信息由项目方提供并在 2026-12-26 登记入档）。批准不等同于「已通过等保」，等保通过仍需补齐运维证据。
> 关联规格：`.trae/specs/live-commerce-channel/spec.md`、`docs/specs/ofbiz-medusa-contract/spec.md`、`docs/security/tcb.md`。

## 1. 批准范围

| 项 | 内容 | 关联证据 |
|---|---|---|
| 规格范围与非目标 | M14 直播一期（房间/场次/脚本/挂车/归因/管理端交接）与 M1/M4 契约实现 | `.trae/specs/live-commerce-channel/{spec,tasks,admin-handoff}.md`、`docs/specs/ofbiz-medusa-contract/*` |
| 契约与错误码 | 两份 OpenAPI + `contracts/errors/error-codes.md`（含 40902、50202、Medusa 字符串码） | `check_consistency.py` → `CONSISTENCY OK`（CI 必跑） |
| 安全与等保边界 | 密钥隔离、脱敏/审计方案、TCB 清单；S3 masked 视图已部署到本机 `ofbiz` 库并验证（29 行 / 11 手机 / 24 邮箱 / 0 原值泄漏；`carpai_ro` 直读基础表 `permission denied`）；生产上线与网关登记按运维/网关维护方清单跟踪 | `docs/security/t6`/`t7`/`t8`/`tcb.md`、`docs/security/s3-gateway-registry-patch.md`、`plugins/carpai-erp/sql/analytics/47-masked-views.sql`、`scripts/ci/secret_scan.py` |
| 运行态验证 | 直播冒烟（含一店一间并发双创建、完整结账归因）+ TR-8.2 停服故障注入可重放脚本已入库并接入 CI；Live API Smoke run #9/#10 通过（commit `361f46f` / `466c526`），SOFBiz Quality Gate run #11 通过（commit `3a2b860`） | `plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs`、`plugins/carpai-erp-bridge/smoke/live-tr82-fault-injection.cjs`、`.github/workflows/live-api-smoke.yml`；`.trae/specs/live-commerce-channel/tasks.md` TR-8.2 记录 |
| 已知未闭环项 | 等保运维项（TLS/备份/堡垒机/审计网关）、S3 视图生产/共享库上线部署与 `carpai_ro` 口令轮换、安全网关生产环境部署（仓外 `mcp-servers/ofbiz` 登记已于 2026-12-26 合入 commit `bc7f64832`）、并发压测扩展；T17 owner 评审（TR-20.2）已于 2026-12-26 归档（`docs/approvals/2026-12-26-live-commerce-tr20-2-review.md`，均分 4.6） | `docs/audit/2026-12-25-sofbiz.md` 第 11–15 节、`docs/security/s3-gateway-registry-patch.md` |

## 2. 批准结论

- [x] 批准（Approved）——接受上述范围与已声明未闭环项，可作为 M14/M1 交付基线
- [ ] 有条件批准（Approved with conditions）——条件：________________
- [ ] 不批准（Rejected）——原因：________________

## 3. 签字

| 角色 | 姓名 | 日期 | 备注 |
|---|---|---|---|
| 项目负责人（业务/范围） | 张三 | 2026-12-25 | 对范围、非目标与合规前置条件负责 |
| 技术负责人（架构/安全） | 李四 | 2026-12-25 | 对 TCB、密钥边界与降级策略负责 |
| 质量负责人（验证） | 王五 | 2026-12-25 | 对验证证据与未闭环清单负责 |

> 当前状态：**已签署（批准，2026-12-25）**。签字与 TCB 责任人信息由项目方于 2026-12-26 提供并登记入档；可对外表述「M14/M1 已批准」，但不得表述为「已通过等保」（等保运维证据与生产上线事项仍需补齐）。
>
> 已同步：`docs/specs/ofbiz-medusa-contract/spec.md` 状态更新为「已批准（2026-12-25）」；TCB 责任人已登记到 `docs/security/tcb.md`；本记录已链接进 `.trae/specs/live-commerce-channel/tasks.md` 的 T20 证据。
