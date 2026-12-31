#!/usr/bin/env bash
# IE2 产线拓扑/线平衡/OEE/人效/成本差异/防错/TPM 冒烟（REST /rest/carpai/ie/v1/*，管理端 JWT）
# 前提：本地 OFBiz 运行中（https://localhost:8443）；前置造数 ie2-seed.cjs（WorkEffort/MES 同步/工时回传）。
# 用法：bash plugins/carpai-erp-bridge/smoke/ie2-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
set -uo pipefail

BASE="${IE_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
PRODUCT="${IE2_SMOKE_PRODUCT:-CTN-001}"
FACILITY="${IE_SMOKE_FACILITY:-CARPAI_FAC_STL_01}"
WE="${IE2_SMOKE_WE:-SMK-IE2-WE-1}"
PASS=0
FAIL=0
SFILE="$(mktemp -t ie2_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
if [ -z "$TOKEN" ]; then
    echo "FATAL: 无法换取 JWT token（OFBiz 未就绪或凭证错误）"
    exit 1
fi
echo "JWT token acquired"

call() { # method path body
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t ie2_smoke_body.XXXX)"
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

D="$(date -d 'yesterday' +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
DT="${D}T"
# 用日期串避免 T 在 URL 中被当作转义
WFROM="${DT}00:00"
# 窗口 = 昨日 00:00 → 今日 00:00（1440min 整日）
D2="$(date -d "$D +1 day" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
WTHRU="${D2}T00:00"

# ── S0 未授权拒绝（无 Bearer） ─────────────────────────────────────────
STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/ie/v1/lines")"
if [ "$STATUS" = "401" ]; then PASS=$((PASS + 1)); echo "PASS  S0 无 Bearer 拒绝 (HTTP 401)"; else FAIL=$((FAIL + 1)); echo "FAIL  S0 (HTTP $STATUS, 期望 401)"; fi

# ── S1 创建产线（节拍自动计算：480/240=2.000000） ─────────────────────
BODY="$(call POST "/ie/v1/lines" '{"lineName":"SMK IE2 Line A","facilityId":"'"$FACILITY"'","availableMinutesPerDay":"480","dailyDemand":"240"}')"
STATUS="$(last_status)"
check "S1 创建产线(节拍=480/240)" 201 0 "$STATUS" "$BODY"
LINE1="$(jget "$BODY" lineId)"
echo "      lineId = $LINE1"
TAKT="$(jget "$BODY" taktMinutesPerPiece)"
if [ "$TAKT" = "2.000000" ] || [ "$TAKT" = "2.0" ] || [ "$TAKT" = "2" ]; then
    PASS=$((PASS + 1)); echo "PASS  S1b 节拍自动计算 takt=$TAKT"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S1b takt=$TAKT (期望 2.000000)"; printf '%s\n' "$BODY" | head -c 300; echo
fi

# ── S2 线工序 ×3（CT 1.0 / 2.0 / 1.5 → 平衡率 4.5/(3×2.0)=75.00） ──────
BODY="$(call POST "/ie/v1/lines/$LINE1/operations" '{"opSeqId":"10","operationName":"Feed","cycleTimeStd":"1.0","laborCount":"1"}')"
STATUS="$(last_status)"
check "S2 线工序 op10" 201 0 "$STATUS" "$BODY"
BODY="$(call POST "/ie/v1/lines/$LINE1/operations" '{"opSeqId":"20","operationName":"Machine","cycleTimeStd":"2.0","laborCount":"2"}')"
check "S2b 线工序 op20" 201 0 "$(last_status)" "$BODY"
BODY="$(call POST "/ie/v1/lines/$LINE1/operations" '{"opSeqId":"30","operationName":"Assemble","cycleTimeStd":"1.5"}')"
check "S2c 线工序 op30" 201 0 "$(last_status)" "$BODY"

# ── S3 同序冲突 → 40924 ───────────────────────────────────────────────
BODY="$(call POST "/ie/v1/lines/$LINE1/operations" '{"opSeqId":"20","operationName":"Dup","cycleTimeStd":"1.0"}')"
STATUS="$(last_status)"
check "S3 线工序同序冲突" 409 40924 "$STATUS" "$BODY"

# ── S4 线平衡率（75.00，瓶颈 op20，maxCT 2.0 > takt 2.0? 否 → false） ─
BODY="$(call GET "/ie/v1/lines/$LINE1/balance" "")"
STATUS="$(last_status)"
check "S4 线平衡" 200 0 "$STATUS" "$BODY"
BP="$(jget "$BODY" balancePct)"
BN="$(jget "$BODY" bottleneckOpSeqId)"
if [ "$BP" = "75.00" ] && [ "$BN" = "20" ]; then
    PASS=$((PASS + 1)); echo "PASS  S4b balancePct=$BP bottleneck=$BN"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S4b balancePct=$BP bottleneck=$BN (期望 75.00/20)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S5 空线平衡 → 42268 ───────────────────────────────────────────────
BODY="$(call POST "/ie/v1/lines" '{"lineName":"SMK IE2 Line Empty","facilityId":"'"$FACILITY"'"}')"
LINE2="$(jget "$BODY" lineId)"
BODY="$(call GET "/ie/v1/lines/$LINE2/balance" "")"
STATUS="$(last_status)"
check "S5 空线平衡不可计算" 422 42268 "$STATUS" "$BODY"

# ── S6 OEE（昨日窗口 00:00-24:00=1440min；停机由 ie2-seed.cjs 造数：
#      09:00-10:00(60min)+09:30-10:30(重叠30min) 并集 90min → run=1350 → 93.75%；
#      good=78 scrap=1 rework=1 → quality=97.50；ΣCT=4.5 → 理论应产 300 → perf=26.00） ─
BODY="$(call GET "/ie/v1/facilities/$FACILITY/oee?windowFrom=${WFROM}&windowThru=${WTHRU}&lineId=$LINE1" "")"
STATUS="$(last_status)"
check "S6 OEE 三因子" 200 0 "$STATUS" "$BODY"
AV="$(jget "$BODY" availabilityPct)"
QP="$(jget "$BODY" qualityPct)"
OEE="$(jget "$BODY" oeePct)"
PC="$(jget "$BODY" performanceComputed)"
# availability 完全由造数停机决定（并集 90/1440）→ 硬断言 93.75；
# quality/performance 受窗口内既有 MES sync 行影响（环境残留）→ 只验结构：
# 良率区间 (0,100]、OEE 区间 (0,100]、性能因子已计算（lineId 有 CT）
if [ "$AV" = "93.75" ] && [ -n "$OEE" ] && [ "$PC" = "true" ] \
   && awk "BEGIN{exit !($QP>0 && $QP<=100 && $OEE>0 && $OEE<=100)}"; then
    PASS=$((PASS + 1)); echo "PASS  S6b availability=$AV quality=$QP oee=$OEE perfComputed=$PC"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S6b availability=$AV quality=$QP oee=$OEE perfComputed=$PC (期望 availability=93.75 且各因子在 (0,100])"; printf '%s\n' "$BODY" | head -c 500; echo
fi

# ── S7 OEE 无数据窗口 → 422（远期窗口：无停机无产量，42270 数据非法；
#      若远期恰有残留数据则回 200 合法） ───────────────────────────────
BODY="$(call GET "/ie/v1/facilities/$FACILITY/oee?windowFrom=2000-01-01T00:00&windowThru=2000-01-02T00:00" "")"
STATUS="$(last_status)"
CODE="$(jget "$BODY" code)"
if { [ "$STATUS" = "422" ] && [ "$CODE" = "42270" ]; } || { [ "$STATUS" = "200" ] && [ "$CODE" = "0" ]; }; then
    PASS=$((PASS + 1)); echo "PASS  S7 OEE 无数据窗口 (HTTP $STATUS code $CODE)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S7 OEE 无数据窗口 (HTTP $STATUS code $CODE, 期望 422/42270 或 200/0)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S8 人效成功路径（造数产品：ACTIVE 路线 12.5min×2人 → 标准件时 0.416667h；
#      产量 200 → stdHours=83.3333；实际 3.5h → 2380.95%；人工成本=3.5×45=157.50） ─
BODY="$(call GET "/ie/v1/products/SMK-IE2-PROD-1/labor-efficiency?windowFrom=${WFROM}&windowThru=${WTHRU}" "")"
STATUS="$(last_status)"
check "S8 人效(造数产品)" 200 0 "$STATUS" "$BODY"
EF="$(jget "$BODY" efficiencyPct)"
LC="$(jget "$BODY" laborCost)"
if [ "$EF" = "2380.95" ] && { [ "$LC" = "157.50" ] || [ "$LC" = "157.5" ]; }; then
    PASS=$((PASS + 1)); echo "PASS  S8b efficiencyPct=$EF laborCost=$LC"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S8b efficiencyPct=$EF laborCost=$LC (期望 2380.95/157.50)"; printf '%s\n' "$BODY" | head -c 500; echo
fi
# S8c 无 MES 工单产品 → 42269
# 无 MES 工单产品（CarpaiMesWorkOrderSync 无行）→ 42269；CTN-001 无 ACTIVE 路线时同样 42269
BODY="$(call GET "/ie/v1/products/$PRODUCT/labor-efficiency?windowFrom=${WFROM}&windowThru=${WTHRU}" "")"
STATUS="$(last_status)"
check "S8c 人效(无工单/无路线→42269)" 422 42269 "$STATUS" "$BODY"

# ── S9 成本差异：LABOR_EFF 自动推导（造数产品有 ACTIVE 路线 12.5min×2人=0.416667h/件，
#      工单产量 200 → stdHours=83.333333；rate=45 → stdAmount=3750.00；amount=1500−3750=−2250.00） ─
BODY="$(call POST "/ie/v1/cost-variances" '{"productId":"SMK-IE2-PROD-1","varianceType":"LABOR_EFF","actualAmount":"1500.00","workEffortId":"'"$WE"'","remarks":"SMK IE2 S9"}')"
STATUS="$(last_status)"
check "S9 LABOR_EFF 自动推导" 201 0 "$STATUS" "$BODY"
SA="$(jget "$BODY" stdAmount)"
if [ "$SA" = "3750.00" ] || [ "$SA" = "3750.000000" ] || [ "$SA" = "3750.0" ] || [ "$SA" = "3750" ]; then
    PASS=$((PASS + 1)); echo "PASS  S9b stdAmount=$SA (推导=83.333333×45)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S9b stdAmount=$SA (期望 3750.00)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S10 成本差异：显式 std/actual（OVERHEAD：1000 vs 1250 → amount=250） ─
BODY="$(call POST "/ie/v1/cost-variances" '{"productId":"SMK-IE2-PROD-1","varianceType":"OVERHEAD","stdAmount":"1000.00","actualAmount":"1250.00","workEffortId":"'"$WE"'","asOfDate":"'"$D"'","remarks":"SMK IE2 S10"}')"
STATUS="$(last_status)"
check "S10 登记 OVERHEAD 差异" 201 0 "$STATUS" "$BODY"
AMT="$(jget "$BODY" amount)"
if [ "$AMT" = "250.00" ] || [ "$AMT" = "250.000000" ] || [ "$AMT" = "250.0" ] || [ "$AMT" = "250" ]; then
    PASS=$((PASS + 1)); echo "PASS  S10b amount=$AMT (1250−1000)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S10b amount=$AMT (期望 250)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S11 重算覆盖（同键 actual=1300 → amount=300，recalculated=true） ──
BODY="$(call POST "/ie/v1/cost-variances" '{"productId":"SMK-IE2-PROD-1","varianceType":"OVERHEAD","stdAmount":"1000.00","actualAmount":"1300.00","workEffortId":"'"$WE"'","remarks":"SMK IE2 S10"}')"
STATUS="$(last_status)"
check "S11 差异 UPSERT 重算" 200 0 "$STATUS" "$BODY"
AMT="$(jget "$BODY" amount)"
REC="$(jget "$BODY" recalculated)"
if { [ "$AMT" = "300.00" ] || [ "$AMT" = "300.000000" ] || [ "$AMT" = "300.0" ] || [ "$AMT" = "300" ]; } && [ "$REC" = "true" ]; then
    PASS=$((PASS + 1)); echo "PASS  S11b amount=$AMT recalculated=$REC"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S11b amount=$AMT recalculated=$REC (期望 300/true)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S12 差异列表 + totalAmount（S9 −2250.00 + S11 重算后 300.00 = −1950.00） ─
BODY="$(call GET "/ie/v1/cost-variances?productId=SMK-IE2-PROD-1" "")"
STATUS="$(last_status)"
check "S12 差异列表" 200 0 "$STATUS" "$BODY"
TA="$(jget "$BODY" totalAmount)"
if [ "$TA" = "-1950.00" ] || [ "$TA" = "-1950.000000" ] || [ "$TA" = "-1950.0" ] || [ "$TA" = "-1950" ]; then
    PASS=$((PASS + 1)); echo "PASS  S12b totalAmount=$TA (−2250+300)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S12b totalAmount=$TA (期望 -1950.00)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S13 防错检查点创建（TORQUE，failureAction=STOP_LINE） ─────────────
BODY="$(call POST "/ie/v1/poka-yokes" '{"lineId":"'"$LINE1"'","opSeqId":"20","checkType":"TORQUE","checkItemName":"Motor bolt torque","failureAction":"STOP_LINE"}')"
STATUS="$(last_status)"
check "S13 创建防错检查点" 201 0 "$STATUS" "$BODY"
CKPT="$(jget "$BODY" checkpointId)"
echo "      checkpointId = $CKPT"

# ── S14 防错执行 FAIL → failCount=1 且回 failureAction=STOP_LINE ──────
BODY="$(call POST "/ie/v1/poka-yokes" '{"checkpointId":"'"$CKPT"'","lastCheckResult":"CHECK_RESULT_FAIL"}')"
STATUS="$(last_status)"
check "S14 防错执行 FAIL" 200 0 "$STATUS" "$BODY"
FC="$(jget "$BODY" failCount)"
FA="$(jget "$BODY" failureActionOnFail)"
if [ "$FC" = "1" ] && [ "$FA" = "STOP_LINE" ]; then
    PASS=$((PASS + 1)); echo "PASS  S14b failCount=$FC failureActionOnFail=$FA"
else
    FAIL=$((FAIL + 1)); echo "FAIL  S14b failCount=$FC action=$FA (期望 1/STOP_LINE)"; printf '%s\n' "$BODY" | head -c 400; echo
fi

# ── S15 防错同键冲突 → 40924 ─────────────────────────────────────────
BODY="$(call POST "/ie/v1/poka-yokes" '{"lineId":"'"$LINE1"'","opSeqId":"20","checkType":"TORQUE"}')"
STATUS="$(last_status)"
check "S15 防错同键冲突" 409 40924 "$STATUS" "$BODY"

# ── S16 TPM 点检登记（WEEKLY → next = today+7d） ──────────────────────
BODY="$(call POST "/ie/v1/inspections" '{"facilityId":"'"$FACILITY"'","periodType":"WEEKLY","checkItemName":"Spindle vibration"}')"
STATUS="$(last_status)"
check "S16 点检登记 WEEKLY" 201 0 "$STATUS" "$BODY"
INSP="$(jget "$BODY" inspectionId)"
ND="$(jget "$BODY" nextInspectionDate)"
EXPECT_NEXT="$(date -d '+7 days' +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
case "$ND" in
    "$EXPECT_NEXT"*) PASS=$((PASS + 1)); echo "PASS  S16b nextInspectionDate=$ND (today+7d=$EXPECT_NEXT)" ;;
    *) FAIL=$((FAIL + 1)); echo "FAIL  S16b nextInspectionDate=$ND (期望前缀 $EXPECT_NEXT)"; printf '%s\n' "$BODY" | head -c 400; echo ;;
esac

# ── S17 点检执行 OK → lastInspectionDate 回填 ─────────────────────────
BODY="$(call POST "/ie/v1/inspections" '{"inspectionId":"'"$INSP"'","result":"INSPECT_RESULT_OK","operatorUserLogin":"admin"}')"
STATUS="$(last_status)"
check "S17 点检执行 OK" 200 0 "$STATUS" "$BODY"
LI="$(jget "$BODY" lastInspectionDate)"
TODAY="$(date +%Y-%m-%d)"
case "$LI" in
    "$TODAY"*) PASS=$((PASS + 1)); echo "PASS  S17b lastInspectionDate=$LI (today)" ;;
    *) FAIL=$((FAIL + 1)); echo "FAIL  S17b lastInspectionDate=$LI (期望 today=$TODAY)"; printf '%s\n' "$BODY" | head -c 400; echo ;;
esac

# ── S18 点检列表 dueWithinDays=7（应含刚登记的 next=today+7d? 边界 ≤ → 含） ─
BODY="$(call GET "/ie/v1/inspections?facilityId=$FACILITY&dueWithinDays=7" "")"
STATUS="$(last_status)"
check "S18 点检缺检预警列表" 200 0 "$STATUS" "$BODY"
if printf '%s' "$BODY" | grep -q "$INSP"; then PASS=$((PASS + 1)); echo "PASS  S18b 列表包含 $INSP"; else FAIL=$((FAIL + 1)); echo "FAIL  S18b 列表未包含 $INSP"; fi

# ── S19 缺参 → 42267 ─────────────────────────────────────────────────
BODY="$(call POST "/ie/v1/lines" '{"facilityId":"'"$FACILITY"'"}')"
STATUS="$(last_status)"
check "S19 建线缺 lineName" 422 42267 "$STATUS" "$BODY"
BODY="$(call POST "/ie/v1/cost-variances" '{"productId":"'"$PRODUCT"'","varianceType":"MATERIAL_PRICE","actualAmount":"100.00"}')"
STATUS="$(last_status)"
check "S19b 差异缺 stdAmount" 422 42267 "$STATUS" "$BODY"

# ── S20 非法枚举 → 42267 ──────────────────────────────────────────────
BODY="$(call POST "/ie/v1/poka-yokes" '{"lineId":"'"$LINE1"'","opSeqId":"90","checkType":"MAGNETISM"}')"
STATUS="$(last_status)"
check "S20 非法 checkType" 422 42267 "$STATUS" "$BODY"
BODY="$(call POST "/ie/v1/inspections" '{"facilityId":"'"$FACILITY"'","periodType":"HOURLY"}')"
STATUS="$(last_status)"
check "S20b 非法 periodType" 422 42267 "$STATUS" "$BODY"

# ── S21 产线不存在 → 40446 ────────────────────────────────────────────
BODY="$(call GET "/ie/v1/lines/SMK-NOT-EXIST-1" "")"
STATUS="$(last_status)"
check "S21 产线不存在" 404 40446 "$STATUS" "$BODY"

# ── S22 点检记录不存在 → 40449 ────────────────────────────────────────
BODY="$(call POST "/ie/v1/inspections" '{"inspectionId":"SMK-NOT-EXIST-1","result":"INSPECT_RESULT_OK"}')"
STATUS="$(last_status)"
check "S22 点检记录不存在" 404 40449 "$STATUS" "$BODY"

# ── S23 线详情（含 operations 展开 3 条） ─────────────────────────────
BODY="$(call GET "/ie/v1/lines/$LINE1" "")"
STATUS="$(last_status)"
check "S23 线详情" 200 0 "$STATUS" "$BODY"
OPCNT="$(printf '%s' "$BODY" | grep -o '"opSeqId"' | wc -l | tr -d ' ')"
if [ "$OPCNT" = "3" ]; then PASS=$((PASS + 1)); echo "PASS  S23b 工序展开 $OPCNT 条"; else FAIL=$((FAIL + 1)); echo "FAIL  S23b 工序数=$OPCNT (期望 3)"; fi

rm -f "$SFILE"
echo
echo "IE2 smoke: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] || exit 1
