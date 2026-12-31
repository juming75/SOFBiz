#!/usr/bin/env bash
# 车间看板冒烟（GET /rest/carpai/mes/v1/dashboard，管理端 JWT：Basic 换 token 后 Bearer 调用）
# 前提：本地 OFBiz 运行中（https://localhost:8443），seed 已加载 QC 安全组与演示数据。
# 用法：bash plugins/carpai-erp-bridge/smoke/mes-dashboard-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
# 覆盖：未授权 401 / 聚合 200（totals+byMesStatus+byDownloadStatus+inProgressList+recentReports）/
#       facilityId+reportType 过滤 / 非法 reportType 42260 / QC 看板联动。
# 口径：成功信封为 statusCode/data（code 仅在失败时出现），断言按 statusCode。
set -uo pipefail

BASE="${MES_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
PASS=0
FAIL=0
SFILE="$(mktemp -t mes_dash_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"

call() { # method path -> stdout=响应体；HTTP 状态 -> $SFILE
    local method="$1" path="$2" bfile
    bfile="$(mktemp -t mes_dash_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}/rest/carpai${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "Authorization: Bearer ${TOKEN}" > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

check() { # name expected_status body —— 成功路径断言 statusCode（业务成功无 code 字段）
    local name="$1" want_status="$2" got_status="$3" body="$4"
    if [ "$got_status" = "$want_status" ]; then
        PASS=$((PASS + 1))
        echo "PASS  $name  (HTTP $got_status)"
    else
        FAIL=$((FAIL + 1))
        echo "FAIL  $name  (HTTP $got_status, 期望 $want_status)"
        printf '%s\n' "$body" | head -c 300
        echo
    fi
}

hit() { # name body 子串
    if printf '%s' "$2" | grep -q "$3"; then
        PASS=$((PASS + 1))
        echo "PASS  $1"
    else
        FAIL=$((FAIL + 1))
        echo "FAIL  $1  (未找到: $3)"
        printf '%s\n' "$2" | head -c 300
        echo
    fi
}

echo "== MES dashboard smoke ${BASE} =="

# 0. 未授权拒绝（无 Bearer）
NOAUTH_STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/mes/v1/dashboard")"
if [ "$NOAUTH_STATUS" = "401" ]; then
    PASS=$((PASS + 1)); echo "PASS  unauthorized rejected (HTTP 401)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  unauthorized rejected (HTTP $NOAUTH_STATUS, expect 401)"
fi

# 1. 聚合看板：结构完整性
BODY="$(call GET "/mes/v1/dashboard" "")"
check "mes dashboard" 200 "$(last_status)" "$BODY"
hit "totals 汇总" "$BODY" '"totals"'
hit "byMesStatus 状态分布" "$BODY" '"byMesStatus"'
hit "byDownloadStatus 下发分布" "$BODY" '"byDownloadStatus"'
hit "inProgressList 进度清单" "$BODY" '"inProgressList"'
hit "recentReports 最近台账" "$BODY" '"recentReports"'

# 2. facilityId 过滤
BODY="$(call GET "/mes/v1/dashboard?facilityId=CARPAI_FAC_STL_01" "")"
check "mes dashboard facilityId filter" 200 "$(last_status)" "$BODY"

# 3. reportType 合法过滤（COMPLETION 台账）
BODY="$(call GET "/mes/v1/dashboard?reportType=COMPLETION" "")"
check "mes dashboard reportType filter" 200 "$(last_status)" "$BODY"
hit "recentReports COMPLETION" "$BODY" '"reportType" *: *"COMPLETION"'

# 4. 非法 reportType → 42260
BODY="$(call GET "/mes/v1/dashboard?reportType=BAD_TYPE" "")"
check "mes dashboard bad reportType 42260" 422 "$(last_status)" "$BODY"
hit "42260 提示" "$BODY" '"code" *: *42260'

# 5. 台账下钻：分页查询
BODY="$(call GET "/mes/v1/reports?pageIndex=1&pageSize=5" "")"
check "mes reports list" 200 "$(last_status)" "$BODY"
hit "reports total" "$BODY" '"total"'
hit "reports items" "$BODY" '"items"'
hit "reports pageIndex" "$BODY" '"pageIndex" *: *1'

# 6. 台账下钻：reportType 过滤 + 非法枚举 42260
BODY="$(call GET "/mes/v1/reports?reportType=COMPLETION&pageSize=5" "")"
check "mes reports reportType filter" 200 "$(last_status)" "$BODY"
hit "reports COMPLETION 命中" "$BODY" '"reportType" *: *"COMPLETION"'
BODY="$(call GET "/mes/v1/reports?reportType=BAD_TYPE" "")"
check "mes reports bad reportType 42260" 422 "$(last_status)" "$BODY"
BODY="$(call GET "/mes/v1/reports?processedStatus=BAD" "")"
check "mes reports bad processedStatus 42260" 422 "$(last_status)" "$BODY"
BODY="$(call GET "/mes/v1/reports?conservationStatus=BAD" "")"
check "mes reports bad conservationStatus 42260" 422 "$(last_status)" "$BODY"
BODY="$(call GET "/mes/v1/reports?pageSize=500" "")"
check "mes reports pageSize 越界 42260" 422 "$(last_status)" "$BODY"

# 7. QC 看板联动（同 dashboard 家族）
BODY="$(call GET "/qc/v1/dashboard?facilityId=CARPAI_FAC_STL_01" "")"
check "qc dashboard" 200 "$(last_status)" "$BODY"
hit "qc totals" "$BODY" '"totals"'

# 8. SPC 控制图（LABOR_HOURS 指标走 mes-smoke 已灌入的工时台账）
BODY="$(call GET "/mes/v1/spc?metric=LABOR_HOURS&subgroupSize=2" "")"
STATUS="$(last_status)"
if [ "$STATUS" = "200" ]; then
    PASS=$((PASS + 1)); echo "PASS  spc control chart (HTTP $STATUS)"
    hit "spc controlLimits" "$BODY" '"controlLimits"'
    hit "spc subgroups" "$BODY" '"subgroups"'
    hit "spc alarms" "$BODY" '"alarms"'
    hit "spc stats" "$BODY" '"grandMean"'
elif [ "$STATUS" = "422" ]; then
    # 样本不足（<2 完整子组）也属合法业务响应
    PASS=$((PASS + 1)); echo "PASS  spc insufficient sample 42263 (HTTP $STATUS)"
    hit "spc 42263" "$BODY" '"code" *: *42263'
else
    FAIL=$((FAIL + 1)); echo "FAIL  spc control chart (HTTP $STATUS)"
fi

# 9. SPC 非法 metric / subgroupSize 越界 → 42260
BODY="$(call GET "/mes/v1/spc?metric=WRONG" "")"
check "spc bad metric 42260" 422 "$(last_status)" "$BODY"
BODY="$(call GET "/mes/v1/spc?metric=LABOR_HOURS&subgroupSize=1" "")"
check "spc bad subgroupSize 42260" 422 "$(last_status)" "$BODY"
BODY="$(call GET "/mes/v1/spc?metric=MEASURE&inspectionType=WRONG" "")"
check "spc bad inspectionType 42260" 422 "$(last_status)" "$BODY"

rm -f "$SFILE"
echo "== done: PASS=${PASS} FAIL=${FAIL} =="
[ "$FAIL" -eq 0 ] || exit 1