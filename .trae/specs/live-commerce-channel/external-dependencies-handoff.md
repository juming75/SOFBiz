# M14 直播频道外部依赖项交接包（T10 / T23 / T24 / T25 / T28 / T29 / R-04 / R-05）

- 日期：2026-12-26
- 用途：直播频道核心链路（T1–T22、T26、T27、T30）已交付并通过安全/压测/独立评审；本文件汇总**因外部资源阻塞**而无法在仓库内闭环的任务，给出注入步骤、验收口径、降级方案与责任分工，解除阻塞后可直接复跑并回填 [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/tasks.md)。
- 关联文档：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/spec.md) · [admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) · [runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md) · [compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md) · [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md)

## 0. 阻塞总览

| 任务/项 | 阻塞类型 | 需外部提供 | 仓库内已就绪 | 解除后验收 |
|---|---|---|---|---|
| T10 真实 MCP 联调 | 凭证 | `CARPAI_MCP_ENDPOINT`、`CARPAI_MCP_API_KEY`（可选 `CARPAI_MCP_TOOL`） | 编排服务、mock MCP 协议联调、本地降级、26 条 cases | 26 cases 对 MCP provider 复跑 + 记录 provider/latency |
| TR-10.3 人工评分 | 人力 | ≥5 名评审对 26 条问答按 1-5 分打分 | `live-agent-cases.json` 维度、评分表模板（本文 §1.3） | 平均分 ≥4 且评分表归档 |
| R-04 AI 隐式标识 | 已完成（T45，2026-12-26） | 不再阻塞；仅保留外部模型元数据映射（MCP provider/model 名称随真实接入回填） | `CarpaiLiveMessage.aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs` 已落库并返回 | Groovy 8/8 + 合规冒烟 12/12 已通过 |
| T23 小程序一期 | 仓库/主体 | T09 小程序仓库路径、主体 AppID、登录态方案 | 契约与 BFF 映射（本文 §2.1）、SSE/轮询降级 | TR-23.1/23.2 开发者工具/体验版录屏 |
| T24 小程序三期 | 资质/资源 | 微信类目资质（live-player/live-pusher）、RTC 云资源 | 本文 §2.2 接入清单与降级方案 | TR-24.1/24.2 真机与审核记录 |
| T25 TR-25.2 / MOS | 人力 | 用户/架构评审、≥5 名真人盲听（20 条样本） | 选型报告、`mos-ab.html`、`aggregate_mos.py` | 评审 ≥4 分、MOS ≥3.5（或记录不达标结论） |
| T28 商用模型/多音色 | 授权/资产 | 商用授权 Live2D `.moc3` 资产、Cubism 商用许可核对、多音色/情感 TTS 资源 | Live2D Hiyori 演示、SVG 视素降级、分句播报、多音色参数设计（本文 §4） | TR-28.1/28.2 录屏与延迟、许可清单签字 |
| T29 RTC 视频数字人 | 云资源/预算 | RTC/RTMP 服务商账号（AppID/Key）、推拉流域名、录制存储桶、CDN | 选型报告、本文 §5 接入/留存方案 | TR-29.1/29.2 联调、压测与成本表 |
| TR-20.2 交接包评审 | 人力 | T17 owner 评审签字 | 交接包 + T30 独立评审已抽检；评分表见 [admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) §8 | 评审记录 ≥4 分并归档 |

---

## 1. T10 真实 CarpAI MCP 联调 + TR-10.3 人工评分

### 1.1 注入真实 MCP（无需改代码）
1. 在 OFBiz 运行环境设置（`carpai-bridge.properties` 已用 `__ENV__` 占位）：
   - `CARPAI_MCP_ENDPOINT`：Streamable HTTP 地址（仅 `http/https`）
   - `CARPAI_MCP_API_KEY`：仅服务端持有，禁止落库/打印/入库
   - `CARPAI_MCP_TOOL`：可选，默认工具名以配置为准
   - 超时 `carpai.live.mcp.timeout-ms`（默认 5000ms）
2. 重启 OFBiz（注意 `framework/security/config/security.properties` 启动前临时放置、启动后 `git checkout --` 还原）。
3. 复跑 26 条 cases（`live-agent-cases.json` 的 runner 位于 `plugins/carpai-erp-bridge` 相关测试/脚本；命令沿用 T10 证据中的本地 Provider runner，将 provider 切为 `mcp`）：
   - 预期：`provider=mcp`、`degraded=false`、延迟在超时阈值内；MCP 失败时仍自动降级 `local` 且回复带 `aiLabelText`。
   - 回归：`live-api-smoke.cjs`（32 项）+ `live-compliance-smoke.cjs`（12 项）+ `live-security-smoke.cjs`（46 项）+ Groovy 单测 `carpailivesvc`（8 项）+ `live-sse-catchup.cjs`（3 项）+ CSV 单测 `csv.unit.spec.ts`（1 项）。
4. 证据回填：`tasks.md` T10 Progress Evidence（cases 汇总、provider/latency、脱敏配置项名称，不含 Key）。

### 1.2 TR-10.3 评分表模板（人工）
| 字段 | 说明 |
|---|---|
| reviewer | 评审人代号（≥5 人，脱敏） |
| caseId | `live-agent-cases.json` 中 caseId（26 条） |
| usefulness（1-5） | 回答有用性：1=答非所问/经常编造，3=常见问题可用但需人工兜底，5=工业品场景准确、可追溯、话术自然 |
| personaConsistency（1-5） | 机器人设/语气一致性 |
| compliancePass | 是否含极限词/违规承诺/无标识（Y/N） |
| comment | 问题与建议 |

汇总口径：`usefulness` 与 `personaConsistency` 全量均分均 ≥4 且 `compliancePass=Y` 占比 100% 为通过；不通过需记录缺陷并复评。评分 CSV 归档至规格目录 `evidence/` 并在 tasks.md 回填路径。

---

## 2. T23 / T24 小程序

### 2.1 一期（T23：图文/轮询/登录/分享）
- 架构建议：小程序 **不直连 OFBiz**（JWT 不可下发客户端），统一经 **Medusa Store/BFF 网关** 或 Next Server Action 同构层访问；小程序侧只持有短期登录态。
- 接口映射（与 storefront 同口径）：
  | 能力 | 服务端能力 | 小程序调用建议 |
  |---|---|---|
  | 广场 | `GET /rest/carpai/live/rooms`（storefront SSR） | 经 BFF `GET /miniprogram/live/rooms`（按店铺/状态过滤） |
  | 直播间首屏 | `GET /rest/carpai/live/sessions/{id}/state` | BFF 透出**公开字段**（机器人配置仅 `robotConfigId/configName/voiceId/avatarUrl/localeId/aiLabelText/enabled`） |
  | 弹幕 | `POST .../messages` + 限流 | BFF 代理，携带 `guestToken` 或登录 `partyId`；观众消息由服务端收敛角色/审核 |
  | 实时更新 | SSE `/api/live/sessions/{id}/stream` | 小程序优先轮询 `GET .../state`（4s）或 BFF 长轮询；支持 `lastMessageId` 补拉（500 条窗口） |
  | 登录/SSO | 微信 `code2session` → 主体账号 | 换取 BFF 会话；下单归因写 `OrderAttribute`（`LIVE_SESSION_ID/ROOM_ID/ANCHOR_TYPE`） |
  | 分享 | `?from=square&inviter=<id>&sessionId=<id>` | 分享卡片路径带同口径参数，埋点事件 `live_view` 读取 `inviter/from` |
  | 埋点 | `POST /api/live/track` 白名单 | 事件：`live_view/live_product_click/live_add_to_cart/live_chat_send/live_share/live_order` |
- 验收：TR-23.1（体验版从广场进直播间、发弹幕、点商品、加购）、TR-23.2（分享卡片进指定场次 + 登录态 SSO），录屏/日志脱敏归档。
- 需 T09 提供：仓库路径、AppID/主体、是否已有登录体系、包管理/构建约定、提审账号。

### 2.2 三期（T24：音视频/直播组件）
- 前置清单：微信类目与资质（直播/音视频组件权限）、业务域名与推拉流域名备案、RTC 服务商资源（见 §5）、小程序基础库最低版本。
- 接入顺序：T29 推流/回放可用 → 小程序 `live-player` 播放回放/低延迟流 → 弱网降级（切 HLS/回放或图文轮询）→ 真机 iOS/Android 测试记录（TR-24.1）→ 提审记录（TR-24.2）。
- 降级：资质/资源未就绪期间，小程序保持一期图文 + 轮询 + 2D 数字人语音播报。

---

## 3. T25 语音选型评审 / MOS 盲听

- 已交付：选型报告、TTS PoC（Piper 中文模型 20 条工业品语料）、CosyVoice2 同语料 A/B、分句流式播报、`mos-ab.html` 盲听套件、`aggregate_mos.py`。
- 待外部完成：
  1. **TR-25.2 用户/架构评审**：评审人按 1-5 分对「延迟/音质/成本/可控性/落地风险/与 Live2D 协同」打分，均分 ≥4 为通过；结论写入 tasks.md T25。
  2. **MOS 盲听**：≥5 名评审、20 条样本、双盲打分；`aggregate_mos.py` 聚合输出均值/置信区间；阈值 ≥3.5（若 <3.5 记录不达标结论与替代方案，不阻塞其他任务）。
  3. **CER 复测**：faster-whisper 回识别 + 人工抽检，CER ≤3% 为通过；流式首音分句化复测（首块指标当前为离线整句口径）。
- 证据归档：评分 CSV、聚合输出、复测脚本输出；不含真实人员姓名。

---

## 4. T28 多音色/情感 + 商用 Live2D

### 4.1 多音色/情感（设计已定，资源待接）
- 配置入口：`CarpaiLiveRobotConfig.voiceId`（已支持）；建议命名 `zh-CN-<provider>-<gender>-<style>`，如 `zh-CN-piper-female-default`、`zh-CN-cosyvoice2-female-news`。
- 接口约定：TTS 服务请求体增加 `voice` / `emotion`（可选 `speed`），缓存键含 `voiceId + emotion + 文本哈希`；前端 `useLiveSpeech` 按 `voiceId` 选择播放器，切换时取消当前播放。
- 验收：多音色切换不串音、首音延迟在选型阈值内、弱网降级文本字幕；听感评审与 MOS 同流程。

### 4.2 商用 Live2D 资产与 Cubism 自托管
- 现状：仓库内置官方 Hiyori 模型（`medusa/apps/storefront/public/live2d/hiyori`）仅用于演示；Core 自托管 `public/live2d/core/live2dcubismcore.min.js`（失败回退官方 CDN），许可见 `public/live2d/NOTICE.txt`。
- 商用前必须核对：Cubism SDK 商用许可（Live2D Inc. 发布/分发条款）、模型资产授权范围（企业/渠道/期限）、署名要求、是否允许与 AI 语音绑定。
- 替换步骤：资产目录放 `public/live2d/<model-name>/`（含 `.model3.json/.moc3/.physics3.json/.cdi3.json/纹理/表情/动作）→ `CarpaiLiveRobotConfig.avatarUrl` 或 `NEXT_PUBLIC_LIVE2D_MODEL_URL` 指向新 `.model3.json` → 验证口型映射 `ParamMouthOpenY/Form/A/I/U/E/O` 与降级 SVG 视素；保留 NOTICE 与许可文件。
- 验收：TR-28.1 录屏 + 延迟测量；TR-28.2 评审 1-5 分（正式上线 ≥4）。

---

## 5. T29 RTC 视频数字人 / 推流 / 回放

- 需外部提供：RTC 服务商账号（AppID/Key/Secret）、推流与播放域名（含证书）、录制存储桶与生命周期策略、CDN/流量预算、小程序 `live-player` 类目资质。
- 接入设计：
  1. 推流侧：数字人渲染服务（TTS 音频 + 口型/形象）编码为 RTMP/WebRTC 推流；场次开播时创建房间/流并写回 `CarpaiLiveSession.recordingUrl`（字段已存在）。
  2. 播放侧：Web（storefront `/live/{sessionId}`）嵌入播放器；小程序（T24）`live-player`；弱网降级到 HLS 或 2D 数字人 + SSE。
  3. 回放与合规 R-05（代码侧 T45 已就绪）：录制完成后调用 `POST /rest/carpai/live/sessions/{liveSessionId}/replay` 回写 `recordingUrl/replayContentId/recordingHash`（仅已结束场次，URL 仅 `http(s)://` 或站内路径，哈希 64 位 SHA-256）；录制文件入对象存储（版本化/加密），保留策略与直播审计数据一致（≥3 年或按平台要求），访问需鉴权/签名 URL；删除需审批留痕；回放页 `/live/{sessionId}/replay` 标注 AI 生成标识；用 `GET /live/sessions/{liveSessionId}/stream-health` 检查状态一致性/回放完整性/降级标记。RTC 推流与云端录制本身仍需外部资源接入后回填证据。
  4. 监控：首帧、卡顿率、推流成功率、并发峰值；按分钟成本纳入 TR-29.2 成本表。
- 验收：TR-29.1 端到端推流→观看→录制→回放（Web/小程序）；TR-29.2 压测并发/首帧/延迟与成本表在报告模型内。
- 降级：资源未就绪期间保持「2D 数字人 + TTS + SSE 实时弹幕」上线形态。

---

## 6. R-04 AI 隐式标识字段（T45 已完成，2026-12-26）

- 已落地：`CarpaiLiveMessage` 新增 `aiGeneratedFlag`（Y/N）、`aiProvider`、`aiModel`、`aiLatencyMs`；机器人回复 `carpaiLiveRobotReply` 写入 `provider/modelName/latencyMs`，cue 主动讲解写 `aiProvider=cue`，`POST /messages` 非观众角色可显式传 provider/model/latency、ROBOT 默认 `aiGeneratedFlag=Y`；`messageMap` 返回字段；OpenAPI/实体/数据库迁移已同步；Groovy 8/8 与合规冒烟 12/12 通过。
- 外部接入真实 MCP 时：将 `robotConfig.modelName` 与 MCP 返回的模型标识对齐（如 provider 返回模型版本），并按需补充模型/标签版本字段；外部接入不改变现有字段契约。
- 合规口径：显式标识（`aiLabelText`）+ 隐式标识（消息表字段与 provider/model/耗时）+ 服务端日志共同满足可追溯要求；真实 MCP 接入后按本文 §1.1 复跑并回填 `provider=mcp` 证据。

---

## 7. 解除阻塞后的统一操作清单

1. 按对应小节注入资源/完成人工评分，产出证据文件（CSV/录屏/日志/截图，脱敏）。
2. 回归：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py`、`live-api-smoke.cjs`、`live-compliance-smoke.cjs`、`live-security-smoke.cjs`（含 `SMOKE_STOREFRONT_BASE` / `SMOKE_MEDUSA_BASE` 可选段）、Groovy `carpailivesvc` 8 项。
3. 更新 `tasks.md` 对应任务：`Status` 改 `completed`（或记录评审结论）、回填 Completion Evidence、更新附录 A 映射。
4. 更新 [compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md) 中 R-04/R-05 状态与 [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md) 遗留项。
