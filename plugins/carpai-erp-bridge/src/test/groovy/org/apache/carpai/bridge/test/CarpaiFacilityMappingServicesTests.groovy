package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * D2 主体-店铺-仓库角色映射回归：
 * 管理员 CRUD、非管理员 40307、参数 42255、同作用域 ACTIVE 重复 40914、
 * 解析评分/停用后 40430。测试数据由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiFacilityMappingServicesTests implements JupiterTestHelper {

    @Test
    void mappingLifecyclePermissionDuplicateAndResolve() {
        GenericValue admin = getUserLogin('admin')
        GenericValue outsider = createUser('ut_fm_user', 'UT_FM_PARTY')
        createBaseData()

        assert callAs(outsider, 'carpaiUpsertFacilityMapping', validPayload()).code == 40307
        assert callAs(admin, 'carpaiUpsertFacilityMapping',
                validPayload(facilityRole: 'BAD_ROLE')).code == 42255
        assert callAs(admin, 'carpaiUpsertFacilityMapping',
                validPayload(facilityId: 'UT_FM_MISSING')).code == 40412

        Map created = callAs(admin, 'carpaiUpsertFacilityMapping', validPayload())
        assert created.code == 0: "创建映射失败: ${created}"
        assert created.httpResponseStatus == 201
        String mappingId = created.data.mappingId
        assert mappingId

        Map duplicate = callAs(admin, 'carpaiUpsertFacilityMapping', validPayload())
        assert duplicate.code == 40914: "重复 ACTIVE 映射应 40914: ${duplicate}"

        Map resolved = callAs(admin, 'carpaiResolveFacilityMapping', [
                storeCode: 'ut_fm_store', productId: 'UT-FM-001', facilityRole: 'GW'
        ])
        assert resolved.code == 0: "解析映射失败: ${resolved}"
        assert resolved.data.mappingId == mappingId
        assert resolved.data.source == 'MAPPING'

        Map resolvedByStoreId = callAs(admin, 'carpaiResolveFacilityMapping', [
                storeId: 'UT_FM_STORE', productId: 'UT-FM-001', facilityRole: 'GW'
        ])
        assert resolvedByStoreId.code == 0: "按 ProductStore ID 解析映射失败: ${resolvedByStoreId}"
        assert resolvedByStoreId.data.mappingId == mappingId

        Map explicit = callAs(admin, 'carpaiResolveFacilityMapping', [
                storeCode: 'ut_fm_store', productId: 'UT-FM-001', facilityRole: 'GW',
                facilityId: 'UT_FM_GW'
        ])
        assert explicit.code == 0 && explicit.data.source == 'EXPLICIT'

        Map disabled = callAs(admin, 'carpaiSetFacilityMappingStatus', [
                mappingId: mappingId, statusId: 'DISABLED'
        ])
        assert disabled.code == 0: "停用映射失败: ${disabled}"

        Map missing = callAs(admin, 'carpaiResolveFacilityMapping', [
                storeCode: 'ut_fm_store', productId: 'UT-FM-001', facilityRole: 'GW'
        ])
        assert missing.code == 40430

        Map list = callAs(admin, 'carpaiListFacilityMappings', [storeCode: 'ut_fm_store'])
        assert list.code == 0 && list.data.items.any { it.mappingId == mappingId }
    }

    private Map validPayload(Map overrides = [:]) {
        Map payload = [
                storeId       : 'UT_FM_STORE',
                storeCode     : 'ut_fm_store',
                productId     : 'UT-FM-001',
                facilityRole  : 'GW',
                facilityId    : 'UT_FM_GW',
                priority      : 100,
                statusId      : 'ACTIVE',
                sourceType    : 'MANUAL',
                note          : 'unit test mapping'
        ]
        payload.putAll(overrides)
        return payload
    }

    private void createBaseData() {
        if (EntityQuery.use(getDelegator()).from('Facility').where('facilityId', 'UT_FM_GW').queryOne() == null) {
            getDelegator().makeValue('Facility', [
                    facilityId: 'UT_FM_GW', facilityTypeId: 'WAREHOUSE',
                    ownerPartyId: '_NA_', facilityName: 'UT Facility GW'
            ]).create()
        }
        if (EntityQuery.use(getDelegator()).from('Facility').where('facilityId', 'UT_FM_FG').queryOne() == null) {
            getDelegator().makeValue('Facility', [
                    facilityId: 'UT_FM_FG', facilityTypeId: 'WAREHOUSE',
                    ownerPartyId: '_NA_', facilityName: 'UT Facility FG'
            ]).create()
        }
        if (EntityQuery.use(getDelegator()).from('Product').where('productId', 'UT-FM-001').queryOne() == null) {
            getDelegator().makeValue('Product', [
                    productId: 'UT-FM-001', productTypeId: 'FINISHED_GOOD',
                    productName: 'UT FM Product', internalName: 'UT FM Product',
                    quantityUomId: 'UOM_PIECE'
            ]).create()
        }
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

    private Map callAs(GenericValue userLogin, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = userLogin
        return getDispatcher().runSync(serviceName, params)
    }
}
