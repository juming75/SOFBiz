#!/usr/bin/env bash
# IE4 人机工效风险评估 冒烟（REST /rest/carpai/ie/v1/ergo-assessments，管理端 JWT）
# 前提：本地 OFBiz 运行中（https://localhost:8443）；前置造数 ie4-seed.cjs。
# 用法：bash plugins/carpai-erp-bridge/smoke/ie4-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
set -uo pipefail

BASE="${IE_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
FAC="${IE4_SMOKE_FAC:-IE4S-FAC-1}"
LINE="${IE4_SMOKE_LINE:-IE4S-LINE-1}"
PASS=0
FAIL=0
SFILE="$(mktemp -t ie4_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
if [ -z "$TOKEN" ]; then
    echo "FATAL: 无法换取 JWT token（OFBiz 未就绪或凭证错误）"
    exit 1
fi
echo "JWT token acquired"

call() { # method path body
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t ie4_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}/rest/carpai${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "Authorization: Bearer ${TOKEN}" \
        ${body:+-d "$body"} > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

jget() { # json 字段名 -> 第一个匹配值
    printf '%s' "$1" | sed -n 's/.*"'"$2"'" *: *"\{0,1\}\([^",}]*\)"\{0,1\}.*/\1/p' | head -1
}

near() { # value expected
    [ -n "$1" ] || return 1
    awk -v v="$1" -v e="$2" 'BEGIN{d=v-e; if(d<0)d=-d; exit !(d<0.011)}'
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

TODAY="$(date +%Y-%m-%d)"

# S1 创建 score=2 → LOW（201）
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"RULA\",\"score\":\"2\",\"assessmentDate\":\"${TODAY}\",\"bodyRegions\":\"lumbar\"}")"
check "S1 创建 score=2 → LOW" 201 0 "$(last_status)" "$BODY"
RID1="$(jget "$BODY" assessmentId)"
LV1="$(jget "$BODY" riskLevel)"
[ "$LV1" = "ERGO_RISK_LOW" ] && PASS=$((PASS + 1)) && echo "PASS  S1b riskLevel=LOW" || { FAIL=$((FAIL + 1)); echo "FAIL  S1b riskLevel=$LV1"; }

# S2 创建 score=4.5 → MODERATE
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"REBA\",\"score\":\"4.5\",\"assessmentDate\":\"${TODAY}\"}")"
check "S2 创建 score=4.5 → MODERATE" 201 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" riskLevel)" = "ERGO_RISK_MODERATE" ] && PASS=$((PASS + 1)) && echo "PASS  S2b riskLevel=MODERATE" || { FAIL=$((FAIL + 1)); echo "FAIL  S2b riskLevel=$(jget "$BODY" riskLevel)"; }

# S3 创建 score=7 → HIGH
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"NIOSH\",\"score\":\"7\",\"assessmentDate\":\"${TODAY}\"}")"
check "S3 创建 score=7 → HIGH" 201 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" riskLevel)" = "ERGO_RISK_HIGH" ] && PASS=$((PASS + 1)) && echo "PASS  S3b riskLevel=HIGH" || { FAIL=$((FAIL + 1)); echo "FAIL  S3b riskLevel=$(jget "$BODY" riskLevel)"; }

# S4 创建 score=9 + lineId → CRITICAL
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"lineId\":\"${LINE}\",\"method\":\"CUSTOM\",\"score\":\"9\",\"assessmentDate\":\"${TODAY}\"}")"
check "S4 创建 score=9+lineId → CRITICAL" 201 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" riskLevel)" = "ERGO_RISK_CRITICAL" ] && PASS=$((PASS + 1)) && echo "PASS  S4b riskLevel=CRITICAL" || { FAIL=$((FAIL + 1)); echo "FAIL  S4b riskLevel=$(jget "$BODY" riskLevel)"; }

# S5 创建缺 facilityId → 42273
BODY="$(call POST /ie/v1/ergo-assessments "{\"method\":\"RULA\",\"score\":\"2\",\"assessmentDate\":\"${TODAY}\"}")"
check "S5 缺 facilityId → 42273" 422 42273 "$(last_status)" "$BODY"

# S6 facilityId 不存在 → 42267
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"IE4S-NONE\",\"method\":\"RULA\",\"score\":\"2\",\"assessmentDate\":\"${TODAY}\"}")"
check "S6 facility 不存在 → 42267" 422 42267 "$(last_status)" "$BODY"

# S7 score=11 超域 → 42273
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"RULA\",\"score\":\"11\",\"assessmentDate\":\"${TODAY}\"}")"
check "S7 score=11 → 42273" 422 42273 "$(last_status)" "$BODY"

# S8 score 非数值 → 42273
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"RULA\",\"score\":\"abc\",\"assessmentDate\":\"${TODAY}\"}")"
check "S8 score=abc → 42273" 422 42273 "$(last_status)" "$BODY"

# S9 method 非法 → 42273
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"method\":\"FOO\",\"score\":\"2\",\"assessmentDate\":\"${TODAY}\"}")"
check "S9 method=FOO → 42273" 422 42273 "$(last_status)" "$BODY"

# S10 lineId 不存在 → 40446
BODY="$(call POST /ie/v1/ergo-assessments "{\"facilityId\":\"${FAC}\",\"lineId\":\"IE4S-NONE-LINE\",\"method\":\"RULA\",\"score\":\"2\",\"assessmentDate\":\"${TODAY}\"}")"
check "S10 lineId 不存在 → 40446" 404 40446 "$(last_status)" "$BODY"

# S11 列表 facilityId 过滤 → total=4，四档各 1 各 25.00%，openCount=4
BODY="$(call GET /ie/v1/ergo-assessments?facilityId=${FAC} "")"
check "S11 列表 facilityId 过滤" 200 0 "$(last_status)" "$BODY"
T11="$(jget "$BODY" total)"
[ "$T11" = "4" ] && PASS=$((PASS + 1)) && echo "PASS  S11b total=4" || { FAIL=$((FAIL + 1)); echo "FAIL  S11b total=$T11"; }
OC11="$(jget "$BODY" openCount)"
[ "$OC11" = "4" ] && PASS=$((PASS + 1)) && echo "PASS  S11c openCount=4" || { FAIL=$((FAIL + 1)); echo "FAIL  S11c openCount=$OC11"; }
LOWC="$(jget "$BODY" count)" # riskSummary 首个字段为某档 count（LinkedHashMap 按插入序）
# 宽松：四档均出现且各 count=1（逐项提取 key 后取 count）
FLAT="$(printf '%s' "$BODY" | tr -d '\n\r')"
OKSUM=1
for LV in ERGO_RISK_LOW ERGO_RISK_MODERATE ERGO_RISK_HIGH ERGO_RISK_CRITICAL; do
    SEG="$(printf '%s' "$FLAT" | sed -n 's/.*"'"$LV"'" *: *{ *"count" *: *"\{0,1\}\([^",}]*\).*/\1/p')"
    if [ -z "$SEG" ] || [ "$SEG" != "1" ]; then OKSUM=0; echo "FAIL  S11d riskSummary[$LV] count=$SEG (期望 1)"; fi
done
[ "$OKSUM" = "1" ] && PASS=$((PASS + 1)) && echo "PASS  S11d riskSummary 四档各 1"
PCT="$(printf '%s' "$FLAT" | sed -n 's/.*"ERGO_RISK_LOW" *: *{ *[^}]*"pct" *: *"\{0,1\}\([^",}]*\).*/\1/p')"
near "$PCT" 25.00 && PASS=$((PASS + 1)) && echo "PASS  S11e LOW pct=25.00" || { FAIL=$((FAIL + 1)); echo "FAIL  S11e LOW pct=$PCT"; }

# S12 riskLevel 过滤 HIGH → count=1
BODY="$(call GET /ie/v1/ergo-assessments?facilityId=${FAC}\&riskLevel=ERGO_RISK_HIGH "")"
check "S12 riskLevel=HIGH 过滤" 200 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" count)" = "1" ] && PASS=$((PASS + 1)) && echo "PASS  S12b count=1" || { FAIL=$((FAIL + 1)); echo "FAIL  S12b count=$(jget "$BODY" count)"; }

# S13 单查（S1 行）→ count=1，score=2
BODY="$(call GET /ie/v1/ergo-assessments/${RID1} "")"
check "S13 单查" 200 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" count)" = "1" ] && near "$(jget "$BODY" score)" 2 && PASS=$((PASS + 1)) && echo "PASS  S13b count=1 score=2" || { FAIL=$((FAIL + 1)); echo "FAIL  S13b count=$(jget "$BODY" count) score=$(jget "$BODY" score)"; }

# S14 单查不存在 → 40453
BODY="$(call GET /ie/v1/ergo-assessments/IE4S-NONE "")"
check "S14 单查不存在 → 40453" 404 40453 "$(last_status)" "$BODY"

# S15 更新 S1 行 score=8.5 → CRITICAL
BODY="$(call POST /ie/v1/ergo-assessments "{\"assessmentId\":\"${RID1}\",\"score\":\"8.5\"}")"
check "S15 更新 score=8.5" 200 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" riskLevel)" = "ERGO_RISK_CRITICAL" ] && PASS=$((PASS + 1)) && echo "PASS  S15b 重推导 CRITICAL" || { FAIL=$((FAIL + 1)); echo "FAIL  S15b riskLevel=$(jget "$BODY" riskLevel)"; }

# S16 更新 S1 行 CLOSED + correctiveAction
BODY="$(call POST /ie/v1/ergo-assessments "{\"assessmentId\":\"${RID1}\",\"statusId\":\"ERGO_ASSESS_CLOSED\",\"correctiveAction\":\"add lift assist device\"}")"
check "S16 更新 CLOSED" 200 0 "$(last_status)" "$BODY"
[ "$(jget "$BODY" statusId)" = "ERGO_ASSESS_CLOSED" ] && PASS=$((PASS + 1)) && echo "PASS  S16b statusId=CLOSED" || { FAIL=$((FAIL + 1)); echo "FAIL  S16b statusId=$(jget "$BODY" statusId)"; }

# S17 更新不存在 → 40453
BODY="$(call POST /ie/v1/ergo-assessments "{\"assessmentId\":\"IE4S-NONE\",\"score\":\"5\"}")"
check "S17 更新不存在 → 40453" 404 40453 "$(last_status)" "$BODY"

# S18 窗口倒置 → 42273
BODY="$(call GET /ie/v1/ergo-assessments?facilityId=${FAC}\&windowFrom=2026-12-31\&windowThru=2026-12-01 "")"
check "S18 窗口倒置 → 42273" 422 42273 "$(last_status)" "$BODY"

# S19 分页 pageSize=2 → items 2 条，count 为过滤集总数
BODY="$(call GET /ie/v1/ergo-assessments?facilityId=${FAC}\&pageSize=2 "")"
check "S19 pageSize=2" 200 0 "$(last_status)" "$BODY"
CNT19="$(printf '%s' "$BODY" | grep -o '"assessmentId"' | wc -l)"
[ "$CNT19" = "2" ] && PASS=$((PASS + 1)) && echo "PASS  S19b items=2" || { FAIL=$((FAIL + 1)); echo "FAIL  S19b items=$CNT19"; }

# S20 无参全量列表（覆盖 .where(null) 重载歧义修复路径，必须 200 且含 total）
BODY="$(call GET /ie/v1/ergo-assessments "")"
check "S20 无参列表" 200 0 "$(last_status)" "$BODY"
printf '%s' "$BODY" | grep -q '"total"' && PASS=$((PASS + 1)) && echo "PASS  S20b total 字段存在" || { FAIL=$((FAIL + 1)); echo "FAIL  S20b total 缺失"; }

rm -f "$SFILE"
echo "──────────────────────────────"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && echo "IE4 SMOKE ALL GREEN" || { echo "IE4 SMOKE HAS FAILURES"; exit 1; }
