/*
 * CarpAI 组织/人员管理共享工具（静态方法，供 CarpaiOrgServices.groovy 调用）。
 * 基于 OFBiz 标准 Party/Person/PartyGroup/PartyRole/UserLogin 模型，无自建实体。
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

class CarpaiOrgSupport {

    static final String MODULE = 'CarpaiOrgServices'

    static final String ADMIN_GROUP = 'CARPAI_ORG_ADMIN'
    static final String PLATFORM_ADMIN_GROUP = 'FULLADMIN'

    static final Set<String> PARTY_TYPES = ['PERSON', 'PARTY_GROUP'] as Set
    static final Set<String> PARTY_STATUSES = ['PARTY_ENABLED', 'PARTY_DISABLED'] as Set

    private CarpaiOrgSupport() {
    }

    /** 当前登录账号（管理端 REST 会话注入 userLogin）。 */
    static String currentUserLoginId(Map parameters) {
        return parameters?.userLogin?.getString('userLoginId')
    }

    /** 组织管理员（CARPAI_ORG_ADMIN/FULLADMIN；admin 账号直通，复用 QC 判定）。 */
    static boolean isOrgAdmin(Delegator delegator, String userLoginId) {
        return CarpaiQcSupport.hasSecurityGroup(delegator, userLoginId, ADMIN_GROUP) ||
                CarpaiQcSupport.hasSecurityGroup(delegator, userLoginId, PLATFORM_ADMIN_GROUP)
    }

    /** 大写规整（null 安全、去空白）。 */
    static String normalizeUpper(Object raw) {
        String value = raw?.toString()?.trim()
        return value ? value.toUpperCase() : null
    }

    /** limit 上限 500。 */
    static int parseLimit(Object raw, int defVal) {
        int limit = parsePositiveInt(raw, defVal)
        return Math.min(limit, 500)
    }

    /** offset 下限 0。 */
    static int parseOffset(Object raw) {
        return Math.max(0, parsePositiveInt(raw, 0))
    }

    private static int parsePositiveInt(Object raw, int defVal) {
        if (raw == null) {
            return defVal
        }
        String text = raw.toString().trim()
        if (!text || !text.isInteger()) {
            return defVal
        }
        try {
            return Integer.parseInt(text)
        } catch (NumberFormatException ignored) {
            return defVal
        }
    }

    /** keyword 匹配 partyId / Person 姓名 / PartyGroup 组织名，返回并集 partyId 集合。 */
    static Set<String> keywordPartyIds(Delegator delegator, String keyword) {
        Set<String> ids = new LinkedHashSet<>()
        String like = "%${keyword}%"
        List<GenericValue> direct = EntityQuery.use(delegator).from('Party')
                .where(EntityCondition.makeCondition('partyId', EntityOperator.LIKE, like)).queryList()
        direct.each { ids.add(it.getString('partyId')) }
        List<GenericValue> persons = EntityQuery.use(delegator).from('Person')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('firstName', EntityOperator.LIKE, like),
                        EntityCondition.makeCondition('lastName', EntityOperator.LIKE, like)], EntityOperator.OR))
                .queryList()
        persons.each { ids.add(it.getString('partyId')) }
        List<GenericValue> groups = EntityQuery.use(delegator).from('PartyGroup')
                .where(EntityCondition.makeCondition('groupName', EntityOperator.LIKE, like)).queryList()
        groups.each { ids.add(it.getString('partyId')) }
        return ids
    }

    /** 显示名：个人姓+名，组织 groupName，兜底 partyId。 */
    static String displayName(GenericValue person, GenericValue partyGroup, String partyId) {
        if (person) {
            String name = ((person.getString('lastName') ?: '') + (person.getString('firstName') ?: '')).trim()
            return name ?: partyId
        }
        if (partyGroup) {
            return partyGroup.getString('groupName') ?: partyId
        }
        return partyId
    }

    /** 列表视图：主体 + 人/组织字段 + 角色摘要。 */
    static Map partyListView(Delegator delegator, GenericValue party) {
        String partyId = party.getString('partyId')
        GenericValue person = EntityQuery.use(delegator).from('Person').where('partyId', partyId).queryOne()
        GenericValue partyGroup = EntityQuery.use(delegator).from('PartyGroup').where('partyId', partyId).queryOne()
        List<Map> roles = roleViews(delegator, partyId)
        Map view = baseView(party, person, partyGroup, roles)
        return view
    }

    /** 详情视图：列表视图 + 联系方式 + 登录账号。 */
    static Map partyDetailView(Delegator delegator, GenericValue party) {
        Map view = partyListView(delegator, party)
        view.emails = contactEmails(delegator, view.partyId)
        view.phones = contactPhones(delegator, view.partyId)
        view.userLogins = userLoginViews(delegator, view.partyId)
        return view
    }

    /** 登录账号视图（不含密码字段）。 */
    static Map userLoginView(GenericValue login) {
        return [userLoginId       : login?.getString('userLoginId'),
                partyId           : login?.getString('partyId'),
                enabled           : login?.getString('enabled'),
                requirePasswordChange: login?.getString('requirePasswordChange'),
                lastUpdatedStamp  : login?.getTimestamp('lastUpdatedStamp')]
    }

    static List<Map> userLoginViews(Delegator delegator, String partyId) {
        return EntityQuery.use(delegator).from('UserLogin').where('partyId', partyId)
                .orderBy('userLoginId').queryList().collect { userLoginView(it) }
    }

    private static Map baseView(GenericValue party, GenericValue person, GenericValue partyGroup, List<Map> roles) {
        String partyId = party.getString('partyId')
        return [partyId        : partyId,
                partyTypeId    : party.getString('partyTypeId'),
                statusId       : party.getString('statusId'),
                description    : party.getString('description'),
                externalId     : party.getString('externalId'),
                createdDate    : party.getTimestamp('createdDate'),
                firstName      : person?.getString('firstName'),
                lastName       : person?.getString('lastName'),
                comments       : person?.getString('comments') ?: partyGroup?.getString('comments'),
                groupName      : partyGroup?.getString('groupName'),
                displayName    : displayName(person, partyGroup, partyId),
                roles          : roles]
    }

    private static List<Map> roleViews(Delegator delegator, String partyId) {
        List<GenericValue> partyRoles = EntityQuery.use(delegator).from('PartyRole')
                .where('partyId', partyId).orderBy('roleTypeId').queryList()
        return partyRoles.collect { GenericValue pr ->
            GenericValue roleType = EntityQuery.use(delegator).from('RoleType')
                    .where('roleTypeId', pr.getString('roleTypeId')).queryOne()
            [roleTypeId  : pr.getString('roleTypeId'),
             description : roleType?.getString('description')]
        }
    }

    private static List<Map> contactEmails(Delegator delegator, String partyId) {
        List<GenericValue> links = EntityQuery.use(delegator).from('PartyContactMech')
                .where('partyId', partyId).queryList()
        Set<String> emailIds = new LinkedHashSet<>()
        for (GenericValue link in links) {
            String contactMechId = link.getString('contactMechId')
            GenericValue mech = EntityQuery.use(delegator).from('ContactMech')
                    .where('contactMechId', contactMechId).queryOne()
            if (mech && mech.getString('contactMechTypeId') == 'EMAIL_ADDRESS') {
                emailIds.add(contactMechId)
            }
        }
        return emailIds.take(5).collect { String contactMechId ->
            GenericValue email = EntityQuery.use(delegator).from('EmailAddress')
                    .where('contactMechId', contactMechId).queryOne()
            email ? [contactMechId: contactMechId, infoString: email.getString('infoString')] : null
        }.findAll { it != null }
    }

    private static List<Map> contactPhones(Delegator delegator, String partyId) {
        List<GenericValue> links = EntityQuery.use(delegator).from('PartyContactMech')
                .where('partyId', partyId).queryList()
        Set<String> phoneIds = new LinkedHashSet<>()
        for (GenericValue link in links) {
            String contactMechId = link.getString('contactMechId')
            GenericValue mech = EntityQuery.use(delegator).from('ContactMech')
                    .where('contactMechId', contactMechId).queryOne()
            if (mech && mech.getString('contactMechTypeId') == 'TELECOM_NUMBER') {
                phoneIds.add(contactMechId)
            }
        }
        return phoneIds.take(5).collect { String contactMechId ->
            GenericValue phone = EntityQuery.use(delegator).from('TelecomNumber')
                    .where('contactMechId', contactMechId).queryOne()
            phone ? [contactMechId: contactMechId,
                     countryCode : phone.getString('countryCode'),
                     areaCode    : phone.getString('areaCode'),
                     contactNumber: phone.getString('contactNumber')] : null
        }.findAll { it != null }
    }
}
