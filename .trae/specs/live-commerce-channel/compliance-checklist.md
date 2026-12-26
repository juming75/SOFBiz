# M14 直播频道合规清单与资质拦截（T26）

> 配套规格：[spec.md](./spec.md) · 任务：[tasks.md](./tasks.md) T26
> 适用对象：SOFBiz 虚拟直播第二形态（`/live` 广场、直播间、小黄车、弹幕、机器人/数字人、管理端运营台）
> 编制日期：2026-12-25 · 复核节奏：每个大版本上线前 + 法规更新时复核

---

## 1. 适用依据

| 依据 | 关键要求 |
|---|---|
| 《人工智能生成合成内容标识办法》（2025-09-01 施行）及配套强制性国标 | AI 生成内容须显式标识（用户可见）与隐式标识（元数据/日志可追溯）；不得删除、篡改、伪造标识 |
| 《广告法》《价格法》《明码标价和禁止价格欺诈规定》 | 不得使用极限词/虚假宣传；"原价"须真实有依据，直播专享价不得虚构原价 |
| 《电子商务法》《网络直播营销管理办法（试行）》 | 平台/商家主体与资质公示；交易信息与直播内容留存不少于三年；违规内容可处置、可追溯 |
| 《网络安全法》《个人信息保护法》 | 最小化收集个人信息；匿名观众用临时标识；敏感信息脱敏与访问控制 |

---

## 2. 合规矩阵（TR-26.1：每项有系统落点、状态与责任人）

> 状态口径：`已实现` = 代码/字段/校验已落地并有验收证据；`待办` = 已分派到后续任务；`运营制度` = 需运营/法务按 SOP 执行。

| 编号 | 合规要求 | 系统落点（代码/字段/页面） | 状态 | 责任人 |
|---|---|---|---|---|
| C-01 | AI 生成内容**显式标识**：直播画面、机器人消息、回复文案均需让用户感知"AI 生成" | 前台 `AiBadge`（房间头/舞台/弹幕机器人气泡）；`CarpaiLiveRobotConfig.aiLabelText`（默认"本直播间由 AI 虚拟主播提供讲解"）；机器人回复统一追加 `LIVE_ROBOT_AI_SUFFIX`（"（本回复由 AI 虚拟主播生成）"）；`CarpaiLiveMessage.filteredFlag=Y` 标识 AI/过滤消息；管理端弹幕审核显示「AI/过滤」徽标 | 已实现 | 前端（T08）+ 机器人（T10） |
| C-02 | AI 生成内容**隐式标识**：元数据/日志可追溯到生成主体、模型、时间 | 消息表 `aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs`（T45/R-04）+ `roleTypeId=ROBOT` + `filteredFlag=Y` + `CarpaiLiveRobotConfig.robotConfigId/agentId/modelName`；机器人回复、cue 主动讲解、ROBOT 角色消息落库时写入 provider/model/耗时，并在消息接口返回；服务端日志保留 provider/degraded/latencyMs | 已实现（T45/R-04） | 机器人（T10）+ 后端（T45） |
| C-03 | 弹幕/内容**审核与处置**：先审后显或敏感词拦截，人工处置留痕 | `CarpaiLiveRoom.moderationMode`（`PRE_MODERATE` 先审后显 / `AUTO_VISIBLE` 敏感词拦截）；`CarpaiLiveRobotConfig.moderationWords`；`CarpaiLiveMessage.auditStatusId`（PENDING/VISIBLE/BLOCKED）；`carpaiLiveModerateMessage`（POST `/live/messages/{id}/moderate`）写入 `auditedByUserLogin` + `auditedDate`；管理端「弹幕审核」页签筛选/通过/拦截 | 已实现（T11/T21） | 后端（T11）+ 管理端（T17/T21） |
| C-04 | **话术合规**：讲解脚本/机器人回复不得含极限词、虚假宣传 | 机器人回复与 cue 播报经 `filterLiveModeration` 过滤 `moderationWords`；管理端 cue 编辑校验与草稿/就绪状态；开播前脚本人工复核 | 已实现 + 运营制度（开播前脚本审核 SOP） | 运营负责人（制度）+ 后端（过滤） |
| C-05 | **审计留存**：直播互动、审核动作、发券、订单归因可导出，留存不少于三年 | 数据表：`carpai_live_message`（含审核人/时间）、`carpai_live_coupon_grant`、`carpai_live_script`/`carpai_live_product`、`OrderAttribute` 直播归因；管理端数据看板 CSV 导出（弹幕审计/发券记录/订单归因）；留存周期 ≥3 年、每日全量备份+WAL PITR、月度 CSV 归档、季度恢复演练与归档校验见 [runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md) §9 | 已实现（T30 补齐 R-06 留存/备份策略；归档自动化待平台运维落地） | 运维/平台（T30） |
| C-06 | **类目资质与开播阻断**：受限类目无有效资质不得开播/挂车 | `CarpaiLiveRoom.categoryRiskLevel`（NORMAL/RESTRICTED）、`qualificationStatusId`（QUAL_PENDING/QUAL_APPROVED/QUAL_REJECTED）、`qualificationRef`；`carpaiLiveStartSession` 与 `carpaiLiveAddProduct` 经 `checkQualificationGuard` 拦截，返回 `422/42214`；管理端「直播间设置」可维护风险等级/资质状态/资质引用，并在未通过时显示拦截提示；错误码登记 `42214` | 已实现（T26，本次） | 后端（T26）+ 管理端（T21） |
| C-07 | **直播价真实**：直播专享价不得高于原价，禁止虚构原价 | `checkLivePriceGuard`（`carpaiLiveAddProduct`/`carpaiLiveUpdateProduct`）：`livePrice >= 0` 且不得高于 `ProductPrice.DEFAULT_PRICE`，违反返回 `400/40002`；加购/下单校验 `carpaiLiveValidateCheckout` 复核直播价窗口与配额 | 已实现（T9） | 后端（T9） |
| C-08 | **未成年人/隐私**：最小化收集、匿名可用、防骚扰 | 观众匿名 `guestToken`（本地随机标识，不强制手机号）；弹幕限流（观众 5 条/10 秒、场次 100 条/10 秒，`42901`）；消息长度上限 500；T45/R-07：弹幕落库/返回对手机号（`138****5678`）与 18 位身份证（`1101**********1234`）掩码，前台直播间展示未成年人保护与个人信息提示 | 已实现（T45/R-07） | 后端（T11/T45）+ 运营 |
| C-09 | **回放留存**：直播回放/录制可追溯 | `CarpaiLiveSession.recordingUrl/replayContentId/recordingStatusId/recordingHash/recordingUpdatedDate`；T45/R-05：`POST /live/sessions/{id}/replay` 回写回放元数据（仅已结束场次、URL/哈希校验）、`GET /live/sessions/{id}/stream-health` 流健康监控、storefront `/live/{id}/replay` 回放页与直播间「观看回放」入口；RTC 推流/录制与对象存储生命周期仍待 T29 外部资源 | 部分实现（代码侧完成 T45/R-05；RTC 推流录制待 T29） | 视频/流媒体（T29）+ 后端（T45） |
| C-10 | **主体与售后清晰**：直播间归属店铺，交易/售后/发票由对应主体承担 | `CarpaiLiveRoom.storeId` 唯一约束（一店一间）；`CarpaiLiveSession.storeId` 冗余；订单归因写 `OrderAttribute(LIVE_SESSION_ID/LIVE_ROOM_ID/LIVE_ANCHOR_TYPE)`；直播广场/直播间页面明示归属店铺 | 已实现（T1/T8/T17） | 后端（M14）+ 前端（T08） |
| C-11 | **应急处置**：违规内容/事故可快速关播并留痕 | `carpaiLiveEndSession`（场次 ENDED、房间回 READY）；管理端开播/关播按钮；弹幕 `BLOCK` 审核留痕；房间 `LR_DISABLED` 暂停入口；应急关播/依赖故障降级/事故记录流程见 [runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md) §8 | 已实现（T30 补齐 runbook 应急流程） | 运维（T30）+ 运营 |
| C-12 | **价格/库存真实**：观众看到的直播价与库存配额即下单约束 | `carpaiLiveValidateCheckout` 校验场次 `LS_LIVE`、小黄车未下架、配额余量、直播价窗口（`42211/42212/42213`）；Medusa 加购前调用并透传 | 已实现（T9） | 后端（T9）+ Medusa 适配器 |

---

## 3. 开发整改项与分派

| 编号 | 整改内容 | 分派任务 | 状态 |
|---|---|---|---|
| R-01 | 消息审核动作补审核人/审核时间字段与服务（`auditedByUserLogin/auditedDate`） | T11 | 已完成（2026-12-25） |
| R-02 | 管理端补齐弹幕审核处置页签、直播间审核模式与资质设置 | T21 | 已完成（2026-12-25） |
| R-03 | 直播间增加类目风险等级/资质状态/资质引用字段；受限类目未通过资质时开播/挂车拦截（`42214`） | T26（本次） | 已完成（2026-12-25） |
| R-04 | AI 隐式标识补齐：消息表增加 `aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs`，机器人回复/cue/ROBOT 消息落库时写入 provider/model/耗时并返回 | T10 | 已完成（2026-12-26，T45；Groovy 8/8 + 合规冒烟 12/12） |
| R-05 | 回放录制留存：`recordingUrl/replayContentId/recordingHash` 回写、回放页、流健康监控；RTC 推流录制与对象存储生命周期 | T29 | 代码侧已完成（2026-12-26，T45）；RTC 推流/录制仍待 T29 外部 RTC 资源（不伪造完成） |
| R-06 | 审计留存周期与备份策略、应急关播/对账 runbook | T30 | 已完成（2026-12-26，[runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md) §7/§8/§9） |
| R-07 | 个人信息脱敏（弹幕落库/返回手机号与身份证掩码）与未成年人保护提示文案 | T11 / 运营 | 已完成（2026-12-26，T45；前台提示 + 合规冒烟 12/12） |

---

## 4. 运营制度清单（需运营/法务按 SOP 执行并留痕）

1. **资质审核 SOP**：受限类目（食品、医疗器械、化妆品、特种设备等）建间时须在管理端「直播间设置」登记 `categoryRiskLevel=RESTRICTED` 与 `qualificationRef`（许可证号/附件链接/审核单号）；由合规负责人核验后把 `qualificationStatusId` 置为 `QUAL_APPROVED`；驳回置 `QUAL_REJECTED` 并通知商家。未通过时系统自动拦截开播与挂车（`422/42214`）。
2. **开播前脚本审核**：运营在「讲解脚本」页签完成 cue 编排并复核话术（无极限词、无虚假承诺、价格与商品卡一致）后，将 cue 状态置为「就绪」方可开播。
3. **AI 标识巡检**：每周抽查直播间画面 AI 徽标、机器人消息标识与回复后缀是否展示；不得隐藏或删除标识。
4. **弹幕审核值守**：`PRE_MODERATE` 房间开播期间安排值守，管理端「弹幕审核」页签处理待审消息；违规内容拦截并保留审核留痕。
5. **违规处置与应急关播**：发现违规话术/商品/弹幕时，管理端立即「关播」→ 下架小黄车商品 → 保存弹幕审计 CSV 留档 → 按事故流程上报。
6. **留存与导出**：每场结束后在「直播数据看板」导出弹幕审计/发券记录/订单归因 CSV 归档；数据库备份保留周期按 C-05 要求执行。

---

## 5. 验收用例（TR-26.2 受限类目拦截）

脚本：`%TEMP%\t26-compliance-flow.mjs`（2026-12-25，真实 OFBiz 8089 + PostgreSQL 运行，12/12 PASS，临时数据已清理）：

| # | 用例 | 期望 | 结果 |
|---|---|---|---|
| 1 | 建间 `categoryRiskLevel=HIGH` | `400/40002` 参数非法 | PASS |
| 2 | 建间 `qualificationStatusId=QUAL_UNKNOWN` | `400/40002` 参数非法 | PASS |
| 3 | 建间 `RESTRICTED + QUAL_PENDING`（带 `qualificationRef`） | `201`，响应回显三个合规字段 | PASS |
| 4 | 未通过资质时挂车 `POST /live/sessions/{id}/products` | `422/42214` 拦截 | PASS |
| 5 | 未通过资质时开播 `POST /live/sessions/{id}/start` | `422/42214` 拦截 | PASS |
| 6 | `PATCH /live/rooms/{id}` 置 `QUAL_APPROVED` + 资质编号 | `200` 资质字段更新 | PASS |
| 7 | 资质通过后挂车 | `201` 放行 | PASS |
| 8 | 资质通过后开播 | `200` 场次 `LS_LIVE` | PASS |
| 9 | 关播 | `200` 场次 `LS_ENDED` | PASS |
| 10 | 资质置 `QUAL_REJECTED` 后再次开播 | `422/42214` 拦截 | PASS |

> 普通类目（`categoryRiskLevel=NORMAL`，默认）不受资质拦截影响：演示房间 `LIVE-ROOM-9000` 与冒烟脚本流程保持可用。

---

## 6. T45 合规整改验收（R-04 / R-05 / R-07）

脚本：[live-compliance-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-compliance-smoke.cjs)（2026-12-26，真实 OFBiz 8089 + storefront 8123 + PostgreSQL，12/12 PASS；测试消息与临时场次已清理，演示场次仍 32 条、演示房间 1 个场次、无明文 PII 残留）。

| # | 用例 | 期望 | 结果 |
|---|---|---|---|
| 1 | `POST /live/sessions/LIVE-SES-9001/robot/reply`（provider=local） | 200 且返回 `replyMessageId` | PASS |
| 2 | 消息列表按 `liveMessageId` 查询机器人回复 | `aiGeneratedFlag=Y`、`aiProvider=local`、`aiModel` 非空、`aiLatencyMs>=0` | PASS（`carpai-live-agent`，128ms） |
| 3 | 观众发送含手机号/身份证弹幕 | 201 且内容为 `138****5678` / `1101**********1234`，无明文 | PASS |
| 4 | 创建临时场次（LIVE-ROOM-9000） | 201 | PASS |
| 5 | 未结束场次回写回放 | 400/40002 拒绝 | PASS |
| 6 | 关播临时场次 | 200，`LS_ENDED` | PASS |
| 7 | 非法 `recordingUrl=javascript:` | 400/40002 拒绝 | PASS |
| 8 | 已结束场次回写 `recordingUrl/replayContentId/recordingHash` | 200，`recordingStatusId=REC_READY`，哈希落库 | PASS |
| 9 | `GET /stream-health`（已结束且有回放） | 200，`HEALTH_OK`，`degradedFlags=[]` | PASS |
| 10 | 匿名访问 `GET /stream-health` | 401 | PASS |
| 11 | 直播间 SSR HTML | 含「未成年人请在监护人陪同下观看」 | PASS |
| 12 | 回放页 `/live/LIVE-SES-9001/replay` | 200，含「直播回放」「留存不少于 3 年」及视频/空态标记 | PASS |

> 说明：R-05 的「RTC 推流、云端录制与对象存储 3 年生命周期」依赖 T29 外部 RTC 资源/预算与小程序 `live-player` 资质，当前仅完成代码侧回写/回放页/健康监控；外部接入后按 `external-dependencies-handoff.md` 回填录制链路证据，不得表述为 RTC 录制已上线。
