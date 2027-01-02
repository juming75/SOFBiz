# 直播 /state 双实例容量复测报告（2027-01-02）

- **范围**：T44 目标环境独立复测——直播间聚合端点 `GET /rest/carpai/live/sessions/{liveSessionId}/state`（NFR-3，SLO p95 ≤ 500ms / p99 ≤ 800ms）在双实例、单实例各自 100 并发下的延迟与成功率，以及 /messages、/cues 分页端点 SLO。
- **环境**：本机 Windows + PostgreSQL 17（`max_connections=200`）+ Redis 8 + 双 OFBiz 实例：
  - 实例1：`portoffset=100` → http 8189 / https 8543，`-Xms2G -Xmx4G`；
  - 实例2：`portoffset=200` → http 8289 / https 8643，`-Xms1G -Xmx2G`；
  - 两实例注入同一组本地 dev 密钥（`dev-instance-secrets.ps1`，仅本机验证用，不入库）。
- **脚本**：[live-capacity-load.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-capacity-load.cjs)
- **机器证据**：
  - [实例1 报告](file:///d:/studying/Carpfamily/SOFBiz/runtime/tmp/capacity-inst1-8189.json)、[实例2 报告](file:///d:/studying/Carpfamily/SOFBiz/runtime/tmp/capacity-inst2-8289.json)
- **结论**：**容量瓶颈（open）**。成功率 100%（无 5xx / 无超时 / 双实例行为一致、无串号），但 /state 在单实例 100 并发下 p95 2535–2710ms，**严重超过 NFR-3 SLO 500ms**。本机双实例共享 CPU/磁盘/PG/Redis，属延迟型瓶颈而非故障型；**生产容量结论必须在目标规格独立复测**，本报告不构成生产就绪声明（遵循蓝图「未完成项不得宣称生产就绪」）。

## 一、/state 目标端点（NFR-3，SLO p95≤500ms / p99≤800ms）

| 实例 | 请求 | 并发 | RPS | P50 | P95 | P99 | Max | 状态码 | p95 达标 |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| 实例1 (8189, 4G 堆) | 300 | 100 | 65.0 | 1316ms | **2535ms** | 2571ms | 2576ms | 200×300 | ❌ |
| 实例2 (8289, 2G 堆) | 300 | 100 | 79.5 | 671ms | **2710ms** | 3030ms | 3139ms | 200×300 | ❌ |

- 两轮独立复跑（实例1 首轮 p95=3959ms、修脚本口径后 2535ms），**超标稳定复现**，非单点偶发。
- 成功率 100%（300/300 全 200），错误率 0——**延迟超标但无错误**，属容量/资源瓶颈，非功能性缺陷。
- 实例2（堆减半）p50 反而更低（671 vs 1316），但 p95/p99 更高，尾部更抖，符合"堆小、GC 压力大、尾延迟恶化"特征。

## 二、附带端点 SLO

| 端点 | 实例 | P95 | SLO | 达标 |
|---|---|---:|---:|---|
| /messages?limit=50 | 实例1 | 2299ms | ≤800ms | ❌ |
| /messages?limit=50 | 实例2 | 870ms | ≤800ms | ❌（边缘） |
| /cues | 实例1 | 71366ms（极端尖刺） | ≤800ms | ❌ |
| /cues | 实例2 | 356ms | ≤800ms | ✅ |

- /cues 实例1 的 71s 尖刺是极端异常值（疑似 GC 停顿或 DB 锁竞争），单次压测统计量小，不宜过度解读；双实例 /cues 行为本身一致（均 200、items/total 正确）。

## 三、成因分析

1. **缓存命中路径仍有固定 DB 开销**：[carpaiLiveSessionState](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy#L472-L522) 虽有 O-1 的 1s TTL 缓存（[liveStateCache](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy#L3177-L3180)），但 **命中路径每次仍执行** `findSession` + `findRoom` + `checkStoreWritePermission`（判定缓存键 M/P）三次 DB 查询。100 并发下这三条查询本身成为瓶颈。
2. **聚合查询 4 连发**：miss 路径要连发 `CarpaiLiveScript` / `CarpaiLiveProduct` / `CarpaiLiveMessage`(count + list) 四个 EntityQuery，100 并发下集中打 PG，连接池与磁盘 IO 竞争。
3. **本机资源竞争**：双实例 + PG + Redis 同机，实例间争抢 CPU/内存/磁盘，尾延迟放大（实例2 尾延迟更明显）。
4. **写段未测**：`SMOKE_ALLOW_WRITES` 未置位，/validate 与弹幕写段被跳过——写路径未纳入本轮容量结论。

## 四、复测中发现并修复的问题

- **压测脚本信封层级读错（已修）**：[verifyPaged](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-capacity-load.cjs#L175-L182) 从顶层 `body.items`/`body.total` 读分页字段，但 CarpAI 契约信封是 `{statusCode, data:{items,total,count}, ...}`，分页字段在 **data 层**。此前 4 个分页端点的 items/total/limit 约束断言全误判 FAIL（接口实际正确）。修复后实例1 由 pass=15→24，8 项分页断言转 PASS。**该修复不改变 SLO 超标的核心结论，只让报告可信。**

## 五、复现命令

```bash
# 前置：PG/Redis/双实例已起（见 local-stack-recovery / start-ofbiz-prod.ps1）
# 实例1：
SMOKE_OFBIZ_BASE="http://127.0.0.1:8189" OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=ofbiz \
SMOKE_MEDUSA_BASE="" LIVE_SESSION_ID="LIVE-SES-9001" REPORT_JSON="runtime/tmp/capacity-inst1-8189.json" \
node plugins/carpai-erp-bridge/smoke/live-capacity-load.cjs
# 实例2 同理改 8289 / capacity-inst2-8289.json
```

## 六、残余风险与生产前置

1. **/state p95 超 SLO 是真实容量缺口**：目标规格（目标环境独立机器、生产 PG/Redis、足够连接池）下必须独立复测，本报告结论不可外推为生产就绪。
2. **可优化项（待 T44 独立立项，不在本轮范围）**：
   - 缓存命中路径的 `findSession`/`findRoom`/`checkStoreWritePermission` 也应纳入缓存键或做短 TTL 记忆化，消除命中路径的固定 DB 开销；
   - 聚合查询可合并为单条 SQL（子查询/JOIN）降低 round-trip；
   - 生产环境 /state 前置读缓存层（Redis）承接高频只读，OFBiz 侧仅回源。
3. **写段（/validate、弹幕写）未压**：需 `SMOKE_ALLOW_WRITES=1` 在隔离环境补测写路径容量。
4. **本机双实例共享资源**，尾延迟（尤其 /cues 尖刺、实例2 尾部）被放大；生产应分散部署并按实例独立计 RPS。
