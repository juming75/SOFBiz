#!/usr/bin/env bash
# IE 标准工时 / 停机台账冒烟（REST /rest/carpai/ie/v1/*，管理端 JWT：Basic 换 token 后 Bearer 调用）
# 前提：本地 OFBiz 运行中（https://localhost:8443），CarpaiIecSeedData 已加载停机原因字典。
# 用法：bash plugins/carpai-erp-bridge/smoke/ie-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
# 覆盖：JWT 未授权拒绝/建 DRAFT/列表/详情/启用/ACTIVE 冲突 40922/停机登记/重叠区间利用率并集去重/
#       缺参 42265/区间倒置 42265/不存在 40444/非法原因码 42265/停机列表 totalMinutes。
set -uo pipefail

BASE="${IE_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
PRODUCT="${IE_SMOKE_PRODUCT:-CTN-001}"
FACILITY="${IE_SMOKE_FACILITY:-CARPAI_FAC_STL_01}"
PASS=0
FAIL=0
SFILE="$(mktemp -t ie_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
if [ -z "$TOKEN" ]; then
    echo "FATAL: 无法换取 JWT token（OFBiz 未就绪或凭证错误）"
    exit 1
fi
echo "JWT token acquired"

call() { # method path body -> stdout=响应体；HTTP 状态 -> $SFILE
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t ie_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}/rest/carpai${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "Authorization: Bearer ${TOKEN}" \
        ${body:+-d "$body"} > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

jget() { # json 字段名 -> 第一个匹配值
    printf '%s' "$1" | sed -n 's/.*"'"$2"'" *: *"\{0,1\}\([^",}:]*\)"\{0,1\}.*/\1/p' | head -1
}

check() { # name expected_status expected_code actual_status body
    local name="$1" want_status="$2" want_code="$3" got_status="$4" body="$5" got_code
    got_code="$(jget "$body" code)"
    if [ "$got_status" = "$want_status" ] && [ "$got_code" = "$want_code" ]; then
        PASS=$((PASS + 1))
        echo "PASS  $name  (HTTP $got_status code $got_code)"
    else
        FAIL=$((FAIL + 1))
        echo "FAIL  $name  (HTTP $got_status code $got_code, 期望 $want_status/$want_code)"
        printf '%s\n' "$body" | head -c 400
        echo
    fi
}

# ── S0 未授权拒绝（无 Bearer） ─────────────────────────────────────────
STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/ie/v1/std-routes")"
if [ "$STATUS" = "401" ]; then PASS=$((PASS + 1)); echo "PASS  S0 无 Bearer 拒绝 (HTTP 401)"; else FAIL=$((FAIL + 1)); echo "FAIL  S0 (HTTP $STATUS, 期望 401)"; fi

# ── S1 创建标准工时（DRAFT） ──────────────────────────────────────────
BODY="$(call POST "/ie/v1/std-routes" '{"productId":"'"$PRODUCT"'","opSeqId":"10","operationName":"CNC Drilling","stdMinutes":"12.5","laborCodeId":"LC_MILLER","laborCount":"2","allowancePct":"8.0","actionMinutes":"11.58","ratePerHour":"45.0"}')"
STATUS="$(last_status)"
check "S1 创建标准工时 DRAFT" 201 0 "$STATUS" "$BODY"
ROUTE1="$(jget "$BODY" stdRouteId)"
echo "      stdRouteId(1) = $ROUTE1"

# ── S2 列表（产品过滤） ──────────────────────────────────────────────
BODY="$(call GET "/ie/v1/std-routes?productId=$PRODUCT&pageSize=20&pageIndex=1" "")"
STATUS="$(last_status)"
check "S2 标准工时列表" 200 0 "$STATUS" "$BODY"
if printf '%s' "$BODY" | grep -q "$ROUTE1"; then PASS=$((PASS + 1)); echo "PASS  S2b 列表包含新记录"; else FAIL=$((FAIL + 1)); echo "FAIL  S2b 列表未包含 $ROUTE1"; fi

# ── S3 详情 ──────────────────────────────────────────────────────────
BODY="$(call GET "/ie/v1/std-routes/$ROUTE1" "")"
STATUS="$(last_status)"
check "S3 标准工时详情" 200 0 "$STATUS" "$BODY"

# ── S4 启用第一条 ────────────────────────────────────────────────────
BODY="$(call POST "/ie/v1/std-routes/$ROUTE1/status" '{"statusId":"IEC_STD_ACTIVE"}')"
STATUS="$(last_status)"
check "S4 启用标准工时" 200 0 "$STATUS" "$BODY"

# ── S5 同产品第二条直接启用 → 40922 ──────────────────────────────────
BODY="$(call POST "/ie/v1/std-routes" '{"productId":"'"$PRODUCT"'","opSeqId":"20","operationName":"Surface Polish","stdMinutes":"8.0","statusId":"IEC_STD_ACTIVE"}')"
STATUS="$(last_status)"
check "S5 同产品 ACTIVE 冲突" 409 40922 "$STATUS" "$BODY"

# ── S6 第二条建 DRAFT 后停用第一条再启用 → 200 ────────────────────────
BODY="$(call POST "/ie/v1/std-routes" '{"productId":"'"$PRODUCT"'","opSeqId":"20","operationName":"Surface Polish","stdMinutes":"8.0"}')"
STATUS="$(last_status)"
check "S6 第二条 DRAFT" 201 0 "$STATUS" "$BODY"
ROUTE2="$(jget "$BODY" stdRouteId)"
BODY="$(call POST "/ie/v1/std-routes/$ROUTE1/status" '{"statusId":"IEC_STD_DISABLED"}')"
check "S6b 停用第一条" 200 0 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/std-routes/$ROUTE2/status" '{"statusId":"IEC_STD_ACTIVE"}')"
check "S6c 启用第二条" 200 0 "$(last_status)" "$BODY"

# ── S7 登记停机（两段重叠：10:00-11:00 + 10:30-11:30） ───────────────
D="$(date -d 'yesterday' +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
DT="${D}T"
BODY="$(call POST "/ie/v1/downtime" '{"facilityId":"'"$FACILITY"'","downtimeReasonTypeId":"DT_BREAKDOWN","fromDate":"'"$D"'T10:00","thruDate":"'"$D"'T11:00","remarks":"SM spindle fault"}')"
STATUS="$(last_status)"
check "S7 登记停机段1" 201 0 "$STATUS" "$BODY"
DT1="$(jget "$BODY" downtimeId)"
BODY="$(call POST "/ie/v1/downtime" '{"facilityId":"'"$FACILITY"'","downtimeReasonTypeId":"DT_MAINTENANCE","fromDate":"'"$D"'T10:30","thruDate":"'"$D"'T11:30"}')"
STATUS="$(last_status)"
check "S7b 登记停机段2(重叠)" 201 0 "$STATUS" "$BODY"

# ── S8 利用率：窗口 09:00-12:00（180min），并集停机 90min → 50.00% ───
BODY="$(call GET "/ie/v1/facilities/$FACILITY/utilization?windowFrom=${DT}09:00&windowThru=${DT}12:00" "")"
STATUS="$(last_status)"
check "S8 利用率计算" 200 0 "$STATUS" "$BODY"
DM="$(jget "$BODY" downtimeMinutes)"
UP="$(jget "$BODY" utilizationPct)"
# 60min 重叠 → 并集 90min（BigDecimal 序列化为 90 或 90.0）
if { [ "$DM" = "90" ] || [ "$DM" = "90.0" ]; } && [ "$UP" = "50.00" ]; then
    PASS=$((PASS + 1)); echo "PASS  S8b 并集去重 downtimeMinutes=$DM utilizationPct=$UP"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S8b (downtimeMinutes=$DM utilizationPct=$UP, 期望 90/50.00)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S9 停机列表 + totalMinutes ───────────────────────────────────────
# totalMinutes 为窗口内记录 quantity 原始求和（60+60=120，非并集；并集已由 S8 验证）
BODY="$(call GET "/ie/v1/downtime?facilityId=$FACILITY&windowFrom=${DT}00:00&windowThru=${DT}23:59&pageSize=20" "")"
STATUS="$(last_status)"
check "S9 停机列表" 200 0 "$STATUS" "$BODY"
TM="$(jget "$BODY" totalMinutes)"
if [ "$TM" = "120" ] || [ "$TM" = "120.000000" ] || [ "$TM" = "120.0" ]; then
    PASS=$((PASS + 1)); echo "PASS  S9b totalMinutes=$TM（原始求和 60+60）"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S9b totalMinutes=$TM (期望 120)"
fi

# ── S10 缺参 → 42265 ────────────────────────────────────────────────
BODY="$(call POST "/ie/v1/downtime" '{"facilityId":"'"$FACILITY"'","fromDate":"'"$D"'T10:00","thruDate":"'"$D"'T11:00"}')"
STATUS="$(last_status)"
check "S10 停机缺原因码" 422 42265 "$STATUS" "$BODY"
BODY="$(call POST "/ie/v1/std-routes" '{"opSeqId":"10","stdMinutes":"5.0"}')"
STATUS="$(last_status)"
check "S10b 标准工时缺产品" 422 42265 "$STATUS" "$BODY"

# ── S11 区间倒置 → 42265 ─────────────────────────────────────────────
BODY="$(call POST "/ie/v1/downtime" '{"facilityId":"'"$FACILITY"'","downtimeReasonTypeId":"DT_OTHER","fromDate":"'"$D"'T12:00","thruDate":"'"$D"'T11:00"}')"
STATUS="$(last_status)"
check "S11 停机区间倒置" 422 42265 "$STATUS" "$BODY"

# ── S12 不存在的 stdRouteId → 40444 ──────────────────────────────────
BODY="$(call GET "/ie/v1/std-routes/IEC-NOT-EXIST-1" "")"
STATUS="$(last_status)"
check "S12 标准工时不存在" 404 40444 "$STATUS" "$BODY"

# ── S13 非法原因码 → 42265 ───────────────────────────────────────────
BODY="$(call POST "/ie/v1/downtime" '{"facilityId":"'"$FACILITY"'","downtimeReasonTypeId":"DT_NOT_A_REASON","fromDate":"'"$D"'T10:00","thruDate":"'"$D"'T11:00"}')"
STATUS="$(last_status)"
check "S13 非法停机原因码" 422 42265 "$STATUS" "$BODY"

rm -f "$SFILE"
echo
echo "IE smoke: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] || exit 1
