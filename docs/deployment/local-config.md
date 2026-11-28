# 本地部署配置（脱敏模板）

本文件记录让 SOFBiz 在本机（Windows + PostgreSQL）跑通所需的非上游配置。
**真实口令、密钥一律不提交**；下列 `${...}` 仅为占位符，请填写本机值后保存，不要提交修改后的真实文件。

## 1. PostgreSQL 数据源

文件：`framework/entity/config/entityengine.xml`

- delegator 组映射改为：`localpostgres` / `localpostgresolap` / `localpostgrestenant`
- 三个 datasource 的 JDBC URL 显式带端口：

```xml
jdbc:postgresql://127.0.0.1:5432/ofbiz
jdbc:postgresql://127.0.0.1:5432/ofbizolap
jdbc:postgresql://127.0.0.1:5432/ofbiztenant
```

- 账号：`user-name="${DB_USER}"`、`password="${DB_PASSWORD}"`、`schema-name="public"`
- 连接池上限（`pool-maxsize`）：主库 30、OLAP 10、租户 5，合计 45
  必须低于 PostgreSQL `max_connections`（默认 100），避免连接耗尽。

## 2. HTTP 端口改为 8089

- `framework/catalina/ofbiz-component.xml`：两处 connector 的 `port` 改为 `8089`
- `framework/webapp/config/url.properties`：`port.http=8089`

## 3. 密钥类文件（永不提交）

- `framework/security/config/security.properties`
- `framework/start/src/main/resources/org/apache/ofbiz/base/start/start.properties`

首次启动时由 OFBiz 自动生成。管理员口令通过构建任务设置：

```bash
./gradlew "ofbiz --load-data readers=seed,seed-initial,ext" \
  -Ppassword=<admin-password>
./gradlew "ofbiz --load-data" loadAdminUserLogin -Ppassword=<admin-password>
```

## 4. 本地验证

```bash
# 启动（跳过前端文档类任务）
gradle ofbiz -x npmInstall -x nodeSetup -x prepareDocAssets -x buildReactApp

# 健康检查
curl.exe -s -o NUL -w "%{http_code}" http://127.0.0.1:8089/accounting   # 302

# 数据库主键检查应输出 1664（示例实例）
grep "Reviewed .* primary key fields" runtime/logs/ofbiz.log
```

## 5. 商城子系统

`medusa/apps/backend/.env` 由 `.env.template` 复制后填写，包含数据库、Redis 与 `OFBIZ_HOME`
等本机路径；`.env` 已被忽略，不得提交。
