#!/usr/bin/env bash
# MES 集成冒烟（docs/mes-contract-extracted.txt + contracts/mappings/mes-integration.md）
# 前提：本地 OFBiz 运行中（https://localhost:8443），config/carpai-bridge.properties
#       已配置 carpai.mes.api.key/secret（本地开发凭证），carpai.mes.endpoint 留空（fail-closed）。
# 用法：bash plugins/carpai-erp-bridge/smoke/mes-smoke.sh [WORK_EFFORT_ID]
#   WORK_EFFORT_ID 默认 WO-2026-1201（CarpaiProductionDemoData 演示工单）。
# 覆盖：签名放行/坏签名 40107/幂等重放 40917/幂等冲突/40434/40435/
#       守恒偏差 DEVIATION/完工推进 COMPLETED/webhook ACK+eventId 重放/下发 fail-closed 50205。
set -uo pipefail

BASE="${MES_SMOKE_BASE:-https://localhost:8443}"
API_PREFIX="/rest/carpai/mes/v1"   # 签名用完整物理路径（契约 §2.2：PATH 含 /rest/carpai/mes/v1 前缀）
KEY="${CARPAI_MES_API_KEY:-mes_dev_key_local}"
SECRET="${CARPAI_MES_API_SECRET:-mes_dev_secret_local_0987654321}"
WO_ID="${1:-WO-2026-1201}"
PASS=0
FAIL=0
SFILE="$(mktemp -t mes_smoke_status.XXXX)"   # call() 把 HTTP 状态写到这里（子 shell 外可见）

sign() { # method path body -> 三行：ts nonce sig
    local method="$1" path="$2" body="$3"
    local ts nonce sha
    ts="$(date +%s)"
    nonce="$(openssl rand -hex 8)"
    sha="$(printf '%s' "$body" | openssl dgst -sha256 | awk '{print $NF}')"
    printf '%s\n%s\n%s' "$ts" "$nonce" \
        "$(printf '%s\n%s\n%s\n%s\n%s' "$method" "$path" "$ts" "$nonce" "$sha" \
            | openssl dgst -sha256 -hmac "$SECRET" -binary | openssl base64)"
}

call() { # method path body -> stdout=响应体；HTTP 状态 -> $SFILE
    local method="$1" path="$2" body="$3" hdr bfile
    hdr="$(sign "$method" "${API_PREFIX}${path}" "$body")"
    bfile="$(mktemp -t mes_smoke_body.XXXX)"
    curl -sk -o "$bfile" -w '%{http_code}' -X "$method" "${BASE}${API_PREFIX}${path}" \
        -H 'Content-Type: application/json; charset=utf-8' \
        -H "X-Api-Key: $KEY" \
        -H "X-Timestamp: $(sed -n '1p' <<<"$hdr")" \
        -H "X-Nonce: $(sed -n '2p' <<<"$hdr")" \
        -H "X-Signature: $(sed -n '3p' <<<"$hdr")" \
        ${body:+-d "$body"} > "$SFILE"
    cat "$bfile"
    rm -f "$bfile"
}

last_status() { cat "$SFILE"; }

check() { # name expected_status expected_code actual_status body
    local name="$1" want_status="$2" want_code="$3" got_status="$4" body="$5" got_code
    got_code="$(printf '%s' "$body" | sed -n 's/.*"code" *: *"\{0,1\}\([0-9]\{1,5\}\)"\{0,1\}.*/\1/p' | head -1)"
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

mark() { # name condition_outcome(0/1)
    if [ "$2" -eq 0 ]; then
        PASS=$((PASS + 1))
        echo "PASS  $1"
    else
        FAIL=$((FAIL + 1))
        echo "FAIL  $1"
    fi
}

completion_body() { # reportId fg scrap ts posted
    printf '{"woId":"MES-SMOKE-1","reportId":"%s","finishedGoodQty":%s,"scrapQty":%s,"reworkQty":0,"transactionDate":"%s","postedToInventory":%s,"lotId":"LOT-SMOKE-1"}' \
        "$1" "$2" "$3" "$4" "$5"
}

echo "=== MES 冒烟：workEffortId=$WO_ID base=$BASE ==="
TS1='2027-01-04T17:20:00+08:00'
B1="$(completion_body "RP-SM-1" 100 5 "$TS1" true)"
PATH1="/work-orders/${WO_ID}/completion"

# 1 正确签名放行
OUT=$(call POST "$PATH1" "$B1")
check "完工回传(签名放行)" 200 0 "$(last_status)" "$OUT"

# 2 坏签名
TSNOW="$(date +%s)"
BAD_OUT=$(curl -sk -w '\n%{http_code}' -X POST "${BASE}${API_PREFIX}${PATH1}" \
    -H 'Content-Type: application/json' -H "X-Api-Key: $KEY" \
    -H "X-Timestamp: $TSNOW" -H 'X-Nonce: badsig-nonce-1' -H 'X-Signature: AAAA' -d "$B1")
check "坏签名" 401 40107 "${BAD_OUT##*$'\n'}" "${BAD_OUT%$'\n'*}"

# 3 幂等重放（同幂等键 + 同报文，新 nonce）
OUT=$(call POST "$PATH1" "$B1")
check "幂等重放" 409 40917 "$(last_status)" "$OUT"

# 4 幂等冲突（同 reportId 不同报文）
B1C="$(completion_body "RP-SM-1" 101 5 "$TS1" true)"
OUT=$(call POST "$PATH1" "$B1C")
check "幂等键冲突" 409 40917 "$(last_status)" "$OUT"

# 5 未知工单
OUT=$(call POST "/work-orders/NO-SUCH-WO/completion" "$B1")
check "工单不存在" 404 40434 "$(last_status)" "$OUT"

# 6 守恒偏差（累计超计划 500 仍放行）
B2="$(completion_body "RP-SM-2" 600 0 '2027-01-05T17:20:00+08:00' false)"
OUT=$(call POST "$PATH1" "$B2")
check "守恒偏差放行" 200 0 "$(last_status)" "$OUT"
printf '%s' "$OUT" | grep -q 'DEVIATION'; mark "守恒标记 DEVIATION" $?

# 7 完成推进（累计远超计划 → COMPLETED）
B3="$(completion_body "RP-SM-3" 395 0 '2027-01-06T17:20:00+08:00' false)"
OUT=$(call POST "$PATH1" "$B3")
check "完工累计完成" 200 0 "$(last_status)" "$OUT"
printf '%s' "$OUT" | grep -q '"workOrderStatus" *: *"COMPLETED"'; mark "工单推进 COMPLETED" $?

# 8 sync-status
OUT=$(call GET "/work-orders/${WO_ID}/sync-status" "")
check "同步档案查询" 200 0 "$(last_status)" "$OUT"

# 9 sync-status 未建档
OUT=$(call GET "/work-orders/NO-SUCH-WO/sync-status" "")
check "同步档案不存在" 404 40435 "$(last_status)" "$OUT"

# 10 webhook ACK + eventId 重放
W1="$(printf '{"eventId":"EVT-SM-1","eventType":"wo.status.changed","occurredAt":"2027-01-04T18:00:00+08:00","resource":"%s","payload":{"woId":"MES-SMOKE-1","workEffortId":"%s","woStatus":"IN_PROGRESS"}}' "$WO_ID" "$WO_ID")"
OUT=$(call POST "/webhooks/mes" "$W1")
check "webhook ACK" 200 0 "$(last_status)" "$OUT"
OUT=$(call POST "/webhooks/mes" "$W1")
check "webhook eventId 重放" 409 40917 "$(last_status)" "$OUT"

# 11 下发 fail-closed（endpoint 留空）
OUT=$(call POST "/work-order-downloads" "{\"workEffortId\":\"$WO_ID\"}")
check "下发 fail-closed" 502 50205 "$(last_status)" "$OUT"

# 12 mes-status：已回传建档（woId=MES-SMOKE-1）→ 出站查询 fail-closed 50205
OUT=$(call GET "/work-orders/${WO_ID}/mes-status" "")
check "mes-status 出站 fail-closed" 502 50205 "$(last_status)" "$OUT"

rm -f "$SFILE"
echo "=== 冒烟结果：PASS=$PASS FAIL=$FAIL ==="
[ "$FAIL" -eq 0 ] || exit 1
