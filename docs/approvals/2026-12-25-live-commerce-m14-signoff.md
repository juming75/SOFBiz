# 人工批准记录：直播电商频道（M14）与契约落地（M1/M4）

> 用途：补齐 A8/Q3「人的判断留痕」。批准前状态为「待批准」，不得作为对外发布或等保通过结论。
> 关联规格：`.trae/specs/live-commerce-channel/spec.md`、`docs/specs/ofbiz-medusa-contract/spec.md`、`docs/security/tcb.md`。

## 1. 批准范围

| 项 | 内容 | 关联证据 |
|---|---|---|
| 规格范围与非目标 | M14 直播一期（房间/场次/脚本/挂车/归因/管理端交接）与 M1/M4 契约实现 | `.trae/specs/live-commerce-channel/{spec,tasks,admin-handoff}.md`、`docs/specs/ofbiz-medusa-contract/*` |
| 契约与错误码 | 两份 OpenAPI + `contracts/errors/error-codes.md`（含 40902、50202、Medusa 字符串码） | `check_consistency.py` → `CONSISTENCY OK`（CI 必跑） |
| 安全与等保边界 | 密钥隔离、脱敏/审计方案、TCB 清单；S3 masked 视图 SQL 已事务内验证（29 行 / 11 手机 / 24 邮箱 / 0 原值泄漏）；运维项按「需运维证据」单列 | `docs/security/t6`/`t7`/`t8`/`tcb.md`、`plugins/carpai-erp/sql/analytics/47-masked-views.sql`、`scripts/ci/secret_scan.py` |
| 运行态验证 | 直播冒烟（含一店一间并发双创建、完整结账归因）+ TR-8.2 停服故障注入可重放脚本已入库并接入 CI；Live API Smoke run #9/#10 通过（commit `361f46f` / `466c526`），SOFBiz Quality Gate run #11 通过（commit `3a2b860`） | `plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs`、`plugins/carpai-erp-bridge/smoke/live-tr82-fault-injection.cjs`、`.github/workflows/live-api-smoke.yml`；`.trae/specs/live-commerce-channel/tasks.md` TR-8.2 记录 |
| 已知未闭环项 | 人工签字与 TCB 责任人待指定；等保运维项（TLS/备份/堡垒机/审计网关、S3 视图上线部署与网关登记）、`mcp-servers/ofbiz` 仓外代码、并发压测扩展、T17 owner 评审细则 | `docs/audit/2026-12-25-sofbiz.md` 第 11–15 节 |

## 2. 批准结论

- [ ] 批准（Approved）——接受上述范围与已声明未闭环项，可作为 M14/M1 交付基线
- [ ] 有条件批准（Approved with conditions）——条件：________________
- [ ] 不批准（Rejected）——原因：________________

## 3. 签字

| 角色 | 姓名 | 日期 | 备注 |
|---|---|---|---|
| 项目负责人（业务/范围） | 待填写 | 待填写 | 对范围、非目标与合规前置条件负责 |
| 技术负责人（架构/安全） | 待填写 | 待填写 | 对 TCB、密钥边界与降级策略负责 |
| 质量负责人（验证） | 待填写 | 待填写 | 对验证证据与未闭环清单负责 |

> 当前状态：**待签署**。签字前不得对外宣称「已批准」或「已通过等保」；`docs/specs/ofbiz-medusa-contract/spec.md` 已如实标注「已实现（待人工批准）」。
>
> 签字完成后：将本记录结论勾选为批准，同步更新 `docs/specs/ofbiz-medusa-contract/spec.md` 状态字段，并把本记录链接进 `.trae/specs/live-commerce-channel/tasks.md` 的 T20 证据。
