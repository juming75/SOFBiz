# =====================================================================
# SOFBiz OFBiz 生产启动脚本（JVM 堆 / GC / 线程参数固化）
#
# 用途：生产/压测环境统一以本脚本启动 OFBiz，禁止裸跑 `gradlew ofbiz`
#       （默认 -Xms128M -Xmx1024M 仅适合开发机）。
#
# 参数口径（与 docs/deployment/production-env-checklist.md §1.1 一致）：
#   - JVM 堆：OFBIZ_PROD_XMS / OFBIZ_PROD_XMX（默认 2G / 4G，按目标环境规格调整）
#   - GC：G1 + 暂停上限 200ms + 堆超限自动 dump（排障用）
#   - Java 17+ 强封装：保留 build.gradle 默认的 --add-opens / --enable-native-access
#   - Tomcat 工作线程：framework/catalina/ofbiz-component.xml connector
#     maxThreads=200 / acceptCount=100（仓库默认值，如需调整改该文件）
#   - DB 连接池：framework/entity/config/entityengine.xml
#     主库 30 / OLAP 10 / 租户 5（合计 45 < PostgreSQL max_connections=100）
#   - 服务引擎线程池：framework/service/config/serviceengine.xml（默认 min2/max5）
#
# 前置条件：
#   1. PostgreSQL 17 已启动，ofbiz/ofbizolap/ofbiztenant 三库可达；
#   2. 第 1 节所列密钥环境变量已注入（见 production-env-checklist.md §1）；
#   3. 双实例部署时第二实例必须错开 -PportOffset（如 200），且两台实例
#      合计 DB 连接 ≤ 95（给运维/监控留 5 个余量）。
#
# 用法（Windows PowerShell 5+）：
#   powershell -ExecutionPolicy Bypass -File scripts\prod\start-ofbiz-prod.ps1
#   $env:OFBIZ_PROD_XMX="6G"; powershell -ExecutionPolicy Bypass -File scripts\prod\start-ofbiz-prod.ps1
# =====================================================================

$ErrorActionPreference = 'Stop'

# 仓库根目录（脚本位于 scripts/prod/ 下）
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $RepoRoot

if (-not $env:JAVA_HOME) {
    throw 'JAVA_HOME 未设置：请先指向 JDK 17+（如 D:/programs/JDK）'
}

# ── JVM 参数固化 ──────────────────────────────────────────────────────
$xms = if ($env:OFBIZ_PROD_XMS) { $env:OFBIZ_PROD_XMS } else { '2G' }
$xmx = if ($env:OFBIZ_PROD_XMX) { $env:OFBIZ_PROD_XMX } else { '4G' }

$jvmArgs = @(
    # 堆：Xms=Xmx 避免运行期扩堆抖动；上限留给元空间/线程栈/直接内存
    "-Xms$xms", "-Xmx$xmx",
    # GC：G1 + 200ms 暂停目标；OOM 自动 dump 到 runtime/logs 便于事后分析
    '-XX:+UseG1GC',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+HeapDumpOnOutOfMemoryError',
    "-XX:HeapDumpPath=runtime/logs",
    # OFBiz 必需的反序列化防护（build.gradle OFBIZ-12592/12716 同款，防止被 -PjvmArgs 覆盖后丢失）
    '-Djdk.serialFilter=maxarray=100000;maxdepth=20;maxrefs=1000;maxbytes=500000',
    # Java 17+ 强封装（内嵌 Tomcat 10.1 / Groovy 5 / Spring 6 必需）
    '--add-opens=java.base/java.lang=ALL-UNNAMED',
    '--add-opens=java.base/java.io=ALL-UNNAMED',
    '--add-opens=java.base/java.util=ALL-UNNAMED',
    '--add-opens=java.base/java.util.concurrent=ALL-UNNAMED',
    '--add-opens=java.base/sun.nio.ch=ALL-UNNAMED',
    '--add-opens=java.rmi/sun.rmi.transport=ALL-UNNAMED',
    '--enable-native-access=ALL-UNNAMED'
) -join ' '

# ── 启动 ──────────────────────────────────────────────────────────────
# 端口偏移：双实例部署时设 OFBIZ_PORT_OFFSET（如 200），单实例默认 0。
# 注意：portoffset 必须作为 `ofbiz` 任务名的一部分传给 OFBiz 的 Start.main
#       （gradlew 的 `-PportOffset=` 属性只被 testIntegration 任务读取，直接传会被静默忽略，
#        第二实例将抢占 8443 造成 BindException 假死）。
$portOffset = if ($env:OFBIZ_PORT_OFFSET) { $env:OFBIZ_PORT_OFFSET } else { '0' }

Write-Host "OFBiz 生产启动: Xms=$xms Xmx=$xmx portOffset=$portOffset"
Write-Host "JVM: $jvmArgs"

& .\gradlew.bat "ofbiz --portoffset=$portOffset" "-PjvmArgs=$jvmArgs" `
    -x npmInstall -x nodeSetup -x prepareDocAssets -x buildReactApp
if ($LASTEXITCODE -ne 0) {
    throw "OFBiz 启动失败 (exit=$LASTEXITCODE)"
}