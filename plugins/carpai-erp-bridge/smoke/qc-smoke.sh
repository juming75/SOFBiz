#!/usr/bin/env bash
# 检验流程引擎冒烟（REST /rest/carpai/qc/v1/*，管理端 JWT：Basic 换 token 后 Bearer 调用）
# 前提：本地 OFBiz 运行中（https://localhost:8443），seed 已加载 QC 安全组与演示 SKU（CTN-001）。
# 用法：bash plugins/carpai-erp-bridge/smoke/qc-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
# 覆盖：JWT 换发/未授权拒绝/方案 CRUD+版本冲突 40919/建单抽样/开始/分批提交定稿 QC_PASSED/
#       FAIL 判定 QC_FAILED/处置 PROPOSED→APPROVED→EXECUTED 回填 QC_DISPOSITIONED/看板聚合。
set -uo pipefail

BASE="${MES_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
PASS=0
FAIL=0
SFILE="$(mktemp -t qc_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"

call() { # method path body -> stdout=响应体；HTTP 状态 -> $SFILE
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t qc_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}/rest/carpai${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "Authorization: Bearer ${TOKEN}" \
        ${body:+-d "$body"} > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

jget() { # json 字段名 -> 最后一个匹配值（字符串或标量）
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

echo "== QC inspection engine smoke ${BASE} =="
RUN_TAG="$(date +%s)"  # 方案版本号按秒取新，保证脚本可重复执行

# 预清理：停用历史 ACTIVE 的 IQC/CTN-001 方案（同类型同产品仅允许一个 ACTIVE）
ACTIVE_BODY="$(call GET "/qc/v1/plans?statusId=QC_PLAN_ACTIVE&inspectionType=IQC&productId=CTN-001&pageIndex=1&pageSize=50" "")"
for OLD_ID in $(printf '%s' "$ACTIVE_BODY" | grep -o '"planId" *: *"[^"]*"' | sed 's/.*"planId" *: *"\([^"]*\)"/\1/'); do
    call POST "/qc/v1/plans/${OLD_ID}/disable" "" > /dev/null
    echo "INFO  disabled legacy active plan ${OLD_ID}"
done

# 0. 未授权拒绝（无 Bearer）
NOAUTH_STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/qc/v1/plans")"
if [ "$NOAUTH_STATUS" = "401" ]; then
    PASS=$((PASS + 1)); echo "PASS  unauthorized rejected (HTTP 401)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  unauthorized rejected (HTTP $NOAUTH_STATUS, expect 401)"
fi

# 1. 方案列表
BODY="$(call GET "/qc/v1/plans" "")"
check "plan list" 200 0 "$(last_status)" "$BODY"

# 2. 建方案（FIXED 抽样 2，挂演示 SKU CTN-001）
BODY="$(call POST "/qc/v1/plans" '{"planName":"Smoke IQC Plan","inspectionType":"IQC","productId":"CTN-001","samplingType":"FIXED","sampleQty":"2","aqlCode":"1.0","planVersion":"'"${RUN_TAG}"'","items":[{"itemName":"Appearance","itemType":"APPEARANCE"}]}')"
check "create plan" 201 0 "$(last_status)" "$BODY"
PLAN_ID="$(jget "$BODY" planId)"

# 3. 版本冲突 40919（同类型/产品/版本重复提交）
BODY="$(call POST "/qc/v1/plans" '{"planName":"Smoke IQC Plan","inspectionType":"IQC","productId":"CTN-001","samplingType":"FIXED","sampleQty":"2","planVersion":"'"${RUN_TAG}"'"}')"
check "plan version conflict 40919" 409 40919 "$(last_status)" "$BODY"

# 4. 启用方案
BODY="$(call POST "/qc/v1/plans/${PLAN_ID}/activate" "")"
check "activate plan" 200 0 "$(last_status)" "$BODY"

# 5. 建检验单（FIXED sampleQty=2）
BODY="$(call POST "/qc/v1/orders" '{"inspectionType":"IQC","sourceType":"MANUAL","productId":"CTN-001","sourceQty":"100","planId":"'"${PLAN_ID}"'","facilityId":"CARPAI_FAC_STL_01"}')"
check "create order" 201 0 "$(last_status)" "$BODY"
INSPECTION_ID="$(jget "$BODY" inspectionId)"
hit "sample qty = 2" "$BODY" '"sampleQty" *: *2'

# 6. 开始检验
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID}/start" "")"
check "start order" 200 0 "$(last_status)" "$BODY"
hit "QC_IN_PROGRESS" "$BODY" '"statusId" *: *"QC_IN_PROGRESS"'

# 7. 分批提交（第 1 行，未达 sampleQty 不定稿）
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID}/result" '{"records":[{"itemName":"Appearance","verdict":"PASS"}]}')"
check "batch submit 1" 200 0 "$(last_status)" "$BODY"
hit "not finalized" "$BODY" '"finalized" *: *false'

# 8. 第 2 行 → 自动定稿 QC_PASSED
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID}/result" '{"records":[{"itemName":"Size","verdict":"PASS"}]}')"
check "batch submit 2 finalize" 200 0 "$(last_status)" "$BODY"
hit "QC_PASSED" "$BODY" '"statusId" *: *"QC_PASSED"'
hit "finalized" "$BODY" '"finalized" *: *true'

# 9. 终态单拒绝再提交 40919
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID}/result" '{"records":[{"itemName":"Extra","verdict":"PASS"}]}')"
check "terminal resubmit 40919" 409 40919 "$(last_status)" "$BODY"

# 10. 第二单 FAIL 判定
BODY="$(call POST "/qc/v1/orders" '{"inspectionType":"IQC","sourceType":"MANUAL","productId":"CTN-001","sourceQty":"100","planId":"'"${PLAN_ID}"'","facilityId":"CARPAI_FAC_STL_01"}')"
INSPECTION_ID2="$(jget "$BODY" inspectionId)"
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID2}/result" '{"records":[{"itemName":"IncomingCheck","verdict":"FAIL","defectCode":"D_SMOKE","defectQty":2}],"completed":"true"}')"
check "FAIL verdict" 200 0 "$(last_status)" "$BODY"
hit "QC_FAILED" "$BODY" '"statusId" *: *"QC_FAILED"'

# 11. 处置单：创建 → 审批 → 执行 → 检验单 QC_DISPOSITIONED
BODY="$(call POST "/qc/v1/orders/${INSPECTION_ID2}/dispositions" '{"dispositionType":"REWORK","qtyToRework":"2","reason":"Smoke rework"}')"
check "create disposition" 201 0 "$(last_status)" "$BODY"
DISP_ID="$(jget "$BODY" dispositionId)"
BODY="$(call POST "/qc/v1/dispositions/${DISP_ID}/decide" '{"decision":"APPROVED","remarks":"OK"}')"
check "decide disposition" 200 0 "$(last_status)" "$BODY"
BODY="$(call POST "/qc/v1/dispositions/${DISP_ID}/execute" "")"
check "execute disposition" 200 0 "$(last_status)" "$BODY"
hit "QC_DISPOSITIONED" "$BODY" '"orderStatusId" *: *"QC_DISPOSITIONED"'

# 12. 看板与列表
BODY="$(call GET "/qc/v1/dashboard?facilityId=CARPAI_FAC_STL_01" "")"
check "qc dashboard" 200 0 "$(last_status)" "$BODY"
hit "defect Pareto D_SMOKE" "$BODY" '"defectCode" *: *"D_SMOKE"'
BODY="$(call GET "/qc/v1/orders?statusId=QC_ACTIVE" "")"
check "active order list" 200 0 "$(last_status)" "$BODY"

# 13. 切片 2/3 分析端：SPC 控制图 / 过程能力 / AQL 批次判定与列表
BODY="$(call GET "/qc/v1/analysis/control-chart?chartType=I_MR&inspectionType=IQC&facilityId=CARPAI_FAC_STL_01&itemName=Size" "")"
check "control chart I_MR" 200 0 "$(last_status)" "$BODY"
hit "chartType I_MR" "$BODY" '"chartType" *: *"I_MR"'
BODY="$(call GET "/qc/v1/analysis/capability?inspectionType=IQC&facilityId=CARPAI_FAC_STL_01&itemName=Size&usl=15&lsl=5" "")"
check "capability" 200 0 "$(last_status)" "$BODY"
hit "capability Cp" "$BODY" '"Cp"'
BODY="$(call POST "/qc/v1/analysis/judge-lot" '{"inspectionType":"IQC","productId":"CTN-001","facilityId":"CARPAI_FAC_STL_01","aql":"1.0","lotSize":"125","defectQty":0}')"
check "judge lot" 200 0 "$(last_status)" "$BODY"
hit "judge lot severity" "$BODY" '"severity"'
BODY="$(call GET "/qc/v1/analysis/judge-lots?productId=CTN-001&inspectionType=IQC&aql=1.0&limit=5" "")"
check "judge lot list" 200 0 "$(last_status)" "$BODY"
hit "judge lot total" "$BODY" '"total"'

echo "== done: PASS=${PASS} FAIL=${FAIL} =="
[ "$FAIL" -eq 0 ] || exit 1
