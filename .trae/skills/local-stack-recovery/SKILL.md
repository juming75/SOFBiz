---
name: local-stack-recovery
description: Recover SOFBiz local dev stack on Windows (PG17/Redis8/OFBiz 8089+8443/Medusa 9000/Storefront 8000), evidence-first diagnosis plus webtools HTTPS/cert repair and admin login verification. Use when 用户说本地服务不可用、localhost 打不开、8089/webtools 拒连、要求重启或拉起本地环境、本地部署看效果. Not for production deployment, git slice commits, or editing parallel-session feature files.
---

# SOFBiz 本地全套环境恢复（Windows）

把「用户说服务不可用」收敛为固定闭环：**先取证（端口/进程/HTTP/日志）→ 按依赖恢复 → 就绪探测 → 浏览器或 HTTP 实证 → 表格化交付**。禁止在没有端口 LISTENING 与 HTTP 证据时声称「已启动/可用」。

本技能是**本机/本工作区专用**运行手册，路径与端口均为该机器的既定事实；不用于生产部署。

## 1. 环境事实（固定值）

工作区根：`d:\studying\Carpfamily\SOFBiz`（Shell 的 cwd）；终端统一用 **Git Bash**。

| 组件 | 端口 | 启动入口（均用 Shell `run_in_background=true`） |
|---|---|---|
| PostgreSQL 17 | 127.0.0.1:5432 | `D:/studying/Carpfamily/tools/pgsql/package/native/bin/postgres.exe -D D:/studying/Carpfamily/tools/pgsql/data -c config_file=D:/studying/Carpfamily/tools/pgsql/data/postgresql.conf` |
| Redis 8 | 127.0.0.1:6379 | `D:/studying/Carpfamily/tools/redis8/Redis-8.12.2-Windows-x64-cygwin/redis-server.exe --port 6379 --bind 127.0.0.1` |
| OFBiz（Gradle） | 8089 HTTP / 8443 HTTPS | cwd 仓库根：`JAVA_HOME='D:\programs\JDK' ./gradlew.bat ofbiz --console=plain` |
| Medusa backend | 9000 | cwd `medusa/apps/backend`：`export PATH="/d/studying/Carpfamily/tools/node-v22.23.5-win-x64:$PATH"; npm run dev` |
| Storefront（Next） | 8000 | cwd `medusa/apps/storefront`：同样先 export node PATH，再 `npm run dev` |

- PG 库：`ofbiz` / `ofbizolap` / `ofbiztenant` / `medusa_cn`，账号/密码 `ofbiz/ofbiz`。
- OFBiz 管理端：入口 `http://localhost:8089/webtools/control/main` → 302 到 `https://localhost:8443/webtools/control/main`；`admin/ofbiz`。
- 五个长驻进程都必须是**独立后台任务**。后台 Shell 的 command id 由启动调用返回（会话相关，不要把历史 id 当常量），停止时用 `StopCommand`。
- 已知历史：整套后台任务可能随 Trae 会话结束被系统回收（无崩溃日志，端口整体消失），这是「服务不可用」最常见根因，按本技能重启即可。

## 2. 第一步永远是取证（不要先重启、不要换端口）

一条命令同时取六个端口与 PID：

```bash
netstat -ano | grep LISTENING | grep -E ":5432|:6379|:8089|:8443|:9000|:8000" || echo NO_KNOWN_PORTS
```

对用户实际 URL 取 HTTP 证据（含跳转 Location），并保留 OFBiz 日志尾部：

```bash
curl -s -o /dev/null -w "code=%{http_code} location=%{redirect_url}\n" --max-time 30 "http://localhost:8089/webtools/control/main"
tail -20 runtime/logs/ofbiz.log | cut -c1-220
```

需要确认 PID 对应镜像时用（Git Bash 下 tasklist 过滤参数写 `//FI`）：

```bash
tasklist //FI "PID eq <PID>"
```

按证据走分支：

1. **六个端口全没、postgres/redis/java/node 进程也没了** → 走 §3 全量恢复（最常见）。
2. **5432/6379 在，8089/8443 没了** → 只重启 OFBiz（§3.3）；9000/8000 单独探测，不通再重启对应 Node 服务。
3. **端口在、HTTP 不通或浏览器报错** → 不重启进程，走 §5 浏览器/证书/代理分支。
4. **8089 通但 webtools 登录被跳改密页** → 走 §6 清强制改密标志。

## 3. 按依赖顺序启动

### 3.1 PostgreSQL（必须后台直跑 postgres.exe）

不要用 `pg_ctl start` 或在普通前台 Shell 跑：命令结束时 Windows 作业对象会回收派生的 postgres，表现为日志显示 ready 但端口随即消失。直接用 `run_in_background=true` 运行上表的 `postgres.exe` 前台进程命令。非正常停机后可能有约 30 秒崩溃恢复，用下面的连接探测轮询，不要固定 sleep 后就宣称成功。

### 3.2 Redis

`run_in_background=true` 运行 redis-server；用同目录 `redis-cli.exe -h 127.0.0.1 -p 6379 ping` 验证返回 `PONG`。

### 3.3 OFBiz

PG 可连后，仓库根 `run_in_background=true` 跑 Gradle 命令（Git Bash 里 `JAVA_HOME='D:\programs\JDK'` 前缀即可，Gradle 是 `gradlew.bat`）。首次/重编译可能 60–120 秒。就绪信号以 HTTP 为准：

```bash
for i in $(seq 1 15); do
  code=$(curl -s -k -o /dev/null -w "%{http_code}" --max-time 10 "https://localhost:8443/webtools/control/main" 2>/dev/null)
  if [ "$code" = "200" ]; then echo "OFBIZ_READY code=$code"; break; fi
  sleep 8
done
```

辅助信号：后台输出或 `runtime/logs/ofbiz.log` 出现 `is started and ready`。

### 3.4 Medusa 与 Storefront（可并行后台启动）

两条命令分别在各自 cwd 用 `run_in_background=true`，命令内先 `export PATH="/d/studying/Carpfamily/tools/node-v22.23.5-win-x64:$PATH"`。

- Medusa 首次 Ready 约 25–40 秒：`curl -s -o /dev/null -w "%{http_code}" --max-time 30 http://localhost:9000/app` 期望 200（未登录会渲染登录页，仍算 200）。
- Storefront 首次访问 `/` 要现场编译，可能 20–60 秒：`curl -s -o /dev/null -w "%{http_code}" --max-time 90 http://localhost:8000/` 期望 200；超时不要立刻判死，再探一次并看后台日志。

### 3.5 PG 就绪探测（Windows 原生 Python）

Git Bash 的 `/tmp` 对 Windows Python 不可见；内联脚本不要读写 `/tmp`，临时文件一律放仓库内 `runtime/tmp/`。

```bash
python -c "
import psycopg2
c=psycopg2.connect(host='127.0.0.1',port=5432,dbname='ofbiz',user='ofbiz',password='ofbiz',connect_timeout=3)
cur=c.cursor(); cur.execute('select 1'); print('PG_READY', cur.fetchone()[0]); c.close()
"
```

## 4. 启动后的标准冒烟（全部要有证据）

```bash
# 8089 必须 302 到 https://localhost:8443（注意 127.0.0.1 的 Location 可能丢端口，统一用 localhost）
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" --max-time 30 "http://localhost:8089/webtools/control/main"
# 跟随跳转拿页面标题
curl -s -k -L -o runtime/tmp/wt-main.html -w "%{http_code} %{url_effective}\n" --max-time 40 "http://localhost:8089/webtools/control/main"
grep -oE "<title>[^<]*</title>" runtime/tmp/wt-main.html | head -1
# 其余两端
curl -s -o /dev/null -w "storefront=%{http_code}\n" --max-time 90 "http://localhost:8000/"
curl -s -o /dev/null -w "medusa=%{http_code}\n" --max-time 30 "http://localhost:9000/app"
```

期望：302 → `https://localhost:8443/webtools/control/main`；最终标题 `OFBiz: Web Tools: Web Tools Main Page`（中文 locale 为 `OFBiz: Web工具: Web工具首页`）；storefront/medusa 均 200。

## 5. 浏览器与 HTTPS 证书分支

### 5.1 先区分现象

- `ERR_CONNECTION_REFUSED` 但 netstat 显示 LISTENING：多为浏览器代理或 localhost/IPv6 解析问题。让用户试 `http://127.0.0.1:8089/...` 与关闭代理；本栈 8089/8443/8000/9000 均监听 `0.0.0.0` 与 `[::]`，PG/Redis 仅 `127.0.0.1`。
- HTTP 8089 表单 POST 报 500 `Not accepting insecure form data posted to a secure request`：OFBiz 原生要求 webtools 走 HTTPS，改用 `https://localhost:8443/webtools/control/login`（curl 加 `-k`），不要尝试在 8089 上登录。
- 证书错误三类：`ERR_CERT_AUTHORITY_INVALID`（自签未信任）、`ERR_CERT_COMMON_NAME_INVALID`（证书无 localhost SAN）、`ERR_CERT_DATE_INVALID`（过期）。用下面命令看实际下发证书：

```bash
"D:/programs/JDK/bin/keytool.exe" -J-Duser.language=en -printcert -sslserver localhost:8443 2>/dev/null | grep -iE "Owner:|Valid from|DNSName"
```

### 5.2 当前证书基线（2026-12-29 已处理，优先复用，不要重复生成）

- `framework/base/config/ofbizssl.jks` 已从 OFBiz 自带证书（CN=ofbiz-vm.apache.org、无 SAN、2024-05-27 过期）替换为本地开发证书：`CN=localhost`，SAN=`DNS:localhost, IP:127.0.0.1`，RSA2048/SHA256，3650 天；keystore 密码仍为 `changeit`、alias 仍为 `ofbiz`，连接器配置在 `framework/catalina/ofbiz-component.xml`（两处 `certificateKeystoreFile`），无需改 XML。
- 新证书公钥已导出为 `runtime/tmp/ofbiz-local.cer` 并通过 `certutil -user -addstore Root` 装入 **Windows 当前用户**受信任根；Windows 原生链路验证（PowerShell `Invoke-WebRequest` 不跳过校验）直接 200。
- 旧库备份：`runtime/tmp/ofbizssl.jks.orig`。
- **`ofbizssl.jks` 是 git 跟踪的二进制文件，工作区长期存在这处本地改动。任何切片提交都不要 stage 它，除非用户明确要求把证书更新固化进仓库。**

### 5.3 证书被还原（如 git checkout/clean）或换了 Windows 用户配置时的重建步骤

1. 备份：`cp framework/base/config/ofbizssl.jks runtime/tmp/ofbizssl.jks.orig`
2. 生成新 JKS（DNS/IP SAN 必须有，否则 Chrome/Edge 仍报域名不匹配）：

```bash
rm -f runtime/tmp/ofbizssl-new.jks
"D:/programs/JDK/bin/keytool.exe" -genkeypair -alias ofbiz -keyalg RSA -keysize 2048 -sigalg SHA256withRSA -validity 3650 -storetype JKS -keystore runtime/tmp/ofbizssl-new.jks -storepass changeit -keypass changeit -dname "CN=localhost, OU=SOFBiz Local Dev, O=SOFBiz, L=Shenzhen, ST=Guangdong, C=CN" -ext "SAN=DNS:localhost,IP:127.0.0.1"
```

3. 按 §7 精确停止 OFBiz，`cp runtime/tmp/ofbizssl-new.jks framework/base/config/ofbizssl.jks`，再按 §3.3 重启并确认 8443 下发的是新证书。
4. 导出公钥并导入当前用户根存储（路径用 Windows 反斜杠绝对路径；屏幕可能弹安全警告框，需用户点「是」）：

```bash
"D:/programs/JDK/bin/keytool.exe" -exportcert -keystore framework/base/config/ofbizssl.jks -storepass changeit -alias ofbiz -rfc -file runtime/tmp/ofbiz-local.cer
certutil -user -addstore Root "D:\\studying\\Carpfamily\\SOFBiz\\runtime\\tmp\\ofbiz-local.cer"
```

5. 用 PowerShell 做系统信任级验证（不加 `-k`、不跳过校验；Git Bash 调 PowerShell 时 `$` 变量要转义为 `\$`，复杂脚本优先写成 `.ps1` 文件执行）：

```bash
powershell -NoProfile -Command "try { \$r = Invoke-WebRequest -Uri 'https://localhost:8443/webtools/control/main' -MaximumRedirection 0 -UseBasicParsing -TimeoutSec 30; Write-Output ('HTTPS_TRUSTED status=' + \$r.StatusCode) } catch { if (\$_.Exception.Response) { Write-Output ('HTTPS_TRUSTED http=' + [int]\$_.Exception.Response.StatusCode) } else { Write-Output ('TLS_FAIL: ' + \$_.Exception.Message) } }"
```

### 5.4 浏览器自动化的限制

- `browser_use` 子代理使用的 Playwright 原生 Chromium **无法**在证书错误页通过键盘 `thisisunsafe` 或派发 DOM 事件绕过（错误页是浏览器原生层）。证书未受信任时不要反复让浏览器子代理尝试，先用 curl/PowerShell 定位并完成 §5.3 导入。
- 证书已导入当前用户根存储后，浏览器子代理可直接走通 `http://localhost:8089/webtools/control/main` → 登录 → 中文 Web 工具首页；让它截图留证。
- 用户本人的 Chrome/Edge 也可在警告页「高级 → 继续前往」或盲打 `thisisunsafe` 临时跳过，但根治优先用 §5.2/§5.3。

## 6. admin 登录与强制改密标志

登录验证用独立 cookie jar，先 GET 登录页拿 JSESSIONID 再 POST；结束后删除 jar（含有效会话）：

```bash
JAR=runtime/tmp/wt-cookie.txt; rm -f $JAR runtime/tmp/wt-result.html
curl -s -k -c $JAR "https://localhost:8443/webtools/control/login" -o /dev/null
curl -s -k -b $JAR -c $JAR -D runtime/tmp/wt-login.hdr -o runtime/tmp/wt-result.html -X POST "https://localhost:8443/webtools/control/login" --data "USERNAME=admin&PASSWORD=ofbiz&JavaScriptEnabled=Y"
grep -oE "<title>[^<]*</title>" runtime/tmp/wt-result.html | head -1
rm -f $JAR runtime/tmp/wt-login.hdr
```

POST 返回 200 且标题为 WebTools 首页即成功；若被导向改密页，清标志（只改这一列，不动密码哈希；`UserLogin` 无 cache=true，运行中即时生效，无需重启；重跑 seed 可能重置）：

```bash
python -c "
import psycopg2
c=psycopg2.connect(host='127.0.0.1',port=5432,dbname='ofbiz',user='ofbiz',password='ofbiz')
cur=c.cursor()
cur.execute(\"UPDATE user_login SET require_password_change='N' WHERE user_login_id='admin' AND require_password_change='Y'\")
print('rows_updated=', cur.rowcount); c.commit(); c.close()
"
```

## 7. 停止与重启的精确操作

- 优先 `StopCommand` 传本会话启动时返回的后台 command id（PG/Redis/OFBiz/Medusa/Storefront 各自一个）。
- **收到后台 `gradlew ofbiz` 任务 failed（exit 1）通知时不要立刻重启**：先 `netstat` 看 8089/8443 是否已有**更新 PID** 在监听，并用 `powershell Get-CimInstance Win32_Process` 查该 PID 的 `CreationDate`/`ParentProcessId`（父进程通常是长驻 GradleDaemon java.exe）。若新 PID 的启动时间晚于失败任务、HTTP 200 且登录复验通过，说明用户或外部终端/IDE/并行会话已自行重启——**不要重复拉起（会端口冲突）、不要杀新 PID**，只汇报新旧 PID 与验证结果。失败任务 output.log 末尾形如 `Process 'command '...java.exe'' finished with non-zero exit value 1` + `BUILD FAILED`，而 `runtime/logs/ofbiz.log` 无 ERROR/Shutdown 栈、末行停在正常服务调用，多为 JVM 被外部强杀或作业对象回收（非应用崩溃，也无 hs_err）；用 `find <Trae command-execution 目录> -newermt` 时间窗 + grep gradlew 可判断重启是否来自 Trae 内其他 Shell，无记录即外部终端。
- 后台 Gradle 任务停止后，其 fork 的 Java 进程可能短暂残留：重新 `netstat` 确认 8089/8443 是否释放；仍被占用时按端口查 PID 并**只杀该 PID**：`taskkill //PID <PID> //F`。
- 严禁 `taskkill //IM java.exe` / `taskkill //IM node.exe` / `taskkill //IM postgres.exe` 批量清理——会误杀 Gradle、IDE、MCP、并行会话与其他项目进程（本机同时存在 Sofpark 等其他栈）。
- PG 若非正常停止且进程已死但 `D:/studying/Carpfamily/tools/pgsql/data/postmaster.pid` 残留，删除该文件后再按 §3.1 启动；进程存活时不要删。

## 8. 环境踩坑清单

- **PG/长驻服务被回收**：普通 Shell 调用结束会回收其子进程（Windows 作业对象），所有服务器必须后台任务直跑前台进程；这正是整套服务「昨天还好好的、今天端口全没」的原因，不是应用崩溃——先看 `runtime/logs/ofbiz.log` 尾部是否停在正常请求完成处且无异常栈。
- **终端是 Git Bash**：PowerShell 5.1 不支持 `&&` 与 bash heredoc；需要 heredoc/复杂 Python 时确认 Shell 为 Git Bash。PowerShell 命令里的 `$var` 在 bash 双引号中会被吞，用 `\$` 转义或改用 `.ps1` 文件。
- **node/npm**：必须先把 `/d/studying/Carpfamily/tools/node-v22.23.5-win-x64` 加到 PATH，否则用错系统 Node。
- **Gradle/JDK**：用 `JAVA_HOME='D:\programs\JDK'`（Windows 风格路径），不要依赖默认 JDK。
- **OFBiz 装载数据**（仅在需要 `--load-data` 时）：`--load-data file=` 的文件名不能含盘符冒号或 `/`（会被 Gradle 当任务名解析）；把 XML 复制到仓库根用纯文件名，用完删除。
- **就绪 ≠ 端口监听**：OFBiz/Next 都有「端口已开但应用还在初始化/首次编译」的窗口，一律以 HTTP 状态码与页面标题为准，超时给足（OFBiz 120 秒、Storefront 首次 90 秒）。
- **并行会话文件**：工作区有大量其他会话的未跟踪/已修改文件（直播、Sofpark、warehouse、D2 等）。本技能只操作五个服务进程、`runtime/tmp/`、`runtime/output/` 与证书文件；禁止 `git add -A`、checkout、clean、删除他人文件。
- **临时文件**：跨工具共享的临时产物放仓库内 `runtime/tmp/`（Windows Python 与浏览器工具都能访问），不要用 Git Bash 的 `/tmp` 路径传给 Windows 程序。

## 9. 交付格式

- 用表格汇报：组件、访问地址、PID、HTTP 证据（状态码/标题）。
- 截图等证据复制到 `runtime/output/local-deploy-YYYYMMDD/`（目录已存在则复用），给用户的图片/报告链接用 `computer:///` 绝对路径；源码与配置引用用 `file:///` 绝对链接。
- 明确告知：五个服务挂在当前 Trae 会话的后台任务上，会话彻底关闭或重启电脑后可能再次被回收，下次直接说「恢复本地环境」即可触发本技能。
- 用户若要求停止全套环境，按 §7 逐个 `StopCommand` + 端口复核，不要用镜像名批量杀进程。
