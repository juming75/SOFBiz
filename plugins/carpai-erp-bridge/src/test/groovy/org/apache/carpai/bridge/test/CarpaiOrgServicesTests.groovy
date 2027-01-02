package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.util.concurrent.atomic.AtomicInteger

/**
 * 组织/人员管理切片回归（Party 模型）：
 * 1) 权限：无 CARPAI_ORG_ADMIN 组账号 40313；admin 直通；
 * 2) 主体：PERSON/PARTY_GROUP 创建、参数校验 42264、自定义 ID 重复 40921、更新、状态启停；
 * 3) 关键字搜索：命中姓名/组织名/partyId，roleTypeId 过滤；
 * 4) 角色：分配幂等（created 标志）、撤销、撤销未分配 40443；
 * 5) 登录账号：创建（加密密码）成功/重复 40921/密码不一致 42264、启停、admin 保护 42264、不存在 40442。
 * 测试事务由 Jupiter 容器统一回滚，不做独立 JDBC 清理。
 */
@JunitJupiterTest
class CarpaiOrgServicesTests implements JupiterTestHelper {

    private static final AtomicInteger SEQ = new AtomicInteger()

    private Map callOrg(GenericValue userLogin, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = userLogin
        return getDispatcher().runSync(serviceName, params)
    }

    private String uniqueTag() {
        return "OrgUT${System.currentTimeMillis()}${SEQ.incrementAndGet()}"
    }

    private GenericValue ensureUser(String userLoginId) {
        if (EntityQuery.use(getDelegator()).from('UserLogin').where('userLoginId', userLoginId).queryOne() == null) {
            getDelegator().makeValue('UserLogin', [
                    userLoginId: userLoginId, partyId: 'DemoCustCompany', enabled: 'Y', isSystem: 'N']).create()
        }
        return getUserLogin(userLoginId)
    }

    @Test
    void accessDeniedWithoutOrgAdminGroup() {
        GenericValue plain = ensureUser("ut_org_plain_${SEQ.incrementAndGet()}")
        Map listed = callOrg(plain, 'carpaiOrgListParties', [:])
        assert listed.code == 40313: "无组账号应 40313: ${listed}"

        Map created = callOrg(plain, 'carpaiOrgCreateParty', [partyTypeId: 'PERSON', lastName: 'Zhang'])
        assert created.code == 40313: "无组账号建主体应 40313: ${created}"
    }

    @Test
    void createPersonAndGroupParty() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PERSON', firstName: 'Si', lastName: "Li${tag}", roleTypeId: 'EMPLOYEE'])
        assert created.code == 0: "建 PERSON 应成功: ${created}"
        assert created.data.partyId: "应返回 partyId: ${created}"
        assert created.data.displayName == "Li${tag}Si": "displayName 应为姓+名: ${created.data}"
        assert created.data.statusId == 'PARTY_ENABLED': "默认启用: ${created.data}"
        assert created.data.roles.any { it.roleTypeId == 'EMPLOYEE' }: "应含初始角色 EMPLOYEE: ${created.data.roles}"

        String partyId = created.data.partyId
        Map detail = callOrg(admin, 'carpaiOrgGetParty', [partyId: partyId])
        assert detail.code == 0: "详情应成功: ${detail}"
        assert detail.data.userLogins instanceof List: "详情应含账号列表: ${detail.data}"
        assert detail.data.emails instanceof List: "详情应含邮箱列表: ${detail.data}"

        Map group = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PARTY_GROUP', groupName: "供应商${tag}"])
        assert group.code == 0: "建 PARTY_GROUP 应成功: ${group}"
        assert group.data.displayName == "供应商${tag}": "组织 displayName: ${group.data}"
    }

    @Test
    void createPartyValidationAndConflict() {
        GenericValue admin = getUserLogin('admin')

        Map noName = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'PERSON'])
        assert noName.code == 42264: "PERSON 缺姓名应 42264: ${noName}"

        Map noGroup = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'PARTY_GROUP'])
        assert noGroup.code == 42264: "PARTY_GROUP 缺 groupName 应 42264: ${noGroup}"

        Map badType = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'CUSTOMER', lastName: 'X'])
        assert badType.code == 42264: "partyTypeId 非法应 42264: ${badType}"

        String customId = "UTORG${System.currentTimeMillis()}"
        Map first = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PERSON', lastName: 'Yi', partyId: customId])
        assert first.code == 0: "自定义 ID 建主体应成功: ${first}"
        Map dup = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PERSON', lastName: 'Yi', partyId: customId])
        assert dup.code == 40921: "自定义 ID 重复应 40921: ${dup}"
    }

    @Test
    void listSearchAndRoleFilter() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PERSON', firstName: 'Zhen', lastName: "Wang${tag}", roleTypeId: 'MANAGER'])
        assert created.code == 0: "建搜索样本应成功: ${created}"

        Map byName = callOrg(admin, 'carpaiOrgListParties', [keyword: tag])
        assert byName.code == 0 && byName.data.count >= 1: "按姓名搜索应命中: ${byName}"
        assert byName.data.items.any { it.displayName == "Wang${tag}Zhen" }: "搜索结果应含样本: ${byName.data.items}"

        Map byRole = callOrg(admin, 'carpaiOrgListParties', [keyword: tag, roleTypeId: 'MANAGER'])
        assert byRole.code == 0 && byRole.data.count == 1: "按角色过滤应命中: ${byRole}"

        Map byOtherRole = callOrg(admin, 'carpaiOrgListParties', [keyword: tag, roleTypeId: 'SUPPLIER_AGENT'])
        assert byOtherRole.code == 0 && byOtherRole.data.count == 0: "不匹配角色应空: ${byOtherRole}"

        Map miss = callOrg(admin, 'carpaiOrgListParties', [keyword: "NoSuch${tag}"])
        assert miss.code == 0 && miss.data.count == 0: "未命中应空列表: ${miss}"
    }

    @Test
    void updatePartyFields() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PERSON', firstName: 'Old', lastName: "Qian${tag}"])
        String partyId = created.data.partyId

        Map updated = callOrg(admin, 'carpaiOrgUpdateParty', [partyId: partyId, firstName: 'New', description: 'UT desc'])
        assert updated.code == 0: "更新 PERSON 应成功: ${updated}"
        assert updated.data.firstName == 'New' && updated.data.lastName == "Qian${tag}": "姓名应更新: ${updated.data}"
        assert updated.data.description == 'UT desc': "描述应更新: ${updated.data}"

        Map groupCreated = callOrg(admin, 'carpaiOrgCreateParty', [
                partyTypeId: 'PARTY_GROUP', groupName: "GroupA${tag}"])
        Map groupUpdated = callOrg(admin, 'carpaiOrgUpdateParty', [partyId: groupCreated.data.partyId, groupName: "GroupB${tag}"])
        assert groupUpdated.code == 0 && groupUpdated.data.groupName == "GroupB${tag}": "组织名应更新: ${groupUpdated.data}"
    }

    @Test
    void roleAssignRevokeLifecycle() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'PERSON', lastName: "Sun${tag}"])
        String partyId = created.data.partyId

        Map badRole = callOrg(admin, 'carpaiOrgAssignRole', [partyId: partyId, roleTypeId: 'NOT_A_ROLE'])
        assert badRole.code == 42264: "不存在角色应 42264: ${badRole}"

        Map assigned = callOrg(admin, 'carpaiOrgAssignRole', [partyId: partyId, roleTypeId: 'MANAGER'])
        assert assigned.code == 0 && assigned.httpResponseStatus == 201 && assigned.data.created == true: "首次分配应 201 created: ${assigned}"

        Map again = callOrg(admin, 'carpaiOrgAssignRole', [partyId: partyId, roleTypeId: 'MANAGER'])
        assert again.code == 0 && again.httpResponseStatus == 200 && again.data.created == false: "重复分配应幂等: ${again}"

        Map revoked = callOrg(admin, 'carpaiOrgRevokeRole', [partyId: partyId, roleTypeId: 'MANAGER'])
        assert revoked.code == 0 && !revoked.data.roles.any { it.roleTypeId == 'MANAGER' }: "撤销应移除角色: ${revoked.data}"

        Map revokeAgain = callOrg(admin, 'carpaiOrgRevokeRole', [partyId: partyId, roleTypeId: 'MANAGER'])
        assert revokeAgain.code == 40443: "撤销未分配角色应 40443: ${revokeAgain}"
    }

    @Test
    void userLoginLifecycle() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'PERSON', lastName: "Zhao${tag}"])
        String partyId = created.data.partyId
        String loginId = "ut_org_${System.currentTimeMillis()}"

        Map shortPwd = callOrg(admin, 'carpaiOrgCreateUserLogin', [
                partyId: partyId, userLoginId: loginId, currentPassword: 'abc'])
        assert shortPwd.code == 42264: "短密码应 42264: ${shortPwd}"

        Map mismatch = callOrg(admin, 'carpaiOrgCreateUserLogin', [
                partyId: partyId, userLoginId: loginId,
                currentPassword: 'Ofbiz123!', currentPasswordVerify: 'Ofbiz456!'])
        assert mismatch.code == 42264: "密码不一致应 42264: ${mismatch}"

        Map ok = callOrg(admin, 'carpaiOrgCreateUserLogin', [
                partyId: partyId, userLoginId: loginId, currentPassword: 'Ofbiz123!'])
        assert ok.code == 0 && ok.httpResponseStatus == 201 && ok.data.enabled == 'Y': "建账号应 201 启用: ${ok}"
        assert ok.data.partyId == partyId: "账号应关联主体: ${ok.data}"

        Map dup = callOrg(admin, 'carpaiOrgCreateUserLogin', [
                partyId: partyId, userLoginId: loginId, currentPassword: 'Ofbiz123!'])
        assert dup.code == 40921: "账号重复应 40921: ${dup}"

        Map detail = callOrg(admin, 'carpaiOrgGetParty', [partyId: partyId])
        assert detail.data.userLogins.any { it.userLoginId == loginId }: "详情应含新账号: ${detail.data}"

        Map disabled = callOrg(admin, 'carpaiOrgDisableUserLogin', [userLoginId: loginId])
        assert disabled.code == 0 && disabled.data.enabled == 'N': "停用应成功: ${disabled}"

        Map enabled = callOrg(admin, 'carpaiOrgEnableUserLogin', [userLoginId: loginId])
        assert enabled.code == 0 && enabled.data.enabled == 'Y': "启用应成功: ${enabled}"

        Map disableAdmin = callOrg(admin, 'carpaiOrgDisableUserLogin', [userLoginId: 'admin'])
        assert disableAdmin.code == 42264: "停用内置 admin 应 42264: ${disableAdmin}"

        Map missing = callOrg(admin, 'carpaiOrgDisableUserLogin', [userLoginId: "nope_${tag}"])
        assert missing.code == 40442: "停用不存在账号应 40442: ${missing}"
    }

    @Test
    void partyStatusToggle() {
        GenericValue admin = getUserLogin('admin')
        String tag = uniqueTag()

        Map created = callOrg(admin, 'carpaiOrgCreateParty', [partyTypeId: 'PERSON', lastName: "Zhou${tag}"])
        String partyId = created.data.partyId

        Map badStatus = callOrg(admin, 'carpaiOrgSetPartyStatus', [partyId: partyId, statusId: 'PAUSED'])
        assert badStatus.code == 42264: "statusId 非法应 42264: ${badStatus}"

        Map disabled = callOrg(admin, 'carpaiOrgSetPartyStatus', [partyId: partyId, statusId: 'PARTY_DISABLED'])
        assert disabled.code == 0 && disabled.data.statusId == 'PARTY_DISABLED': "停用主体应成功: ${disabled.data}"

        Map enabled = callOrg(admin, 'carpaiOrgSetPartyStatus', [partyId: partyId, statusId: 'PARTY_ENABLED'])
        assert enabled.code == 0 && enabled.data.statusId == 'PARTY_ENABLED': "启用主体应成功: ${enabled.data}"

        Map missing = callOrg(admin, 'carpaiOrgSetPartyStatus', [partyId: "NOPE_${tag}", statusId: 'PARTY_DISABLED'])
        assert missing.code == 40441: "主体不存在应 40441: ${missing}"
    }
}
