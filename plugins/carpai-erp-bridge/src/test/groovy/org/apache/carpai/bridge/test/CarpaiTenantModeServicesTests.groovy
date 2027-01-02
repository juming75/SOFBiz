package org.apache.carpai.bridge.test

import java.sql.Timestamp
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * D1 经销商模式切片回归：
 * 1) 租户档案仅 FULLADMIN 可写（40306），参数校验 42254，partyId 级 upsert 生命周期；
 * 2) DEALER 主体在守卫自检与服务 ECA 两条链路上被 MANUFACTURING/HUMANRES 关闭域阻断（40305），
 *    且写 CarpaiAuthAudit(DLR_DOMAIN_DENY)；FACTORY 主体与管理员不受影响。
 * 测试事务结束由 Jupiter 容器统一回滚，不做独立 JDBC 清理。
 */
@JunitJupiterTest
class CarpaiTenantModeServicesTests implements JupiterTestHelper {

    @Test
    void tenantProfileAdminOnlyValidationAndUpsertLifecycle() {
        GenericValue admin = getUserLogin('admin')
        GenericValue dealer = createUser('ut_d1_dealer', 'UT_D1_DLR')

        // 非管理员查/写档案一律 40306（防经销商自行切换模式提权）
        assert callAs(dealer, 'carpaiListTenantProfiles', [:]).code == 40306
        assert callAs(dealer, 'carpaiUpsertTenantProfile',
                [partyId: 'UT_D1_DLR', tenantMode: 'DEALER', dealerDeployment: 'MULTI_TENANT']).code == 40306

        // 参数校验 42254
        assert upsert([partyId: 'UT_D1_DLR', tenantMode: 'BAD_MODE']).code == 42254
        assert upsert([partyId: 'UT_D1_DLR', tenantMode: 'DEALER']).code == 42254
        assert upsert([partyId: 'UT_D1_DLR', tenantMode: 'DEALER', dealerDeployment: 'NOPE']).code == 42254
        assert upsert([partyId: '', tenantMode: 'FACTORY']).code == 42254
        assert upsert([partyId: 'UT_D1_DLR', tenantMode: 'FACTORY', statusId: 'WEIRD']).code == 42254

        // 建档 201
        Map created = upsert([partyId: 'UT_D1_DLR', tenantMode: 'DEALER',
                              dealerDeployment: 'MULTI_TENANT', externalErpVendor: 'custom'])
        assert created.code == 0: "建档失败: ${created}"
        assert created.httpResponseStatus == 201
        assert created.data.created == true
        assert created.data.profile.tenantMode == 'DEALER'
        assert created.data.profile.dealerDeployment == 'MULTI_TENANT'

        // 同 partyId 再次提交走更新（upsert 幂等，不产生 40913）
        Map updated = upsert([partyId: 'UT_D1_DLR', tenantMode: 'DEALER', dealerDeployment: 'STANDALONE_TRIM'])
        assert updated.code == 0: "更新失败: ${updated}"
        assert updated.data.updated == true
        assert updated.data.profile.dealerDeployment == 'STANDALONE_TRIM'

        Map list = callAs(admin, 'carpaiListTenantProfiles', [:])
        assert list.code == 0
        assert list.data.profiles.any { it.partyId == 'UT_D1_DLR' && it.dealerDeployment == 'STANDALONE_TRIM' }

        // 按 tenantProfileId 查询单档案（40429 不存在 / 40306 非管理员 / 200 正常）
        String utProfileId = EntityQuery.use(getDelegator()).from('CarpaiTenantProfile')
                .where('partyId', 'UT_D1_DLR').queryOne()?.getString('tenantProfileId')
        Map got = callAs(admin, 'carpaiGetTenantProfile', [tenantProfileId: utProfileId])
        assert got.code == 0: "按 id 查询失败: ${got}"
        assert got.data.profile.partyId == 'UT_D1_DLR'
        assert got.data.profile.dealerDeployment == 'STANDALONE_TRIM'
        Map missing = callAs(admin, 'carpaiGetTenantProfile', [tenantProfileId: 'UT_D1_NO_SUCH'])
        assert missing.code == 40429 && missing.httpResponseStatus == 404: "不存在档案应 40429: ${missing}"
        assert callAs(dealer, 'carpaiGetTenantProfile', [tenantProfileId: utProfileId]).code == 40306
        assert callAs(admin, 'carpaiGetTenantProfile', [:]).code == 42254

        List<GenericValue> upsertAudits = EntityQuery.use(getDelegator()).from('CarpaiAuthAudit')
                .where('eventType', 'TENANT_UPSERT', 'userLoginId', 'admin').queryList()
        assert upsertAudits.size() >= 2
        assert upsertAudits*.getString('reason').any { it?.contains('created') }
        assert upsertAudits*.getString('reason').any { it?.contains('updated') }
    }

    @Test
    void dealerGuardBlocksDomainCheckAndManufacturingEca() {
        GenericValue admin = getUserLogin('admin')
        GenericValue dealer = createUser('ut_d1_guard', 'UT_D1_GUARD')
        assert upsert([partyId: 'UT_D1_GUARD', tenantMode: 'DEALER', dealerDeployment: 'MULTI_TENANT']).code == 0
        GenericValue factory = createUser('ut_d1_fac', 'UT_D1_FAC')
        assert upsert([partyId: 'UT_D1_FAC', tenantMode: 'FACTORY']).code == 0

        // DEALER 模式解析
        Map mode = callAs(dealer, 'carpaiGetTenantMode', [:])
        assert mode.code == 0: "模式解析失败: ${mode}"
        assert mode.data.tenantMode == 'DEALER'
        assert mode.data.source == 'PROFILE'
        assert mode.data.enforcedClosedDomains == ['MANUFACTURING', 'HUMANRES']

        // 守卫自检：关闭域 40305 并审计；开放域放行
        assert callAs(dealer, 'carpaiCheckTenantDomain', [domain: 'MANUFACTURING']).code == 40305
        assert callAs(dealer, 'carpaiCheckTenantDomain', [domain: 'HUMANRES']).code == 40305
        Map allowed = callAs(dealer, 'carpaiCheckTenantDomain', [domain: 'INVENTORY'])
        assert allowed.code == 0 && allowed.data.allowed == true

        // 非法域 42254（管理员也不接受未登记域）
        assert callAs(admin, 'carpaiCheckTenantDomain', [domain: 'NOT_A_DOMAIN']).code == 42254

        // FACTORY 主体与平台管理员访问制造域不受影响
        assert callAs(factory, 'carpaiCheckTenantDomain', [domain: 'MANUFACTURING']).code == 0
        assert callAs(admin, 'carpaiCheckTenantDomain', [domain: 'MANUFACTURING']).code == 0

        // ECA 端到端：直接调用制造写服务 createProductionRun，auth 事件守卫 fail，目标引擎不执行。
        // 框架顺序：auth 事件 ECA 先于 ServiceDispatcher.checkAuth 执行，但 ECA 的 fail Map 只会跳过目标引擎，
        // 随后 checkAuth 仍会校验 stock 服务权限；无 MANUFACTURING_CREATE 的账号会先抛 ServiceAuthException
        // （这是 CARPAI_DEALER 最小权限组的第一道 fail-closed）。这里给测试账号授予测试专用 stock 权限，
        // 模拟「账号持有更宽权限但主体档案为 DEALER」的越权误配场景，验证模式守卫是第二道强制点。
        grantStockPermission('ut_d1_guard', 'UT_D1_MFG', 'MANUFACTURING_CREATE')
        // 故意不给必填字段：若守卫未阻断，会进入校验/引擎并产生另一类错误，从而被下面断言捕获。
        Map ecaResult = getDispatcher().runSync('createProductionRun',
                [userLogin: dealer, productId: 'UT-D1-NO-SUCH-PRODUCT'])
        assert ecaResult.responseMessage == 'fail': "ECA 未阻断制造写服务: ${ecaResult}"
        assert (ecaResult.errorMessage ?: '').contains('MANUFACTURING')
        // 注意：自定义信封 code=40305 不是 createProductionRun 的 OUT 参数，ECA resultToResult 会过滤掉，
        // 40305 码值由上方 carpaiCheckTenantDomain 自检链路断言；ECA 链路只保证 fail + 可读原因 + 审计。

        // 拒绝审计：两次守卫自检 + 一次 ECA 拦截，且 ECA 审计 reason 带目标服务名
        List<GenericValue> denies = EntityQuery.use(getDelegator()).from('CarpaiAuthAudit')
                .where('eventType', 'DLR_DOMAIN_DENY', 'userLoginId', 'ut_d1_guard').queryList()
        assert denies.size() >= 3: "DLR_DOMAIN_DENY 审计不足: ${denies.size()}"
        assert denies*.getString('reason').any { it?.contains('MANUFACTURING') }
        assert denies*.getString('reason').any { it?.contains('createProductionRun') }
    }

    private GenericValue createUser(String userLoginId, String partyId) {
        if (EntityQuery.use(getDelegator()).from('UserLogin').where('userLoginId', userLoginId).queryOne() == null) {
            getDelegator().makeValue('Party', [
                    partyId: partyId, partyTypeId: 'PERSON', statusId: 'PARTY_ENABLED'
            ]).create()
            getDelegator().makeValue('UserLogin', [
                    userLoginId: userLoginId,
                    currentPassword: '{SHA}47b56994cbc2b6d10aa1be30f70165adb305a41a',
                    partyId: partyId,
                    enabled: 'Y',
                    hasLoggedOut: 'N'
            ]).create()
        }
        return getUserLogin(userLoginId)
    }

    private void grantStockPermission(String userLoginId, String groupId, String permissionId) {
        if (EntityQuery.use(getDelegator()).from('SecurityGroup').where('groupId', groupId).queryOne() == null) {
            getDelegator().makeValue('SecurityGroup', [groupId: groupId, groupName: "UT D1 ${groupId}"]).create()
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        if (EntityQuery.use(getDelegator()).from('SecurityGroupPermission')
                .where('groupId', groupId, 'permissionId', permissionId).queryOne() == null) {
            getDelegator().makeValue('SecurityGroupPermission',
                    [groupId: groupId, permissionId: permissionId, fromDate: now]).create()
        }
        if (EntityQuery.use(getDelegator()).from('UserLoginSecurityGroup')
                .where('userLoginId', userLoginId, 'groupId', groupId).queryOne() == null) {
            getDelegator().makeValue('UserLoginSecurityGroup',
                    [userLoginId: userLoginId, groupId: groupId, fromDate: now]).create()
        }
    }

    private Map upsert(Map fields) {
        return callAs(getUserLogin('admin'), 'carpaiUpsertTenantProfile', fields)
    }

    private Map callAs(GenericValue userLogin, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = userLogin
        return getDispatcher().runSync(serviceName, params)
    }

}
