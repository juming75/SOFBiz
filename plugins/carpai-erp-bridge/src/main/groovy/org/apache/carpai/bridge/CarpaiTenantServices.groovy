package org.apache.carpai.bridge

import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * D1 经销商模式：租户模式档案、当前主体模式解析与关闭域守卫。
 *
 * - REST：/rest/carpai/tenant/mode、/tenant/domains/{domain}/guard、/tenant/profiles。
 * - ECA：carpaiDealerDomainGuard 由 bizac.xml 在制造/人力写服务 auth 事件同步调用，
 *   返回 responseMessage=fail 时 OFBiz 调度器跳过目标服务执行。
 * - 拒绝/变更均写 CarpaiAuthAudit（DLR_DOMAIN_DENY / TENANT_UPSERT）。
 */
Map carpaiGetTenantMode() {
    try {
        Map ctx = resolveTenantContext()
        String effectiveMode = ctx.mode == CarpaiTenantModeSupport.MODE_DEALER ?
                CarpaiTenantModeSupport.MODE_DEALER : CarpaiTenantModeSupport.MODE_FACTORY
        Map view = CarpaiTenantModeSupport.modeView(effectiveMode, ctx.source as String,
                ctx.partyId as String, ctx.profile as GenericValue)
        view.actorScope = ctx.source
        return ok(view)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiTenantServices#getTenantMode')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * REST 守卫自检：Medusa BFF/管理端导航在进入制造/人力等域前调用；DEALER 关闭域返回 403/40305 并审计。
 */
Map carpaiCheckTenantDomain() {
    String domain = CarpaiTenantModeSupport.normalizeDomain(parameters.domain)
    if (domain == null || !CarpaiTenantModeSupport.KNOWN_DOMAINS.contains(domain)) {
        return fail(422, 42254, "domain 非法或未登记: ${parameters.domain}；合法值=${CarpaiTenantModeSupport.KNOWN_DOMAINS.join('/')}")
    }
    try {
        String targetService = parameters.targetService ? parameters.targetService.toString() : "REST:${domain}_GUARD_CHECK"
        Map decision = evaluateDomainGuard(domain, targetService)
        if (decision.denied) {
            return fail(403, 40305, CarpaiTenantModeSupport.denialMessage(domain, targetService))
        }
        return ok([
                allowed: true,
                domain: domain,
                tenantMode: decision.mode == CarpaiTenantModeSupport.MODE_DEALER ?
                        CarpaiTenantModeSupport.MODE_DEALER : CarpaiTenantModeSupport.MODE_FACTORY,
                source: decision.source
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiTenantServices#checkTenantDomain')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * ECA 内部守卫服务（auth=false：由 ECA 引擎注入 userLogin；无登录上下文的系统/内部调用放行）。
 * 注意：阻断必须在返回 Map 中显式设置 responseMessage=fail，ServiceEcaAction 才会令主服务失败并跳过执行。
 */
Map carpaiDealerDomainGuard() {
    String domain = CarpaiTenantModeSupport.normalizeDomain(parameters.domain)
    String targetService = parameters.targetService ? parameters.targetService.toString() : null
    try {
        if (domain == null || !CarpaiTenantModeSupport.ENFORCED_CLOSED_DOMAINS.contains(domain)) {
            return ok([allowed: true, reason: 'domain_not_enforced', domain: domain])
        }
        Map decision = evaluateDomainGuard(domain, targetService)
        if (decision.denied) {
            String message = CarpaiTenantModeSupport.denialMessage(domain, targetService)
            Map result = fail(403, 40305, message)
            result.put('responseMessage', 'fail')
            result.put('errorMessage', message)
            return result
        }
        return ok([allowed: true, domain: domain, tenantMode: decision.mode, source: decision.source])
    } catch (Exception e) {
        // 守卫自身异常不得拖垮工厂/平台既有服务：记录错误并按默认 FACTORY 口径放行；
        // 正向解析为 DEALER 且命中关闭域时才会拒绝（fail-closed 仅作用于已确认的经销商主体）。
        Debug.logError(e, "CarpaiTenantServices#dealerDomainGuard 异常 domain=${domain} target=${targetService}，放行")
        return ok([allowed: true, failOpen: true, reason: 'guard_exception'])
    }
}

Map carpaiListTenantProfiles() {
    String userLoginId = currentUserLoginId()
    if (!isPlatformAdmin(userLoginId)) {
        return fail(403, 40306, '仅平台管理员（FULLADMIN）可查询租户模式档案')
    }
    try {
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiTenantProfile')
                .orderBy('createdDate', 'tenantProfileId').queryList()
        List<Map> profiles = rows.collect { GenericValue row -> CarpaiTenantModeSupport.profileView(row) }
        return ok([profiles: profiles, count: profiles.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiTenantServices#listTenantProfiles')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 按 tenantProfileId 查询单个租户模式档案（仅 FULLADMIN，否则 40306；不存在返回 404/40429）。
 */
Map carpaiGetTenantProfile() {
    String userLoginId = currentUserLoginId()
    if (!isPlatformAdmin(userLoginId)) {
        return fail(403, 40306, '仅平台管理员（FULLADMIN）可查询租户模式档案')
    }
    String tenantProfileId = CarpaiTenantModeSupport.trimToNull(parameters.tenantProfileId)
    if (tenantProfileId == null) {
        return fail(422, 42254, 'tenantProfileId 必填')
    }
    try {
        GenericValue profile = EntityQuery.use(delegator).from('CarpaiTenantProfile')
                .where('tenantProfileId', tenantProfileId).queryOne()
        if (profile == null) {
            return fail(404, 40429, "租户模式档案不存在: ${tenantProfileId}")
        }
        return ok([profile: CarpaiTenantModeSupport.profileView(profile)])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiTenantServices#getTenantProfile')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 按 partyId upsert 租户模式档案（平台管理员专用，防经销商自行提权切换模式）。
 */
Map carpaiUpsertTenantProfile() {
    String userLoginId = currentUserLoginId()
    if (!isPlatformAdmin(userLoginId)) {
        return fail(403, 40306, '仅平台管理员（FULLADMIN）可新建/变更租户模式档案')
    }
    Map body = [
            partyId: parameters.partyId,
            tenantMode: parameters.tenantMode,
            dealerDeployment: parameters.dealerDeployment,
            externalErpVendor: parameters.externalErpVendor,
            statusId: parameters.statusId
    ]
    List<String> validationErrors = CarpaiTenantModeSupport.validateProfileBody(body)
    if (!validationErrors.isEmpty()) {
        return fail(422, 42254, validationErrors.join('；'))
    }
    String mode = CarpaiTenantModeSupport.normalizeMode(body.tenantMode)
    String deployment = CarpaiTenantModeSupport.normalizeDeployment(body.dealerDeployment)
    String statusId = CarpaiTenantModeSupport.trimToNull(body.statusId)?.toUpperCase(Locale.ROOT) ?: 'ACTIVE'
    String vendor = CarpaiTenantModeSupport.trimToNull(body.externalErpVendor)
    Timestamp now = UtilDateTime.nowTimestamp()
    try {
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiTenantProfile')
                .where('partyId', body.partyId.toString().trim()).queryOne()
        if (existing != null) {
            existing.set('tenantMode', mode)
            existing.set('dealerDeployment', deployment)
            existing.set('externalErpVendor', vendor)
            existing.set('statusId', statusId)
            existing.set('updatedByUserLogin', userLoginId)
            existing.set('updatedDate', now)
            existing.store()
            writeTenantUpsertAudit(userLoginId, existing.getString('partyId'), 'updated')
            return ok([profile: CarpaiTenantModeSupport.profileView(existing), updated: true, replayed: false])
        }
        String tenantProfileId = delegator.getNextSeqId('CarpaiTenantProfile')
        try {
            delegator.makeValue('CarpaiTenantProfile', [
                    tenantProfileId: tenantProfileId,
                    partyId: body.partyId.toString().trim(),
                    tenantMode: mode,
                    dealerDeployment: deployment,
                    externalErpVendor: vendor,
                    statusId: statusId,
                    createdByUserLogin: userLoginId,
                    createdDate: now,
                    updatedByUserLogin: userLoginId,
                    updatedDate: now
            ]).create()
        } catch (Exception duplicateEx) {
            if (isUniqueViolation(duplicateEx)) {
                return fail(409, 40913, "partyId=${body.partyId} 的租户档案已存在（唯一约束冲突），请改用更新")
            }
            throw duplicateEx
        }
        GenericValue created = EntityQuery.use(delegator).from('CarpaiTenantProfile')
                .where('tenantProfileId', tenantProfileId).queryOne()
        writeTenantUpsertAudit(userLoginId, created.getString('partyId'), 'created')
        return ok([profile: CarpaiTenantModeSupport.profileView(created), created: true, replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiTenantServices#upsertTenantProfile')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 解析当前调用者的租户上下文。source 取值：
 * SYSTEM（无登录）/ PLATFORM_ADMIN（FULLADMIN）/ PROFILE（主体档案）/ ENV（单租户环境变量）/ DEFAULT_FACTORY。
 */
Map resolveTenantContext() {
    GenericValue userLogin = (GenericValue) parameters.userLogin
    String userLoginId = userLogin?.getString('userLoginId')
    if (userLogin == null || userLoginId == null) {
        return [mode: CarpaiTenantModeSupport.MODE_FACTORY, source: 'SYSTEM', partyId: null,
                profile: null, userLogin: null]
    }
    if (isPlatformAdmin(userLoginId)) {
        return [mode: 'PLATFORM_ADMIN', source: 'PLATFORM_ADMIN', partyId: userLogin.getString('partyId'),
                profile: null, userLogin: userLogin]
    }
    String partyId = userLogin.getString('partyId')
    GenericValue profile = findActiveProfileByParty(partyId)
    if (profile == null && parameters.productStoreId) {
        String storePartyId = resolveStorePayToParty(parameters.productStoreId?.toString())
        if (storePartyId != null) {
            profile = findActiveProfileByParty(storePartyId)
            if (profile != null) {
                partyId = storePartyId
            }
        }
    }
    if (profile != null) {
        return [mode: profile.getString('tenantMode'), source: 'PROFILE',
                partyId: profile.getString('partyId'), profile: profile, userLogin: userLogin]
    }
    String envMode = CarpaiTenantModeSupport.normalizeMode(
            System.getenv(CarpaiTenantModeSupport.ENV_TENANT_MODE))
    return envMode != null ?
            [mode: envMode, source: 'ENV', partyId: partyId, profile: null, userLogin: userLogin] :
            [mode: CarpaiTenantModeSupport.MODE_FACTORY, source: 'DEFAULT_FACTORY',
             partyId: partyId, profile: null, userLogin: userLogin]
}

private Map evaluateDomainGuard(String domain, String targetService) {
    Map ctx = resolveTenantContext()
    boolean denied = CarpaiTenantModeSupport.MODE_DEALER == ctx.mode &&
            CarpaiTenantModeSupport.isClosedDomain(domain)
    if (denied) {
        writeDenyAudit(ctx, domain, targetService)
    }
    return [denied: denied, domain: domain, mode: ctx.mode, source: ctx.source] + ctx
}

private GenericValue findActiveProfileByParty(String partyId) {
    if (!partyId) {
        return null
    }
    return EntityQuery.use(delegator).from('CarpaiTenantProfile')
            .where('partyId', partyId, 'statusId', 'ACTIVE').queryOne()
}

private String resolveStorePayToParty(String productStoreId) {
    if (!productStoreId) {
        return null
    }
    GenericValue store = EntityQuery.use(delegator).from('ProductStore')
            .where('productStoreId', productStoreId).queryOne()
    return store?.getString('payToPartyId')
}

private boolean isPlatformAdmin(String userLoginId) {
    if (!userLoginId) {
        return false
    }
    if (userLoginId == 'admin') {
        return true
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
    return memberships.any { GenericValue membership ->
        Timestamp fromDate = membership.getTimestamp('fromDate')
        Timestamp thruDate = membership.getTimestamp('thruDate')
        boolean inWindow = (fromDate == null || !fromDate.after(now)) &&
                (thruDate == null || thruDate.after(now))
        inWindow && CarpaiTenantModeSupport.PLATFORM_ADMIN_GROUP == membership.getString('groupId')
    }
}

private String currentUserLoginId() {
    return parameters.userLogin?.getString('userLoginId')
}

private String resolveBusinessRoleId(GenericValue userLogin) {
    String userLoginId = userLogin?.getString('userLoginId')
    if (!userLoginId) {
        return null
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    Set<String> groupIds = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
            .findAll { GenericValue membership ->
                Timestamp fromDate = membership.getTimestamp('fromDate')
                Timestamp thruDate = membership.getTimestamp('thruDate')
                (fromDate == null || !fromDate.after(now)) && (thruDate == null || thruDate.after(now))
            }*.getString('groupId')?.toSet()
    if (groupIds?.contains('CARPAI_MERCHANT')) {
        return 'MERCHANT'
    }
    if (groupIds?.contains('CARPAI_FACTORY')) {
        return 'FACTORY'
    }
    return groupIds?.contains('CARPAI_BUYER') ? 'BUYER' : null
}

private void writeDenyAudit(Map ctx, String domain, String targetService) {
    String reason = "${domain}:${targetService ?: ''}"
    if (reason.length() > 255) {
        reason = reason.substring(0, 255)
    }
    delegator.makeValue('CarpaiAuthAudit', [
            auditId: delegator.getNextSeqId('CarpaiAuthAudit'),
            eventType: CarpaiTenantModeSupport.AUDIT_EVENT_DENY,
            userLoginId: ctx.userLogin?.getString('userLoginId'),
            roleTypeId: resolveBusinessRoleId(ctx.userLogin as GenericValue),
            identifierMasked: null,
            result: 'failure',
            reason: reason,
            createdDate: UtilDateTime.nowTimestamp()
    ]).create()
}

private void writeTenantUpsertAudit(String userLoginId, String partyId, String action) {
    delegator.makeValue('CarpaiAuthAudit', [
            auditId: delegator.getNextSeqId('CarpaiAuthAudit'),
            eventType: CarpaiTenantModeSupport.AUDIT_EVENT_UPSERT,
            userLoginId: userLoginId,
            roleTypeId: null,
            identifierMasked: null,
            result: 'success',
            reason: "${action}:CarpaiTenantProfile:${partyId}",
            createdDate: UtilDateTime.nowTimestamp()
    ]).create()
}

private boolean isUniqueViolation(Throwable throwable) {
    Throwable current = throwable
    while (current != null) {
        String message = current.getMessage() ?: ''
        if (message.contains('23505') || message.contains('duplicate key') ||
                message.contains('CARPAI_TP_PARTY_UQ') || message.contains('Unique')) {
            return true
        }
        current = current.getCause()
    }
    return false
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
