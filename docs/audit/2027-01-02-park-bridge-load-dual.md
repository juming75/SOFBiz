# 园区桥入站鉴权压测与双实例复测报告（2027-01-02）

- **范围**：④ 目标环境压测与双实例复测——园区桥 4 端点（`/rest/carpai/content/website/{storeId}`、`/store/{storeId}/products`、`/publish-hook`、`/receive-site`）的入站鉴权拒绝路径、正向路径吞吐延迟、双实例行为一致性。
- **环境**：本机 Windows + PostgreSQL 17（`max_connections=200`）+ 双 OFBiz 实例：
  - 实例1：`portoffset=100` → http 8089 / https 8443，`-Xms2G -Xmx4G`（生产脚本口径）；
  - 实例2：`portoffset=200` → http 8289 / https 8643，`-Xms1G -Xmx2G`；
  - 两实例注入同一组本地 dev 密钥（`CARPAI_API_KEY/CARPAI_API_SECRET/CARPAI_PARK_WEBHOOK_SECRET`，仅本机验证用，不入库）。
- **脚本**：[park-bridge-load.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/park-bridge-load.cjs)
- **机器证据**：
  - [双实例终跑 evidence](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/park-bridge/evidence/2027-01-02-park-bridge-load-dual.json)（16/16 PASS）
  - [实例1 单跑](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/park-bridge/evidence/2027-01-02-park-bridge-load-inst1.json)、[实例2 单跑](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/park-bridge/evidence/2027-01-02-park-bridge-load-inst2.json)
- **结论**：**PASS**（双实例 16/16 项检查通过，0 失败；负向 100% 拒绝、正向 100% 放行、两实例行为一致）。本机双实例演示规格，不构成生产容量承诺。

## 一、鉴权断言（双实例各 7 项负向 + 2 项正向）

| 端点 | 用例 | 期望 | 实测（双实例一致） |
|---|---|---|---|
| 读 content/website | 缺 Bearer | 401 | 401 / 40101 |
| 读 content/website | 伪造密钥签名 token | 401 | 401 / 40101 |
| 读 store/products | 篡改 token | 401 | 401 / 40101 |
| 写 receive-site | 缺签名头 | 401 | 401 / 40101 |
| 写 receive-site | 伪造签名 | 401 | 401 / 40101 |
| 写 receive-site | 过期时间戳（-600s） | 401 | 401 / 40101 |
| 发布 publish-hook | 匿名（会话门禁） | 401 | 401（APIAuthFilter 拦截） |
| 读 content/website | 合法 HS256 Bearer | 200 | 200（M3_CTN 快照） |
| 写 receive-site | 合法 HMAC 签名 | 2xx | 200 |

> 注：`/publish-hook` 在验收期间由 HMAC 入站签名升级为**会话门禁**（servicedef `auth="true"`，废弃可伪造的 `__internal` 旁路），本脚本负向用例已同步为"匿名必 401"；带登录态的合法发布走 CMS/ECA 内部链路，不在 HTTP 压测范围。

## 二、压测结果（并发 20，本机双实例，仅实例1 承接流量）

| 场景 | 请求数 | RPS | P50 (ms) | P95 (ms) | P99 (ms) | 状态码 |
|---|---:|---:|---:|---:|---:|---|
| 读端点 content/website（合法 token） | 120 | 210.9 | 69 | 214 | 282 | 200×120 |
| 写端点 receive-site（合法签名，落库写路径） | 60 | 54.0 | 34 | 914 | 1011 | 200×60 |
| 读端点伪造 token（拒绝路径高并发） | 120 | 454.5 | 35 | 95 | 101 | 401×120 |

- **拒绝路径开销极低**（p50 35ms、454 RPS，HMAC/JWT 校验 + 常量时间比较未成瓶颈），伪造 token 高并发下 120/120 全部 401，**零误放行**。
- 正向读路径 p95 ≈ 214ms（含快照聚合查询）；写路径 p95 波动大（34→914ms），属本机与实例2 共享 DB 连接池与磁盘 IO 的竞争，目标环境需按生产规格复测。
- 实例2 单跑（承接相同负载）RPS 约为实例1 的 55-70%（本机资源竞争 + 堆配置减半 1G/2G），行为断言与实例1 完全一致，**无串号、无配置漂移**。

## 三、双实例资源核验

| 项 | 实测 | 口径 |
|---|---|---|
| ofbiz 库连接数（双实例合计） | 17 + 4(tenant) | 池预算 双实例 90 < 本机 `max_connections=200` ✅ |
| 端口 | 8089/8443 与 8289/8643 并存 | `--portoffset` 偏移生效 ✅ |
| 鉴权行为 | 两实例 7 负向 + 2 正向断言全一致 | 同一密钥配置无漂移 ✅ |

## 四、复测中发现并修复的问题

1. **`gradlew ofbiz -PportOffset=N` 静默失效**：`-PportOffset` 属性只被 `testIntegration` 任务读取；直接启动时端口偏移不生效，第二实例抢占 8443 触发 BindException 假死（进程存活但不监听）。**修复**：[start-ofbiz-prod.ps1](file:///d:/studying/Carpfamily/SOFBiz/scripts/prod/start-ofbiz-prod.ps1) 改为 `ofbiz --portoffset=N` 任务名参数，[production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md) §1.1 端口偏移行同步警示。
2. **压测脚本 JSON 请求体 BOM**：PowerShell `Set-Content -Encoding utf8` 写出的 JSON 带 BOM，服务端 JsonSlurper 报 50001。脚本已统一用 `JSON.stringify` 构造（node 侧无 BOM）；curl 手工验证需 `[System.IO.File]::WriteAllText(..., UTF8Encoding($false))`。
3. **启动早期 8443 TLS 未就绪**：端口 LISTEN 早于连接器就绪约 1-2 分钟，探活应以 `http://127.0.0.1:{port}/webtools/control/main` 返回 302 为准。

## 五、复现命令

```powershell
# 实例1（offset=100，生产口径 2G/4G）与实例2（offset=200，1G/2G）分别：
$env:JAVA_HOME="D:/programs/JDK"
$env:CARPAI_API_KEY="<key>"; $env:CARPAI_API_SECRET="<secret>"
$env:CARPAI_PARK_WEBHOOK_SECRET="<whsec>"
powershell -ExecutionPolicy Bypass -File scripts\prod\start-ofbiz-prod.ps1   # 实例2 设 OFBIZ_PORT_OFFSET=200

# 压测（双实例）：
$env:OFBIZ_URL="https://127.0.0.1:8443"
$env:OFBIZ_URL_2="https://127.0.0.1:8643"
$env:CARPAI_API_KEY="<key>"; $env:CARPAI_API_SECRET="<secret>"
$env:CARPAI_PARK_WEBHOOK_SECRET="<whsec>"
$env:PARK_STORE_ID="M3_CTN"
$env:REPORT_JSON=".trae/specs/park-bridge/evidence/<date>-park-bridge-load-dual.json"
node plugins/carpai-erp-bridge/smoke/park-bridge-load.cjs
```

## 六、残余风险与生产前置

1. 本机双实例共享同一台机器的 CPU/磁盘，写路径 p95 波动大；**生产容量结论必须在目标规格独立复测**（脚本与本报告即验收口径）。
2. 双实例部署时两实例必须注入**同一组** `CARPAI_API_SECRET`/`CARPAI_PARK_WEBHOOK_SECRET`，否则园区平台 token 在实例间不互认（本次已验证同配置一致）。
3. dev 密钥仅限本机；生产密钥轮换见 [production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md) §1。
4. 写端点 `/receive-site` 压测为幂等更新语义（`updated_content_types=[]`），未覆盖首次大面积写入的冷启动开销。