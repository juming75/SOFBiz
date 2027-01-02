/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
package org.apache.carpai.bridge

import java.security.MessageDigest
import java.security.SecureRandom
import java.sql.Timestamp

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.jdbc.SQLProcessor
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceUtil

/**
 * SOFBiz 统一登录与角色解析（Phase 1）。
 *
 * - 身份源：OFBiz UserLogin / SecurityGroup（CARPAI_FACTORY / CARPAI_MERCHANT / CARPAI_BUYER）。
 * - 登录成功后在 CarpaiIdentityMap 懒登记外部身份映射，并签发一次性 SSO 换票（TTL 60s）。
 * - 所有成功/失败都写入 CarpaiAuthAudit（标识脱敏），供等保三级审计留痕。
 */
Map carpaiUnifiedLogin() {
    String identifier = parameters.identifier?.toString()?.trim()
    String password = parameters.password
    try {
        if (!identifier || !password) {
            return fail(422, 42201, 'identifier 与 password 不能为空')
        }
        String masked = maskIdentifier(identifier)

        String userLoginId = resolveUserLoginId(identifier)
        if (!userLoginId) {
            recordAuthAudit('LOGIN_FAILED', null, null, masked, 'failure', 'unknown_identifier')
            return fail(401, 40105, '账号或密码不正确')
        }

        Map loginResult = dispatcher.runSync('userLogin', [
                ('login.username'): userLoginId,
                ('login.password'): password,
                // String 而非 java.util.Locale：dispatcher 会向子服务上下文注入 Locale 类型 "locale"，
                // 下游声明 String IN 的服务（如 carpaiLiveRobotReply）做类型校验时会 500
                locale: 'zh_CN'
        ])
        if (ServiceUtil.isError(loginResult) || loginResult.get('userLogin') == null) {
            recordAuthAudit('LOGIN_FAILED', userLoginId, null, masked, 'failure', 'bad_credentials')
            return fail(401, 40105, '账号或密码不正确')
        }
        GenericValue userLogin = (GenericValue) loginResult.get('userLogin')
        if (userLogin.getString('enabled') == 'N') {
            recordAuthAudit('LOGIN_FAILED', userLoginId, null, masked, 'failure', 'disabled')
            return fail(403, 40303, '账号已禁用')
        }

        String roleTypeId = resolveBusinessRole(userLoginId)
        if (!roleTypeId) {
            recordAuthAudit('LOGIN_FAILED', userLoginId, null, masked, 'failure', 'no_business_role')
            return fail(403, 40303, '账号未分配 SOFBiz 业务角色（FACTORY/MERCHANT/BUYER）')
        }

        // Phase 4 彻底版：返回 FACTORY 员工的全量岗位组，前端按组选 ERP 模块落点。
        List<String> securityGroups = resolveSecurityGroupIds(userLoginId)
        String partyId = userLogin.getString('partyId')
        String identityId = upsertIdentityMap(userLoginId, partyId, roleTypeId, identifier)
        String ticket = issueSsoTicket(userLoginId, roleTypeId, partyId)
        recordAuthAudit('LOGIN_SUCCESS', userLoginId, roleTypeId, masked, 'success', null)

        return ok([
                userLoginId: userLoginId,
                partyId: partyId,
                displayName: userLogin.getString('userFullName') ?: userLoginId,
                roleTypeId: roleTypeId,
                securityGroups: securityGroups,
                identityId: identityId,
                ssoTicket: ticket,
                expiresIn: 60
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        try {
            recordAuthAudit('LOGIN_FAILED', null, null, maskIdentifier(identifier), 'failure', 'exception')
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiAuthServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 一次性换票：consumedAt 置位并签发短期用户 JWT（HS256，默认 1800s）。
 * 需要环境变量 CARPAI_USER_TOKEN_SECRET，未配置时 fail-closed。
 */
Map carpaiSsoExchange() {
    String ticket = parameters.ticket?.toString()?.trim()
    try {
        if (!ticket) {
            return fail(422, 42201, 'ticket 不能为空')
        }
        String secret = System.getenv('CARPAI_USER_TOKEN_SECRET') ?: ''
        if (secret.isEmpty()) {
            return fail(503, 50301, 'CARPAI_USER_TOKEN_SECRET 未配置，无法签发下游令牌')
        }
        String ticketHash = sha256(ticket)
        acquireAuthLock('carpai-sso-ticket:' + ticketHash)
        GenericValue row = EntityQuery.use(delegator).from('CarpaiSsoTicket')
                .where('ticketHash', ticketHash).queryOne()
        Timestamp now = UtilDateTime.nowTimestamp()
        if (row == null || row.getTimestamp('consumedAt') != null) {
            recordAuthAudit('SSO_EXCHANGE_FAILED', null, null, null, 'failure', 'ticket_invalid_or_consumed')
            return fail(401, 40102, '换票凭据无效或已被使用')
        }
        if (row.getTimestamp('expiresAt').before(now)) {
            recordAuthAudit('SSO_EXCHANGE_FAILED', row.getString('userLoginId'), row.getString('roleTypeId'), null, 'failure', 'ticket_expired')
            return fail(401, 40102, '换票凭据已过期')
        }
        row.set('consumedAt', now)
        row.store()

        String userLoginId = row.getString('userLoginId')
        String roleTypeId = row.getString('roleTypeId')
        String partyId = row.getString('partyId')
        long ttlSec = 1800L
        long iat = System.currentTimeMillis() / 1000L
        String token = signUserJwt([
                iss: 'sofbiz-unified-auth',
                sub: userLoginId,
                role: roleTypeId,
                partyId: partyId,
                iat: iat,
                exp: iat + ttlSec
        ], secret)
        recordAuthAudit('SSO_EXCHANGE_SUCCESS', userLoginId, roleTypeId, null, 'success', null)
        GenericValue identityMap = EntityQuery.use(delegator).from('CarpaiIdentityMap')
                .where('userLoginId', userLoginId).queryOne()
        return ok([
                userLoginId: userLoginId,
                roleTypeId: roleTypeId,
                partyId: partyId,
                medusaUserId: identityMap?.getString('medusaUserId'),
                medusaCustomerId: identityMap?.getString('medusaCustomerId'),
                token: token,
                tokenType: 'Bearer',
                expiresIn: ttlSec
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 服务端补签一次性换票（Phase 2 统一登录收敛）。
 * 调用方为已校验统一会话的可信服务端（Storefront → Medusa Admin SSO 换票），
 * REST 层要求服务账号 Bearer（不对外匿名开放）；签发前重新校验账号启用状态与业务角色。
 */
Map carpaiIssueSsoTicket() {
    String userLoginId = parameters.userLoginId?.toString()?.trim()
    try {
        if (!userLoginId) {
            return fail(422, 42201, 'userLoginId 不能为空')
        }
        GenericValue userLogin = EntityQuery.use(delegator).from('UserLogin')
                .where('userLoginId', userLoginId).queryOne()
        if (userLogin == null) {
            return fail(404, 40401, "用户不存在: ${userLoginId}")
        }
        if (userLogin.getString('enabled') == 'N') {
            return fail(403, 40303, '账号已禁用')
        }
        String roleTypeId = resolveBusinessRole(userLoginId)
        if (!roleTypeId) {
            return fail(403, 40303, '账号未分配 SOFBiz 业务角色（FACTORY/MERCHANT/BUYER）')
        }
        String partyId = userLogin.getString('partyId')
        String identityId = upsertIdentityMap(userLoginId, partyId, roleTypeId, null, false)
        String ticket = issueSsoTicket(userLoginId, roleTypeId, partyId)
        recordAuthAudit('SSO_TICKET_ISSUED', userLoginId, roleTypeId, null, 'success', 'service_issue')
        return ok([
                userLoginId: userLoginId,
                partyId: partyId,
                roleTypeId: roleTypeId,
                identityId: identityId,
                ssoTicket: ticket,
                expiresIn: 60
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 绑定 OFBiz 账号 ↔ Medusa 管理员用户（写入 CarpaiIdentityMap.medusaUserId）。
 * 仅允许 FACTORY/MERCHANT 业务角色绑定商户后台；BUYER 拒绝（40303）。
 */
Map carpaiBindMedusaIdentity() {
    String userLoginId = parameters.userLoginId?.toString()?.trim()
    String medusaUserId = parameters.medusaUserId?.toString()?.trim()
    try {
        if (!userLoginId || !medusaUserId) {
            return fail(422, 42201, 'userLoginId 与 medusaUserId 不能为空')
        }
        GenericValue userLogin = EntityQuery.use(delegator).from('UserLogin')
                .where('userLoginId', userLoginId).queryOne()
        if (userLogin == null) {
            return fail(404, 40401, "用户不存在: ${userLoginId}")
        }
        String roleTypeId = resolveBusinessRole(userLoginId)
        if (!roleTypeId || roleTypeId == 'BUYER') {
            return fail(403, 40303, '仅 FACTORY/MERCHANT 账号可绑定商户后台用户')
        }
        if (userLogin.getString('enabled') == 'N') {
            return fail(403, 40303, '账号已禁用')
        }
        String partyId = userLogin.getString('partyId')
        String identityId = upsertIdentityMap(userLoginId, partyId, roleTypeId, null, false)
        GenericValue identityMap = EntityQuery.use(delegator).from('CarpaiIdentityMap')
                .where('identityId', identityId).queryOne()
        Timestamp now = UtilDateTime.nowTimestamp()
        identityMap.set('medusaUserId', medusaUserId)
        identityMap.set('statusId', 'ACTIVE')
        identityMap.set('updatedDate', now)
        identityMap.store()
        recordAuthAudit('IDENTITY_BOUND', userLoginId, roleTypeId, null, 'success', 'medusa_user')
        return ok([
                identityId: identityId,
                userLoginId: userLoginId,
                partyId: partyId,
                roleTypeId: roleTypeId,
                medusaUserId: medusaUserId
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * Phase 3: 历史账号迁移的 OFBiz 账号清单（只读、服务鉴权）。
 * 仅返回脱敏邮箱与邮箱哈希（用于与 Medusa 管理员邮箱匹配），不返回密码或明文邮箱。
 */
Map carpaiListUnifiedAccounts() {
    try {
        List<GenericValue> loginRows = EntityQuery.use(delegator).from('UserLogin')
                .orderBy('userLoginId').queryList()
        List<Map> accounts = []
        for (GenericValue ul : loginRows) {
            String userLoginId = ul.getString('userLoginId')
            String roleTypeId = resolveBusinessRole(userLoginId)
            if (!roleTypeId) {
                continue
            }
            String partyId = ul.getString('partyId')
            String email = findUnifiedEmail(partyId, userLoginId)
            String emailNormalized = email ? email.trim().toLowerCase(Locale.ROOT) : null
            String medusaUserId = null
            GenericValue identityMap = EntityQuery.use(delegator).from('CarpaiIdentityMap')
                    .where('userLoginId', userLoginId).queryOne()
            if (identityMap != null) {
                medusaUserId = identityMap.getString('medusaUserId')
            }
            accounts.add([
                    userLoginId: userLoginId,
                    roleTypeId: roleTypeId,
                    partyId: partyId,
                    enabled: ul.getString('enabled') != 'N',
                    emailMasked: emailNormalized ? maskIdentifier(emailNormalized) : null,
                    emailHash: emailNormalized ? sha256(emailNormalized) : null,
                    medusaUserId: medusaUserId
            ])
        }
        return ok([accounts: accounts, total: accounts.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        return fail(500, 50001, e.getMessage())
    }
}

String findUnifiedEmail(String partyId, String userLoginId) {
    if (partyId) {
        List<GenericValue> contacts = EntityQuery.use(delegator).from('PartyContactMech')
                .where('partyId', partyId, 'contactMechTypeId', 'EMAIL_ADDRESS')
                .orderBy('-fromDate').queryList()
        for (GenericValue contact : contacts) {
            GenericValue mech = EntityQuery.use(delegator).from('ContactMech')
                    .where('contactMechId', contact.getString('contactMechId')).queryOne()
            String info = mech?.getString('infoString')
            if (info) {
                return info
            }
        }
    }
    return userLoginId?.contains('@') ? userLoginId : null
}

/**
 * Phase 3: 认证审计抽样查询（等保三级留痕核验，只读、服务鉴权）。
 */
Map carpaiListAuthAudit() {
    try {
        int limit = 50
        if (parameters.limit != null) {
            try {
                limit = Integer.parseInt(parameters.limit.toString())
            } catch (NumberFormatException ignored) {
                limit = 50
            }
        }
        if (limit <= 0) {
            limit = 50
        }
        if (limit > 200) {
            limit = 200
        }
        String eventType = parameters.eventType?.toString()?.trim()?.toUpperCase(Locale.ROOT)
        List<GenericValue> rows
        if (eventType) {
            rows = EntityQuery.use(delegator).from('CarpaiAuthAudit')
                    .where('eventType', eventType)
                    .orderBy('-createdDate').queryList()
        } else {
            rows = EntityQuery.use(delegator).from('CarpaiAuthAudit')
                    .orderBy('-createdDate').queryList()
        }
        List<Map> items = []
        for (GenericValue row : rows.take(limit)) {
            Timestamp created = row.getTimestamp('createdDate')
            items.add([
                    auditId: row.getString('auditId'),
                    eventType: row.getString('eventType'),
                    userLoginId: row.getString('userLoginId'),
                    roleTypeId: row.getString('roleTypeId'),
                    identifierMasked: row.getString('identifierMasked'),
                    result: row.getString('result'),
                    reason: row.getString('reason'),
                    createdDate: created ? created.toInstant().toString() : null
            ])
        }
        return ok([items: items, total: rows.size(), limit: limit, eventType: eventType])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAuthServices')
        return fail(500, 50001, e.getMessage())
    }
}

String resolveUserLoginId(String identifier) {
    GenericValue direct = EntityQuery.use(delegator).from('UserLogin')
            .where('userLoginId', identifier).queryOne()
    if (direct != null) {
        return direct.getString('userLoginId')
    }
    // 邮箱/手机号统一走 ContactMech.infoString（EmailAddress/TelecomNumber 均为其子类视图）
    GenericValue contactMech = EntityQuery.use(delegator).from('ContactMech')
            .where('infoString', identifier).queryFirst()
    if (contactMech == null) {
        return null
    }
    GenericValue contact = EntityQuery.use(delegator).from('PartyContactMech')
            .where('contactMechId', contactMech.getString('contactMechId'))
            .orderBy('-fromDate').queryFirst()
    if (contact == null) {
        return null
    }
    GenericValue login = EntityQuery.use(delegator).from('UserLogin')
            .where('partyId', contact.getString('partyId'))
            .orderBy('userLoginId').queryFirst()
    return login?.getString('userLoginId')
}

/** 角色解析：MERCHANT 优先于 FACTORY 优先于 BUYER；无匹配返回 null（默认拒绝）。 */
String resolveBusinessRole(String userLoginId) {
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> groups = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId)
            .filterByDate(now, 'fromDate', 'thruDate')
            .queryList()
    Set<String> groupIds = groups*.getString('groupId').toSet()
    if (groupIds.contains('CARPAI_MERCHANT')) {
        return 'MERCHANT'
    }
    if (groupIds.contains('CARPAI_FACTORY')) {
        return 'FACTORY'
    }
    return groupIds.contains('CARPAI_BUYER') ? 'BUYER' : null
}

/** Phase 4 彻底版：返回用户当前生效的全部 SecurityGroup groupId 列表（用于 FACTORY 选 ERP 模块落点）。 */
List<String> resolveSecurityGroupIds(String userLoginId) {
    if (!userLoginId) {
        return Collections.emptyList()
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> groups = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId)
            .filterByDate(now, 'fromDate', 'thruDate')
            .queryList()
    return groups*.getString('groupId').findAll { it != null }.sort().toList()
}

String upsertIdentityMap(String userLoginId, String partyId, String roleTypeId, String identifier,
                         boolean recordLogin = true) {
    Timestamp now = UtilDateTime.nowTimestamp()
    GenericValue existing = EntityQuery.use(delegator).from('CarpaiIdentityMap')
            .where('userLoginId', userLoginId).queryOne()
    if (existing != null) {
        existing.set('partyId', partyId)
        existing.set('roleTypeId', roleTypeId)
        if (recordLogin) {
            existing.set('lastLoginAt', now)
        }
        existing.set('updatedDate', now)
        existing.store()
        return existing.getString('identityId')
    }
    String identityId = delegator.getNextSeqId('CarpaiIdentityMap')
    delegator.makeValue('CarpaiIdentityMap', [
            identityId: identityId,
            userLoginId: userLoginId,
            partyId: partyId,
            roleTypeId: roleTypeId,
            emailMasked: maskIdentifier(identifier),
            statusId: 'ACTIVE',
            lastLoginAt: recordLogin ? now : null,
            createdDate: now,
            updatedDate: now
    ]).create()
    return identityId
}

String issueSsoTicket(String userLoginId, String roleTypeId, String partyId) {
    byte[] randomBytes = new byte[32]
    new SecureRandom().nextBytes(randomBytes)
    String rawTicket = randomBytes.collect { String.format('%02x', it & 0xff) }.join()
    Timestamp now = UtilDateTime.nowTimestamp()
    Timestamp expiresAt = new Timestamp(now.getTime() + 60_000L)
    delegator.makeValue('CarpaiSsoTicket', [
            ticketId: delegator.getNextSeqId('CarpaiSsoTicket'),
            ticketHash: sha256(rawTicket),
            userLoginId: userLoginId,
            roleTypeId: roleTypeId,
            partyId: partyId,
            expiresAt: expiresAt,
            createdDate: now
    ]).create()
    return rawTicket
}

void recordAuthAudit(String eventType, String userLoginId, String roleTypeId, String identifierMasked,
                     String result, String reason) {
    delegator.makeValue('CarpaiAuthAudit', [
            auditId: delegator.getNextSeqId('CarpaiAuthAudit'),
            eventType: eventType,
            userLoginId: userLoginId,
            roleTypeId: roleTypeId,
            identifierMasked: identifierMasked,
            result: result,
            reason: reason,
            createdDate: UtilDateTime.nowTimestamp()
    ]).create()
}

String signUserJwt(Map payload, String secret) {
    String headerB64 = base64Url('{"alg":"HS256","typ":"JWT"}'.getBytes('UTF-8'))
    StringBuilder json = new StringBuilder('{')
    boolean first = true
    payload.each { String key, Object value ->
        if (!first) {
            json.append(',')
        }
        first = false
        json.append('"').append(key.replace('"', '\\"')).append('":')
        if (value instanceof Number) {
            json.append(value.toString())
        } else if (value == null) {
            json.append('null')
        } else {
            json.append('"').append(value.toString().replace('\\', '\\\\').replace('"', '\\"')).append('"')
        }
    }
    json.append('}')
    String payloadB64 = base64Url(json.toString().getBytes('UTF-8'))
    String signingInput = headerB64 + '.' + payloadB64
    Mac mac = Mac.getInstance('HmacSHA256')
    mac.init(new SecretKeySpec(secret.getBytes('UTF-8'), 'HmacSHA256'))
    String signature = base64Url(mac.doFinal(signingInput.getBytes('UTF-8')))
    return signingInput + '.' + signature
}

String base64Url(byte[] bytes) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

String sha256(String text) {
    MessageDigest digest = MessageDigest.getInstance('SHA-256')
    return digest.digest(text.getBytes('UTF-8')).collect { String.format('%02x', it & 0xff) }.join()
}

String maskIdentifier(String identifier) {
    if (!identifier) {
        return null
    }
    String value = identifier.trim()
    int at = value.indexOf('@')
    if (at > 0) {
        String name = value.substring(0, at)
        String domain = value.substring(at)
        String head = name.length() <= 1 ? name : name.substring(0, 1)
        return head + '***' + domain
    }
    if (value.length() >= 7) {
        return value.substring(0, 3) + '****' + value.substring(value.length() - 2)
    }
    return '***'
}

void acquireAuthLock(String lockKey) {
    SQLProcessor sqlProcessor = new SQLProcessor(
            delegator,
            delegator.getGroupHelperInfo(delegator.getEntityGroupName('OrderHeader'))
    )
    try {
        Object connection = sqlProcessor.getConnection()
        String productName = connection.getMetaData().getDatabaseProductName()?.toLowerCase(Locale.ROOT)
        if (productName?.contains('postgresql')) {
            Object statement = connection.prepareStatement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))')
            try {
                statement.setString(1, lockKey)
                statement.execute()
            } finally {
                statement.close()
            }
        }
    } finally {
        sqlProcessor.close()
    }
}

Map ok(Object data) {
    return [code: 0, message: 'ok', httpResponseStatus: 200, data: compact(data)]
}

Object compact(Object value) {
    if (value instanceof Map) {
        Map result = [:]
        ((Map) value).each { Object key, Object entry ->
            if (entry != null) {
                result[key] = compact(entry)
            }
        }
        return result
    }
    if (value instanceof List) {
        return ((List) value).collect { compact(it) }
    }
    return value
}

Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
