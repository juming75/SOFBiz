#!/usr/bin/env bash
# 组织/人员管理冒烟（REST /rest/carpai/org/v1/*，管理端 JWT：Basic 换 token 后 Bearer 调用）
# 前提：本地 OFBiz 运行中（https://localhost:8443），seed 已加载 CARPAI_ORG_ADMIN 安全组。
# 用法：bash plugins/carpai-erp-bridge/smoke/org-smoke.sh
# 注意：JSON 体一律 ASCII（MSYS bash→curl 会把中文转 GBK 导致服务端解析 400）。
# 覆盖：JWT 换发/未授权拒绝/建 PERSON+初始角色/详情/关键字搜索/更新/角色分配幂等+撤销/
#       撤销未分配 40443/建账号+重复 40921+密码不一致 42264/账号启停/主体启停/40441。
set -uo pipefail

BASE="${MES_SMOKE_BASE:-https://localhost:8443}"
USER="${OFBIZ_REST_USER:-admin}"
PASSWD="${OFBIZ_REST_PASSWORD:-ofbiz}"
PASS=0
FAIL=0
SFILE="$(mktemp -t org_smoke_status.XXXX)"

TOKEN="$(curl -sk -X POST "${BASE}/rest/auth/carpai/token" -u "${USER}:${PASSWD}" \
    | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"

call() { # method path body -> stdout=响应体；HTTP 状态 -> $SFILE
    local method="$1" path="$2" body="$3" bfile
    bfile="$(mktemp -t org_smoke_body.XXXX)"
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

echo "== Org & people smoke ${BASE} =="
RUN_TAG="$(date +%s)"  # 姓名后缀/账号名按秒取新，保证脚本可重复执行

# 0. 未授权拒绝（无 Bearer）
NOAUTH_STATUS="$(curl -sk -o /dev/null -w '%{http_code}' "${BASE}/rest/carpai/org/v1/parties")"
if [ "$NOAUTH_STATUS" = "401" ]; then
    PASS=$((PASS + 1)); echo "PASS  unauthorized rejected (HTTP 401)"
else
    FAIL=$((FAIL + 1)); echo "FAIL  unauthorized rejected (HTTP $NOAUTH_STATUS, expect 401)"
fi

# 1. 主体列表
BODY="$(call GET "/org/v1/parties?limit=5" "")"
check "party list" 200 0 "$(last_status)" "$BODY"

# 2. 建 PERSON + 初始角色 EMPLOYEE
BODY="$(call POST "/org/v1/parties" '{"partyTypeId":"PERSON","firstName":"Smoke","lastName":"OrgSmoke'"${RUN_TAG}"'","roleTypeId":"EMPLOYEE"}')"
check "create person party" 201 0 "$(last_status)" "$BODY"
PARTY_ID="$(jget "$BODY" partyId)"
hit "display name = lastName+firstName" "$BODY" '"displayName" *: *"OrgSmoke'"${RUN_TAG}"'Smoke"'
hit "initial role EMPLOYEE" "$BODY" '"roleTypeId" *: *"EMPLOYEE"'

# 3. 详情（含角色/账号/联系方式列表）
BODY="$(call GET "/org/v1/parties/${PARTY_ID}" "")"
check "party detail" 200 0 "$(last_status)" "$BODY"
hit "detail has userLogins" "$BODY" '"userLogins" *: *\['

# 4. 关键字搜索命中
BODY="$(call GET "/org/v1/parties?keyword=OrgSmoke${RUN_TAG}" "")"
check "keyword search hit" 200 0 "$(last_status)" "$BODY"
hit "search count >= 1" "$BODY" '"count" *: *[1-9]'

# 5. 更新主体
BODY="$(call POST "/org/v1/parties/${PARTY_ID}" '{"firstName":"Updated"}')"
check "update party" 200 0 "$(last_status)" "$BODY"
hit "firstName updated" "$BODY" '"firstName" *: *"Updated"'

# 6. 角色分配：首次 created / 幂等 created=false
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/roles" '{"roleTypeId":"MANAGER"}')"
check "assign role first" 201 0 "$(last_status)" "$BODY"
hit "created=true" "$BODY" '"created" *: *true'
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/roles" '{"roleTypeId":"MANAGER"}')"
check "assign role idempotent" 200 0 "$(last_status)" "$BODY"
hit "created=false" "$BODY" '"created" *: *false'

# 7. 非法角色 42264
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/roles" '{"roleTypeId":"NOT_A_ROLE"}')"
check "invalid role 42264" 422 42264 "$(last_status)" "$BODY"

# 8. 撤销角色 + 再撤销 40443
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/roles/MANAGER/revoke" "")"
check "revoke role" 200 0 "$(last_status)" "$BODY"
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/roles/MANAGER/revoke" "")"
check "revoke unassigned 40443" 404 40443 "$(last_status)" "$BODY"

# 9. 建登录账号：密码不一致 42264 / 成功 201 / 重复 40921
LOGIN_ID="orgsmoke${RUN_TAG}"
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/user-logins" '{"userLoginId":"'"${LOGIN_ID}"'","currentPassword":"Ofbiz123!","currentPasswordVerify":"Ofbiz456!"}')"
check "password mismatch 42264" 422 42264 "$(last_status)" "$BODY"
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/user-logins" '{"userLoginId":"'"${LOGIN_ID}"'","currentPassword":"Ofbiz123!"}')"
check "create user login" 201 0 "$(last_status)" "$BODY"
hit "enabled Y" "$BODY" '"enabled" *: *"Y"'
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/user-logins" '{"userLoginId":"'"${LOGIN_ID}"'","currentPassword":"Ofbiz123!"}')"
check "duplicate login 40921" 409 40921 "$(last_status)" "$BODY"

# 10. 账号启停
BODY="$(call POST "/org/v1/user-logins/${LOGIN_ID}/disable" "")"
check "disable login" 200 0 "$(last_status)" "$BODY"
hit "enabled N" "$BODY" '"enabled" *: *"N"'
BODY="$(call POST "/org/v1/user-logins/${LOGIN_ID}/enable" "")"
check "enable login" 200 0 "$(last_status)" "$BODY"
hit "enabled Y again" "$BODY" '"enabled" *: *"Y"'

# 11. 主体启停 + 不存在 40441
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/status" '{"statusId":"PARTY_DISABLED"}')"
check "disable party" 200 0 "$(last_status)" "$BODY"
hit "PARTY_DISABLED" "$BODY" '"statusId" *: *"PARTY_DISABLED"'
BODY="$(call POST "/org/v1/parties/${PARTY_ID}/status" '{"statusId":"PARTY_ENABLED"}')"
check "enable party" 200 0 "$(last_status)" "$BODY"
BODY="$(call GET "/org/v1/parties/NOPE_${RUN_TAG}" "")"
check "party not found 40441" 404 40441 "$(last_status)" "$BODY"

echo "== done: PASS=${PASS} FAIL=${FAIL} =="
[ "$FAIL" -eq 0 ] || exit 1
