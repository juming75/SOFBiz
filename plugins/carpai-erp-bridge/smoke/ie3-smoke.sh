#!/usr/bin/env bash
# IE3 工位抽样/OEE 线级(日历化)/差异自动对账/动作时间库 冒烟（REST /rest/carpai/ie/v1/*，管理端 JWT）
# 前提：本地 OFBiz 运行中（https://localhost:8443）；前置造数 ie3-seed.cjs。
# 用法：bash plugins/carpai-erp-bridge/smoke/ie3-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
set -uo pipefail

BASE="${IE_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
FAC="${IE3_SMOKE_FAC:-IE3S-FAC-CAL}"
FAC_PLAIN="${IE3_SMOKE_FAC_PLAIN:-IE3S-FAC-PLAIN}"
PROD="${IE3_SMOKE_PROD:-IE3S-PROD-1}"
PROD2="${IE3_SMOKE_PROD2:-IE3S-PROD-2}"
WE_A="IE3S-WE-A"
WE_B="IE3S-WE-B"
PASS=0
FAIL=0
SFILE="$(mktemp -t ie3_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
if [ -z "$TOKEN" ]; then
    echo "FATAL: 无法换取 JWT token（OFBiz 未就绪或凭证错误）"
    exit 1
fi
echo "JWT token acquired"

call() { # method path body
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t ie3_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}/rest/carpai${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "Authorization: Bearer ${TOKEN}" \
        ${body:+-d "$body"} > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

jget() { # json 字段名 -> 第一个匹配值（数字/字符串均提取）
    printf '%s' "$1" | sed -n 's/.*"'"$2"'" *: *"\{0,1\}\([^",}]*\)"\{0,1\}.*/\1/p' | head -1
}

# 数值近似比较（BigDecimal 序列化小数位不定，容差 0.011）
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

# 日历窗口：本周一 00:00 → 周日 00:00（整周；seed 周一~五 8h → availableMinutes=2400）
TZ8="Asia/Shanghai"
NOW_D="$(date -d "now" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
DOW="$(TZ=$TZ8 date -d "$NOW_D" +%u 2>/dev/null || echo 1)"
if [ "$DOW" = "7" ]; then DOW=7; else DOW=${DOW}; fi
OFFSET=$(( (DOW - 1) % 7 ))
MON="$(date -d "$NOW_D -$OFFSET day" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
SUN="$(date -d "$MON +7 days" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
WFROM="${MON}T00:00"
WTHRU="${SUN}T00:00"
# 工时窗口：昨日 00:00 → 今日 00:00（seed TIME 回传在昨日 09:00）
YD="$(date -d 'yesterday' +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
YD_END="$(date -d "$YD +1 day" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
LWFROM="${YD}T00:00"
LWTHRU="${YD_END}T00:00"

# ── S0 未授权拒绝（无 Bearer） ─────────────────────────────────────────
STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/ie/v1/workstation-samples")"
if [ "$STATUS" = "401" ]; then PASS=$((PASS + 1)); echo "PASS  S0 无 Bearer 拒绝 (HTTP 401)"; else FAIL=$((FAIL + 1)); echo "FAIL  S0 (HTTP $STATUS, 期望 401)"; fi

# ── S1 建线（日历 facility 上，供线级 OEE） + 线工序（无 CT → performance 不计算） ──
BODY="$(call POST "/ie/v1/lines" '{"lineName":"SMK IE3 Line A","facilityId":"'"$FAC"'"}')"
STATUS="$(last_status)"
check "S1 创建产线" 201 0 "$STATUS" "$BODY"
LINE3="$(jget "$BODY" lineId)"
echo "      lineId = $LINE3"
BODY="$(call POST "/ie/v1/lines/$LINE3/operations" '{"opSeqId":"10","operationName":"Feed","laborCount":"1"}')"
check "S1b 线工序(无CT)" 201 0 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/lines/$LINE3/operations" '{"opSeqId":"20","operationName":"Pack","laborCount":"2"}')"
check "S1c 线工序2(无CT)" 201 0 "$(last_status)" "$BODY"

# ── S2 工位抽样登记 ×3（WORKING×2 + IDLE_WAIT×1） ─────────────────────
# MON 为 YYYY-MM-DD（WFROM 已含 T00:00，此处须用 MON 拼完整时间戳）
BODY="$(call POST "/ie/v1/workstation-samples" '{"facilityId":"'"$FAC"'","lineId":"'"$LINE3"'","sampleStatus":"WS_SAMPLE_WORKING","sampleTime":"'"$MON"'T09:00:00","operatorUserLogin":"admin","remarks":"SMK IE3 s1"}')"
STATUS="$(last_status)"
check "S2 抽样登记 WORKING" 201 0 "$STATUS" "$BODY"
S1ID="$(jget "$BODY" sampleId)"
BODY="$(call POST "/ie/v1/workstation-samples" '{"facilityId":"'"$FAC"'","lineId":"'"$LINE3"'","sampleStatus":"WS_SAMPLE_WORKING","sampleType":"WS_SAMPLE_AUTO","sampleTime":"'"$MON"'T10:00:00","remarks":"SMK IE3 s2"}')"
check "S2b 抽样登记 AUTO" 201 0 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/workstation-samples" '{"facilityId":"'"$FAC"'","lineId":"'"$LINE3"'","sampleStatus":"WS_SAMPLE_IDLE_WAIT","sampleTime":"'"$MON"'T11:00:00","remarks":"SMK IE3 s3"}')"
check "S2c 抽样登记 IDLE_WAIT" 201 0 "$(last_status)" "$BODY"

# ── S3 抽样列表 + 状态聚合（workPct=66.67，statusSummary WORKING count=2 pct=66.67） ─
BODY="$(call GET "/ie/v1/workstation-samples?facilityId=$FAC" "")"
STATUS="$(last_status)"
check "S3 抽样列表" 200 0 "$STATUS" "$BODY"
WP="$(jget "$BODY" workPct)"
if [ "$WP" = "66.67" ]; then PASS=$((PASS + 1)); echo "PASS  S3b workPct=$WP"; else FAIL=$((FAIL + 1)); echo "FAIL  S3b workPct=$WP (期望 66.67)"; printf '%s\n' "$BODY" | head -c 400; echo; fi
# 提取 statusSummary 中 WORKING 的 count/pct（Jackson 输出带空格且多行，先压单行再宽松提取）
FLAT="$(printf '%s' "$BODY" | tr -d '\n\r')"
SS_COUNT="$(printf '%s' "$FLAT" | grep -oE '"WS_SAMPLE_WORKING"[[:space:]]*:[[:space:]]*\{[^}]*"count"[[:space:]]*:[[:space:]]*[0-9]+' | grep -oE '[0-9]+$' | head -1)"
SS_PCT="$(printf '%s' "$FLAT" | grep -oE '"WS_SAMPLE_WORKING"[[:space:]]*:[[:space:]]*\{[^}]*"pct"[[:space:]]*:[[:space:]]*[0-9.]+' | grep -oE '[0-9.]+$' | head -1)"
if [ "$SS_COUNT" = "2" ] && near "$SS_PCT" 66.67; then
    PASS=$((PASS + 1)); echo "PASS  S3c statusSummary WORKING count=$SS_COUNT pct=$SS_PCT"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S3c statusSummary 不符 count=$SS_COUNT pct=$SS_PCT (期望 2/66.67)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S4 抽样缺参/非法 → 42271/42267 ────────────────────────────────────
BODY="$(call POST "/ie/v1/workstation-samples" '{"sampleStatus":"WS_SAMPLE_WORKING","sampleTime":"'"$MON"'T09:00:00"}')"
STATUS="$(last_status)"
check "S4 抽样缺 facilityId" 422 42271 "$STATUS" "$BODY"
BODY="$(call POST "/ie/v1/workstation-samples" '{"facilityId":"'"$FAC"'","sampleStatus":"SLEEPING","sampleTime":"'"$MON"'T09:00:00"}')"
check "S4b 非法 sampleStatus" 422 42271 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/workstation-samples" '{"facilityId":"IE3S-NOFAC","sampleStatus":"WS_SAMPLE_WORKING","sampleTime":"'"$MON"'T09:00:00"}')"
check "S4c facility 不存在" 422 42267 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/workstation-samples" '{"sampleId":"IE3S-NOSAMPLE","sampleStatus":"WS_SAMPLE_WORKING"}')"
check "S4d 更新不存在" 404 40451 "$(last_status)" "$BODY"

# ── S5 线级 OEE（日历 2400min，停机 30 → run 2370 → availability 98.75；
#      无 CT → performance 100/performanceComputed=false；产量 good 250+rework 300 → quality 45.45） ─
BODY="$(call GET "/ie/v1/lines/$LINE3/oee?windowFrom=${WFROM}&windowThru=${WTHRU}" "")"
STATUS="$(last_status)"
check "S5 线级 OEE" 200 0 "$STATUS" "$BODY"
AV="$(jget "$BODY" availabilityPct)"
AM="$(jget "$BODY" availableMinutes)"
CAL="$(jget "$BODY" calendarConfigured)"
PC="$(jget "$BODY" performanceComputed)"
QP="$(jget "$BODY" qualityPct)"
OEE="$(jget "$BODY" oeePct)"
if near "$AV" 98.75 && near "$AM" 2400.00 && [ "$CAL" = "true" ] && [ "$PC" = "false" ] \
   && near "$QP" 45.45 && [ -n "$OEE" ]; then
    PASS=$((PASS + 1)); echo "PASS  S5b avail=$AV availMin=$AM cal=$CAL perfComputed=$PC quality=$QP"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S5b avail=$AV availMin=$AM cal=$CAL perfComputed=$PC quality=$QP (期望 98.75/2400.00/true/false/45.45)"; printf '%s\n' "$BODY" | head -c 600; echo
fi
BODY="$(call GET "/ie/v1/lines/IE3S-NOLINE/oee" "")"
STATUS="$(last_status)"
check "S5c 线不存在" 404 40446 "$STATUS" "$BODY"
BODY="$(call GET "/ie/v1/lines/$LINE3/oee?windowFrom=${WTHRU}&windowThru=${WFROM}" "")"
check "S5d 窗口倒置" 422 42270 "$(last_status)" "$BODY"

# ── S6 facility OEE 日历化（FAC 配日历 → 2400/true；FAC_PLAIN 无日历 → 回退自然 10080/false） ─
BODY="$(call GET "/ie/v1/facilities/$FAC/oee?windowFrom=${WFROM}&windowThru=${WTHRU}" "")"
STATUS="$(last_status)"
check "S6 facility OEE(日历)" 200 0 "$STATUS" "$BODY"
AM="$(jget "$BODY" availableMinutes)"
CAL="$(jget "$BODY" calendarConfigured)"
if near "$AM" 2400.00 && [ "$CAL" = "true" ]; then
    PASS=$((PASS + 1)); echo "PASS  S6b availableMinutes=$AM calendarConfigured=$CAL"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S6b availableMinutes=$AM cal=$CAL (期望 2400.00/true)"; printf '%s\n' "$BODY" | head -c 500; echo
fi
BODY="$(call GET "/ie/v1/facilities/$FAC_PLAIN/oee?windowFrom=${WFROM}&windowThru=${WTHRU}" "")"
STATUS="$(last_status)"
CODE="$(jget "$BODY" code)"
AM="$(jget "$BODY" availableMinutes)"
CAL="$(jget "$BODY" calendarConfigured)"
# 无产量 facility → 42270；若残留产量则 200。两条路径都验自然分钟回退 10080/false
if { [ "$STATUS" = "422" ] && [ "$CODE" = "42270" ]; } || { [ "$STATUS" = "200" ] && [ "$CODE" = "0" ]; }; then
    if near "$AM" 10080 && [ "$CAL" = "false" ]; then
        PASS=$((PASS + 1)); echo "PASS  S6c 无日历回退 availableMinutes=$AM cal=$CAL"
    else
        FAIL=$((FAIL + 1)); echo "FAIL  S6c availableMinutes=$AM cal=$CAL (期望 10080/false)"; printf '%s\n' "$BODY" | head -c 400; echo
    fi
else
    FAIL=$((FAIL + 1)); echo "FAIL  S6c 状态异常 HTTP $STATUS code $CODE"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S7 对账 MATERIAL_PRICE（actual=500×2.20=1100.00, std=500×2.00=1000.00, amount=100.00） ─
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD"'","varianceType":"MATERIAL_PRICE","workEffortId":"'"$WE_A"'","windowFrom":"'"$WFROM"'","windowThru":"'"$WTHRU"'","remarks":"SMK IE3 S7"}')"
STATUS="$(last_status)"
check "S7 对账 MATERIAL_PRICE" 201 0 "$STATUS" "$BODY"
AA="$(jget "$BODY" actualAmount)"
SA="$(jget "$BODY" stdAmount)"
AMT="$(jget "$BODY" amount)"
if near "$AA" 1100 && near "$SA" 1000 && near "$AMT" 100; then
    PASS=$((PASS + 1)); echo "PASS  S7b actual=$AA std=$SA amount=$AMT"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S7b actual=$AA std=$SA amount=$AMT (期望 1100/1000/100)"; printf '%s\n' "$BODY" | head -c 600; echo
fi
if printf '%s' "$BODY" | grep -qE '"actualFrom"[[:space:]]*:[[:space:]]*"CarpaiMesBatchIssue'; then
    PASS=$((PASS + 1)); echo "PASS  S7c sources 透明"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S7c sources 缺失"; printf '%s\n' "$BODY" | head -c 400; echo
fi
# S7d 重放同键 → 200 + recalculated=true
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD"'","varianceType":"MATERIAL_PRICE","workEffortId":"'"$WE_A"'","windowFrom":"'"$WFROM"'","windowThru":"'"$WTHRU"'"}')"
STATUS="$(last_status)"
check "S7d 对账 UPSERT 重算" 200 0 "$STATUS" "$BODY"
REC="$(jget "$BODY" recalculated)"
if [ "$REC" = "true" ]; then PASS=$((PASS + 1)); echo "PASS  S7e recalculated=$REC"; else FAIL=$((FAIL + 1)); echo "FAIL  S7e recalculated=$REC (期望 true)"; fi

# ── S8 对账 MATERIAL_QTY（actual=500×2.00, std=500×2.00 → amount=0） ──
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD"'","varianceType":"MATERIAL_QTY","workEffortId":"'"$WE_A"'","windowFrom":"'"$WFROM"'","windowThru":"'"$WTHRU"'"}')"
STATUS="$(last_status)"
check "S8 对账 MATERIAL_QTY" 201 0 "$STATUS" "$BODY"
AMT="$(jget "$BODY" amount)"
if near "$AMT" 0; then
    PASS=$((PASS + 1)); echo "PASS  S8b amount=$AMT (qty 相等)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S8b amount=$AMT (期望 0)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S9 对账 LABOR_EFF（actual=5h×40=200.00, std=0.5h/件×300=150h? 否：
#      stdHours=10min×1人/60×300件=50.0h → std=50×40=2000.00, amount=−1800.00） ──
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD"'","varianceType":"LABOR_EFF","workEffortId":"'"$WE_B"'","windowFrom":"'"$LWFROM"'","windowThru":"'"$LWTHRU"'"}')"
STATUS="$(last_status)"
check "S9 对账 LABOR_EFF" 201 0 "$STATUS" "$BODY"
AA="$(jget "$BODY" actualAmount)"
SA="$(jget "$BODY" stdAmount)"
AMT="$(jget "$BODY" amount)"
if near "$AA" 200 && near "$SA" 2000 && near "$AMT" -1800; then
    PASS=$((PASS + 1)); echo "PASS  S9b actual=$AA std=$SA amount=$AMT"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S9b actual=$AA std=$SA amount=$AMT (期望 200/2000/-1800)"; printf '%s\n' "$BODY" | head -c 600; echo
fi

# ── S10 对账 LABOR_RATE（rateActual=44：actual=5×44=220.00, std=5×40=200.00, amount=20.00） ─
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD"'","varianceType":"LABOR_RATE","workEffortId":"'"$WE_B"'","rateActual":"44.00","windowFrom":"'"$LWFROM"'","windowThru":"'"$LWTHRU"'"}')"
STATUS="$(last_status)"
check "S10 对账 LABOR_RATE" 201 0 "$STATUS" "$BODY"
AMT="$(jget "$BODY" amount)"
if near "$AMT" 20; then
    PASS=$((PASS + 1)); echo "PASS  S10b amount=$AMT (220−200)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S10b amount=$AMT (期望 20)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S11 对账缺源 → 42272（无消耗/无快照/无标准） ──────────────────────
BODY="$(call POST "/ie/v1/cost-variances/reconcile" '{"productId":"'"$PROD2"'","varianceType":"MATERIAL_PRICE","windowFrom":"'"$WFROM"'","windowThru":"'"$WTHRU"'"}')"
STATUS="$(last_status)"
check "S11 缺实际侧数据" 422 42272 "$STATUS" "$BODY"

# ── S12 动作库：创建 201 / 重复 40925 / 非正 42271 / 更新不存在 40452 ──
BODY="$(call POST "/ie/v1/action-stds" '{"actionCode":"IE3S-T110","actionName":"Pick part","standardTime":"0.5","actionGroup":"MTM_HAND"}')"
STATUS="$(last_status)"
check "S12 创建动作标准" 201 0 "$STATUS" "$BODY"
ASTD="$(jget "$BODY" actionStdId)"
echo "      actionStdId = $ASTD"
BODY="$(call POST "/ie/v1/action-stds" '{"actionCode":"IE3S-T110","actionName":"Pick part","standardTime":"0.5"}')"
check "S12b actionCode 重复" 409 40925 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/action-stds" '{"actionCode":"IE3S-T220","standardTime":"0"}')"
check "S12c standardTime 非正" 422 42271 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/action-stds" '{"actionStdId":"IE3S-NOACT","remarks":"x"}')"
check "S12d 更新不存在" 404 40452 "$(last_status)" "$BODY"

# ── S13 动作库：更新 + 单查 + 列表过滤 ─────────────────────────────────
BODY="$(call POST "/ie/v1/action-stds" '{"actionStdId":"'"$ASTD"'","standardTime":"0.75","remarks":"SMK IE3 updated"}')"
STATUS="$(last_status)"
check "S13 更新动作标准" 200 0 "$STATUS" "$BODY"
ST="$(jget "$BODY" standardTime)"
if near "$ST" 0.75; then PASS=$((PASS + 1)); echo "PASS  S13b standardTime=$ST"; else FAIL=$((FAIL + 1)); echo "FAIL  S13b standardTime=$ST (期望 0.75)"; fi
BODY="$(call GET "/ie/v1/action-stds/$ASTD" "")"
STATUS="$(last_status)"
check "S13c 单查(按ID)" 200 0 "$STATUS" "$BODY"
CNT="$(jget "$BODY" count)"
if [ "$CNT" = "1" ]; then PASS=$((PASS + 1)); echo "PASS  S13d count=$CNT"; else FAIL=$((FAIL + 1)); echo "FAIL  S13d count=$CNT (期望 1)"; fi
BODY="$(call GET "/ie/v1/action-stds?actionGroup=MTM_HAND" "")"
STATUS="$(last_status)"
check "S13e 列表过滤" 200 0 "$STATUS" "$BODY"
BODY="$(call GET "/ie/v1/action-stds?actionCode=IE3S-NOACT9" "")"
check "S13f 单查(按码)不存在" 404 40452 "$(last_status)" "$BODY"

rm -f "$SFILE"
echo
echo "IE3 smoke: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] || exit 1
