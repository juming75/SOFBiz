/*
 * CarpAI 组织/人员管理服务（管理端 REST /org/v1/*，基于 OFBiz 标准 Party 模型）。
 *
 * 覆盖：
 *   - 主体（Party）：列表/搜索（keyword 匹配 partyId/姓名/组织名）、详情（角色/账号/联系方式）、
 *     创建（PERSON/PARTY_GROUP）、更新、启用/停用（PARTY_ENABLED/PARTY_DISABLED）
 *   - 角色（PartyRole + RoleType）：分配/撤销、角色枚举列表
 *   - 登录账号（UserLogin）：创建（关联 Party，经 OFBiz createUserLogin 服务加密密码）、启用/停用
 *
 * 鉴权：REST 层 auth="true"（OFBiz JWT/Basic 会话）+ 服务层角色校验：
 *   CARPAI_ORG_ADMIN（组织管理员）/ FULLADMIN（admin 账号直通）。
 * 错误码（error-codes.md §2.17）：40313 角色越权、40441 Party 不存在、40442 UserLogin 不存在、
 *   40443 PartyRole 角色未分配、40921 主键/账号冲突、42264 参数非法。
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// 主体（Party）列表与详情
// ──────────────────────────────────────────────────────────────────────

Map carpaiOrgListParties() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可访问组织档案')
    }
    try {
        String keyword = trimOrNull(parameters.keyword)
        String partyTypeId = CarpaiOrgSupport.normalizeUpper(parameters.partyTypeId)
        String roleTypeId = trimOrNull(parameters.roleTypeId)
        String statusId = trimOrNull(parameters.statusId)
        int limit = CarpaiOrgSupport.parseLimit(parameters.limit, 20)
        int offset = CarpaiOrgSupport.parseOffset(parameters.offset)

        Set<String> candidateIds = null
        if (keyword) {
            candidateIds = CarpaiOrgSupport.keywordPartyIds(delegator, keyword)
            if (candidateIds.isEmpty()) {
                return ok([items: [], count: 0, limit: limit, offset: offset])
            }
        }
        if (roleTypeId) {
            if (!EntityQuery.use(delegator).from('RoleType').where('roleTypeId', roleTypeId).queryOne()) {
                return fail(422, 42264, "角色不存在：${roleTypeId}")
            }
            Set<String> roleIds = EntityQuery.use(delegator).from('PartyRole')
                    .where('roleTypeId', roleTypeId).queryList()
                    .collect { it.getString('partyId') } as Set
            candidateIds = candidateIds == null ? roleIds : candidateIds.intersect(roleIds)
            if (candidateIds.isEmpty()) {
                return ok([items: [], count: 0, limit: limit, offset: offset])
            }
        }

        List<EntityCondition> conditions = []
        if (partyTypeId) {
            conditions.add(EntityCondition.makeCondition('partyTypeId', EntityOperator.EQUALS, partyTypeId))
        }
        if (statusId) {
            conditions.add(EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, statusId))
        }
        if (candidateIds != null) {
            conditions.add(EntityCondition.makeCondition('partyId', EntityOperator.IN, candidateIds as List))
        }
        def query = EntityQuery.use(delegator).from('Party').orderBy('-createdDate')
        if (conditions.size() == 1) {
            query.where(conditions.first())
        } else if (conditions.size() > 1) {
            query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        List<GenericValue> parties = query.queryList()

        List<Map> items = parties.drop(offset).take(limit).collect { GenericValue party ->
            CarpaiOrgSupport.partyListView(delegator, party)
        }
        return ok([items: items, count: parties.size(), limit: limit, offset: offset])
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "主体列表查询失败: ${e.message}")
    }
}

Map carpaiOrgGetParty() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可访问组织档案')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        return ok(CarpaiOrgSupport.partyDetailView(delegator, party))
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "主体详情查询失败: ${e.message}")
    }
}

Map carpaiOrgCreateParty() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护组织档案')
    }
    try {
        String partyTypeId = CarpaiOrgSupport.normalizeUpper(parameters.partyTypeId)
        if (!(partyTypeId in CarpaiOrgSupport.PARTY_TYPES)) {
            return fail(422, 42264, "partyTypeId 非法（应为 PERSON/PARTY_GROUP）: ${parameters.partyTypeId}")
        }
        String firstName = trimOrNull(parameters.firstName)
        String lastName = trimOrNull(parameters.lastName)
        String groupName = trimOrNull(parameters.groupName)
        if (partyTypeId == 'PERSON' && !firstName && !lastName) {
            return fail(422, 42264, 'PERSON 主体需提供 firstName/lastName 至少一项')
        }
        if (partyTypeId == 'PARTY_GROUP' && !groupName) {
            return fail(422, 42264, 'PARTY_GROUP 主体需提供 groupName')
        }
        String statusId = trimOrNull(parameters.statusId) ?: 'PARTY_ENABLED'
        if (!(statusId in CarpaiOrgSupport.PARTY_STATUSES)) {
            return fail(422, 42264, "statusId 非法（应为 PARTY_ENABLED/PARTY_DISABLED）: ${statusId}")
        }
        String partyId = trimOrNull(parameters.partyId) ?: delegator.getNextSeqId('Party')
        if (EntityQuery.use(delegator).from('Party').where('partyId', partyId).queryOne()) {
            return fail(409, 40921, "主体已存在：${partyId}")
        }
        String roleTypeId = trimOrNull(parameters.roleTypeId)
        if (roleTypeId && !EntityQuery.use(delegator).from('RoleType').where('roleTypeId', roleTypeId).queryOne()) {
            return fail(422, 42264, "角色不存在：${roleTypeId}")
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        delegator.makeValue('Party', [
                partyId           : partyId,
                partyTypeId       : partyTypeId,
                statusId          : statusId,
                description       : trimOrNull(parameters.description),
                externalId        : trimOrNull(parameters.externalId),
                createdByUserLogin: CarpaiOrgSupport.currentUserLoginId(parameters),
                createdDate       : now,
        ]).create()
        if (partyTypeId == 'PERSON') {
            delegator.makeValue('Person', [
                    partyId    : partyId,
                    firstName  : firstName,
                    lastName   : lastName,
                    comments   : trimOrNull(parameters.comments),
            ]).create()
        } else {
            delegator.makeValue('PartyGroup', [
                    partyId  : partyId,
                    groupName: groupName,
                    comments : trimOrNull(parameters.comments),
            ]).create()
        }
        if (roleTypeId) {
            delegator.makeValue('PartyRole', [partyId: partyId, roleTypeId: roleTypeId]).create()
        }
        GenericValue party = EntityQuery.use(delegator).from('Party').where('partyId', partyId).queryOne()
        return ok(CarpaiOrgSupport.partyDetailView(delegator, party), 201)
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "主体创建失败: ${e.message}")
    }
}

Map carpaiOrgUpdateParty() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护组织档案')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        String partyId = party.getString('partyId')

        Map partyUpd = [partyId: partyId]
        ['description', 'externalId'].each { String f ->
            String v = trimOrNull(parameters.get(f))
            if (v != null) {
                partyUpd[f] = v
            }
        }
        if (partyUpd.size() > 1) {
            delegator.store(delegator.makeValue('Party', partyUpd))
        }

        if (party.getString('partyTypeId') == 'PERSON') {
            Map personUpd = [partyId: partyId]
            ['firstName', 'lastName', 'comments'].each { String f ->
                String v = trimOrNull(parameters.get(f))
                if (v != null) {
                    personUpd[f] = v
                }
            }
            if (personUpd.size() > 1) {
                delegator.store(delegator.makeValue('Person', personUpd))
            }
        } else {
            String groupName = trimOrNull(parameters.groupName)
            Map groupUpd = [partyId: partyId]
            if (groupName != null) {
                groupUpd.groupName = groupName
            }
            String comments = trimOrNull(parameters.comments)
            if (comments != null) {
                groupUpd.comments = comments
            }
            if (groupUpd.size() > 1) {
                delegator.store(delegator.makeValue('PartyGroup', groupUpd))
            }
        }
        GenericValue refreshed = EntityQuery.use(delegator).from('Party').where('partyId', partyId).queryOne()
        return ok(CarpaiOrgSupport.partyDetailView(delegator, refreshed))
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "主体更新失败: ${e.message}")
    }
}

Map carpaiOrgSetPartyStatus() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护组织档案')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        String statusId = CarpaiOrgSupport.normalizeUpper(parameters.statusId)
        if (!(statusId in CarpaiOrgSupport.PARTY_STATUSES)) {
            return fail(422, 42264, "statusId 非法（应为 PARTY_ENABLED/PARTY_DISABLED）: ${parameters.statusId}")
        }
        GenericValue upd = delegator.makeValue('Party', [partyId: party.partyId, statusId: statusId])
        upd.set('statusId', statusId)
        upd.store()
        GenericValue refreshed = EntityQuery.use(delegator).from('Party').where('partyId', party.partyId).queryOne()
        return ok(CarpaiOrgSupport.partyDetailView(delegator, refreshed))
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "主体状态更新失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 角色（PartyRole）
// ──────────────────────────────────────────────────────────────────────

Map carpaiOrgAssignRole() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护主体角色')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        String roleTypeId = trimOrNull(parameters.roleTypeId)
        if (!roleTypeId) {
            return fail(422, 42264, 'roleTypeId 必填')
        }
        if (!EntityQuery.use(delegator).from('RoleType').where('roleTypeId', roleTypeId).queryOne()) {
            return fail(422, 42264, "角色不存在：${roleTypeId}")
        }
        boolean exists = EntityQuery.use(delegator).from('PartyRole')
                .where('partyId', party.partyId, 'roleTypeId', roleTypeId).queryOne() != null
        if (!exists) {
            delegator.makeValue('PartyRole', [partyId: party.partyId, roleTypeId: roleTypeId]).create()
        }
        GenericValue refreshed = EntityQuery.use(delegator).from('Party').where('partyId', party.partyId).queryOne()
        return ok([created: !exists] + CarpaiOrgSupport.partyDetailView(delegator, refreshed), exists ? 200 : 201)
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "角色分配失败: ${e.message}")
    }
}

Map carpaiOrgRevokeRole() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护主体角色')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        String roleTypeId = trimOrNull(parameters.roleTypeId)
        GenericValue partyRole = EntityQuery.use(delegator).from('PartyRole')
                .where('partyId', party.partyId, 'roleTypeId', roleTypeId).queryOne()
        if (!partyRole) {
            return fail(404, 40443, "主体未分配角色：${party.partyId}/${roleTypeId}")
        }
        delegator.removeValue(partyRole)
        GenericValue refreshed = EntityQuery.use(delegator).from('Party').where('partyId', party.partyId).queryOne()
        return ok(CarpaiOrgSupport.partyDetailView(delegator, refreshed))
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "角色撤销失败: ${e.message}")
    }
}

Map carpaiOrgListRoles() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可访问角色字典')
    }
    try {
        String keyword = trimOrNull(parameters.keyword)
        int limit = CarpaiOrgSupport.parseLimit(parameters.limit, 100)
        List<GenericValue> roleTypes = EntityQuery.use(delegator).from('RoleType').orderBy('roleTypeId').queryList()
        if (keyword) {
            String kwLower = keyword.toLowerCase()
            roleTypes = roleTypes.findAll { GenericValue rt ->
                String id = rt.getString('roleTypeId') ?: ''
                String desc = rt.getString('description') ?: ''
                id.toLowerCase().contains(kwLower) || desc.toLowerCase().contains(kwLower)
            }
        }
        List<Map> items = roleTypes.take(limit).collect { GenericValue rt ->
            [roleTypeId: rt.getString('roleTypeId'),
             description: rt.getString('description'),
             parentTypeId: rt.getString('parentTypeId')]
        }
        return ok([items: items, count: roleTypes.size(), limit: limit])
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "角色字典查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 登录账号（UserLogin）
// ──────────────────────────────────────────────────────────────────────

Map carpaiOrgCreateUserLogin() {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护登录账号')
    }
    try {
        GenericValue party = findParty(parameters.partyId)
        if (!party) {
            return fail(404, 40441, "主体不存在：${parameters.partyId}")
        }
        String userLoginId = trimOrNull(parameters.userLoginId)
        String password = parameters.currentPassword?.toString()
        if (!userLoginId) {
            return fail(422, 42264, 'userLoginId 必填')
        }
        if (!password || password.length() < 5) {
            return fail(422, 42264, 'currentPassword 必填且至少 5 位')
        }
        String verify = parameters.currentPasswordVerify?.toString() ?: password
        if (password != verify) {
            return fail(422, 42264, 'currentPasswordVerify 与 currentPassword 不一致')
        }
        if (EntityQuery.use(delegator).from('UserLogin').where('userLoginId', userLoginId).queryOne()) {
            return fail(409, 40921, "登录账号已存在：${userLoginId}")
        }
        Map input = [
                userLoginId           : userLoginId,
                currentPassword       : password,
                currentPasswordVerify : verify,
                partyId               : party.getString('partyId'),
                enabled               : 'Y',
        ] as Map<String, Object>
        input.userLogin = parameters.userLogin
        Map result = dispatcher.runSync('createUserLogin', input)
        if (result?.get('responseMessage') == 'error') {
            return fail(409, 40921, "创建账号失败：${result.get('errorMessage')}")
        }
        GenericValue created = EntityQuery.use(delegator).from('UserLogin').where('userLoginId', userLoginId).queryOne()
        return ok(CarpaiOrgSupport.userLoginView(created), 201)
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "创建账号失败: ${e.message}")
    }
}

Map carpaiOrgEnableUserLogin() {
    return setUserLoginEnabled('Y')
}

Map carpaiOrgDisableUserLogin() {
    return setUserLoginEnabled('N')
}

private Map setUserLoginEnabled(String enabled) {
    if (!orgAdmin()) {
        return fail(403, 40313, '仅组织管理员（CARPAI_ORG_ADMIN/FULLADMIN）可维护登录账号')
    }
    try {
        String userLoginId = trimOrNull(parameters.userLoginId)
        GenericValue login = userLoginId ? EntityQuery.use(delegator).from('UserLogin')
                .where('userLoginId', userLoginId).queryOne() : null
        if (!login) {
            return fail(404, 40442, "登录账号不存在：${userLoginId}")
        }
        if (userLoginId == 'admin' && enabled == 'N') {
            return fail(422, 42264, '内置管理员账号 admin 不允许停用')
        }
        GenericValue upd = delegator.makeValue('UserLogin', [userLoginId: userLoginId])
        upd.set('enabled', enabled)
        upd.store()
        GenericValue refreshed = EntityQuery.use(delegator).from('UserLogin').where('userLoginId', userLoginId).queryOne()
        return ok(CarpaiOrgSupport.userLoginView(refreshed))
    } catch (Exception e) {
        Debug.logError(e, CarpaiOrgSupport.MODULE)
        return fail(500, 50001, "账号状态更新失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 内部工具
// ──────────────────────────────────────────────────────────────────────

private boolean orgAdmin() {
    String userLoginId = CarpaiOrgSupport.currentUserLoginId(parameters)
    return CarpaiOrgSupport.isOrgAdmin(delegator, userLoginId)
}

private GenericValue findParty(Object partyIdRaw) {
    String partyId = trimOrNull(partyIdRaw)
    return partyId ? EntityQuery.use(delegator).from('Party').where('partyId', partyId).queryOne() : null
}

private String trimOrNull(Object raw) {
    String value = raw?.toString()?.trim()
    return value ?: null
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
