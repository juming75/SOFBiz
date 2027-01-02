package org.apache.carpai.bridge.test

import java.sql.Timestamp
import org.apache.carpai.bridge.CarpaiMerchantOnboardingSupport
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * ONB-1 平台商家入驻切片回归：
 * 1) 公开配置与 GB32100 USCC 校验位；
 * 2) 草稿提交的聚合校验（42259）、申请人越权审核（40311）、跨申请人访问（40433）；
 * 3) 完整生命周期 submit→accept→supplement→resubmit→accept→approve→ACTIVE，
 *    并核验开通产物（Party/PartyRole/USCC 标识/CARPAI_SELLER 组/租户档案/ProductStore）与重复 approve 守卫；
 * 4) 驳回状态守卫、在途 USCC 冲突（40916）。
 * 测试事务由 Jupiter 容器统一回滚，不做独立 JDBC 清理。
 */
@JunitJupiterTest
class CarpaiMerchantOnboardingServicesTests implements JupiterTestHelper {

    private static final String PASSWORD_HASH = '{SHA}47b56994cbc2b6d10aa1be30f70165adb305a41a'
    private static final String REVIEWER_GROUP = 'CARPAI_ONB_REVIEWER'
    private static final String SELLER_GROUP = 'CARPAI_SELLER'
    private static final String USCC_CHARSET = '0123456789ABCDEFGHJKLMNPQRTUWXY'
    private static final int[] USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]
    private static int usccSeq = 0

    @Test
    void publicConfigAndUsccChecksum() {
        Map config = getDispatcher().runSync('carpaiGetOnboardingConfig', [:])
        assert config.code == 0: "招商配置读取失败: ${config}"
        assert config.data.storeTypes*.code == ['FACTORY', 'DEALER', 'CATEGORY']
        assert config.data.categoryPresets.size() == 6
        assert config.data.agreement.version == 'ONB-1-DRAFT'

        String validUscc = uniqueUscc()
        assert CarpaiMerchantOnboardingSupport.validUscc(validUscc)
        String last = validUscc.substring(17)
        String flipped = last == '0' ? '1' : '0'
        String invalidUscc = validUscc.substring(0, 17) + flipped
        assert !CarpaiMerchantOnboardingSupport.validUscc(invalidUscc)
        assert !CarpaiMerchantOnboardingSupport.validUscc('91310120MA1FL3XY2K')
    }

    @Test
    void draftSubmitAggregatesValidationAndOwnerGuards() {
        GenericValue applicant = createUser('ut_onb_app_v', 'UT_ONB_APPL_V')
        GenericValue other = createUser('ut_onb_oth_v', 'UT_ONB_OTH_V')

        Map badDraft = callAs(applicant, 'carpaiSaveMerchantApplication', [
                shopName: '校验草稿', storeType: 'FACTORY',
                uscc: '91310120MA1FL3XY2K', contactPhone: '12345', contactEmail: 'not-an-email',
                agreementAccepted: 'N'
        ])
        assert badDraft.code == 0: "草稿保存应宽松: ${badDraft}"
        String badNo = badDraft.data.application.applicationNo

        Map submitBad = callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: badNo])
        assert submitBad.code == 42259
        String message = submitBad.message ?: ''
        assert message.contains('统一社会信用代码')
        assert message.contains('联系电话')
        assert message.contains('邮箱')
        assert message.contains('营业执照')
        assert message.contains('agreementAccepted')

        // 其他申请人不可见、不可登记资质（40433 不暴露存在性）
        assert callAs(other, 'carpaiGetMerchantApplication', [applicationNo: badNo]).code == 40433
        assert callAs(other, 'carpaiRegisterMerchantQualification',
                [applicationNo: badNo, qualType: 'BUSINESS_LICENSE', fileName: 'a.pdf']).code == 40433

        // 申请人不能进入审核队列
        assert callAs(applicant, 'carpaiListMerchantReviewQueue', [:]).code == 40311
    }

    @Test
    void fullLifecycleApprovesAndProvisionsStore() {
        GenericValue applicant = createUser('ut_onb_app_life', 'UT_ONB_APPL_LIFE')
        GenericValue reviewer = createReviewer('ut_onb_rev_life', 'UT_ONB_REV_LIFE')
        String uscc = uniqueUscc()

        Map created = callAs(applicant, 'carpaiSaveMerchantApplication', validBody(uscc, 'LIFE'))
        assert created.code == 0 && created.httpResponseStatus == 201: "创建申请失败: ${created}"
        String applicationNo = created.data.application.applicationNo
        assert created.data.application.statusId == 'DRAFT'

        Map noLicense = callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: applicationNo])
        assert noLicense.code == 42259 && (noLicense.message ?: '').contains('营业执照')

        Map qual = callAs(applicant, 'carpaiRegisterMerchantQualification', [
                applicationNo: applicationNo, qualType: 'BUSINESS_LICENSE',
                fileName: 'license.pdf', mimeType: 'application/pdf', fileSize: 102400
        ])
        assert qual.code == 0 && qual.httpResponseStatus == 201: "资质登记失败: ${qual}"

        Map submitted = callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: applicationNo])
        assert submitted.code == 0: "提交失败: ${submitted}"
        assert submitted.data.application.statusId == 'SUBMITTED'

        // 申请人越权受理 40311
        assert callAs(applicant, 'carpaiAcceptMerchantApplication', [applicationNo: applicationNo]).code == 40311

        Map accepted = callAs(reviewer, 'carpaiAcceptMerchantApplication', [applicationNo: applicationNo])
        assert accepted.code == 0 && accepted.data.application.statusId == 'REVIEWING'

        assert callAs(reviewer, 'carpaiRequestMerchantSupplement', [applicationNo: applicationNo]).code == 42259
        Map supplement = callAs(reviewer, 'carpaiRequestMerchantSupplement',
                [applicationNo: applicationNo, comment: '请上传清晰的营业执照扫描件'])
        assert supplement.code == 0 && supplement.data.application.statusId == 'SUPPLEMENT'

        Map resubmitted = callAs(applicant, 'carpaiResubmitMerchantSupplement', [applicationNo: applicationNo])
        assert resubmitted.code == 0 && resubmitted.data.application.statusId == 'SUBMITTED'

        assert callAs(reviewer, 'carpaiAcceptMerchantApplication', [applicationNo: applicationNo]).code == 0
        Map approved = callAs(reviewer, 'carpaiApproveMerchantApplication',
                [applicationNo: applicationNo, comment: '材料齐全，审核通过'])
        assert approved.code == 0: "审核通过/开店失败: ${approved}"
        assert approved.data.application.statusId == 'ACTIVE'
        String merchantPartyId = approved.data.application.merchantPartyId
        assert merchantPartyId: 'ACTIVE 申请必须回填 merchantPartyId'

        // 开通产物核验
        GenericValue applicationRow = EntityQuery.use(getDelegator()).from('CarpaiMerchantApplication')
                .where('applicationNo', applicationNo).queryOne()
        assert applicationRow.getString('statusId') == 'ACTIVE'
        assert applicationRow.getString('merchantPartyId') == merchantPartyId

        List<GenericValue> stores = EntityQuery.use(getDelegator()).from('ProductStore')
                .where('payToPartyId', merchantPartyId).queryList()
        assert stores.size() == 1: "应恰好创建一个 ProductStore: ${stores.size()}"
        assert stores[0].getString('storeName') == 'UT_ONB_店铺_LIFE'

        long storeRoles = EntityQuery.use(getDelegator()).from('ProductStoreRole')
                .where('productStoreId', stores[0].getString('productStoreId'),
                        'partyId', merchantPartyId, 'roleTypeId', 'VENDOR').queryCount()
        assert storeRoles == 1

        GenericValue profile = EntityQuery.use(getDelegator()).from('CarpaiTenantProfile')
                .where('partyId', merchantPartyId).queryOne()
        assert profile != null && profile.getString('tenantMode') == 'SELLER'
        assert profile.getString('statusId') == 'ACTIVE'

        long sellerGroups = EntityQuery.use(getDelegator()).from('UserLoginSecurityGroup')
                .where('userLoginId', 'ut_onb_app_life', 'groupId', SELLER_GROUP).queryCount()
        assert sellerGroups == 1
        long partyRoles = EntityQuery.use(getDelegator()).from('PartyRole')
                .where('partyId', merchantPartyId, 'roleTypeId', 'MARKET_SELLER').queryCount()
        assert partyRoles == 1
        long partyIds = EntityQuery.use(getDelegator()).from('PartyIdentification')
                .where('partyId', merchantPartyId, 'partyIdentificationTypeId', 'USCC', 'idValue', uscc).queryCount()
        assert partyIds == 1

        long logs = EntityQuery.use(getDelegator()).from('CarpaiMerchantReviewLog')
                .where('applicationId', applicationRow.getString('applicationId')).queryCount()
        assert logs >= 7: "审核流水不足: ${logs}"

        // 终态守卫：重复 approve / retry 均 40916，且不重复建店
        assert callAs(reviewer, 'carpaiApproveMerchantApplication', [applicationNo: applicationNo]).code == 40916
        assert callAs(reviewer, 'carpaiRetryMerchantProvision', [applicationNo: applicationNo]).code == 40916
        assert EntityQuery.use(getDelegator()).from('ProductStore')
                .where('payToPartyId', merchantPartyId).queryCount() == 1

        // 详情：审核员明文全量；申请人本人走掩码
        Map reviewDetail = callAs(reviewer, 'carpaiGetMerchantReviewDetail', [applicationNo: applicationNo])
        assert reviewDetail.code == 0
        assert reviewDetail.data.application.categories.size() == 2
        assert reviewDetail.data.application.qualifications.size() == 1
        assert reviewDetail.data.application.logs.size() >= 7

        Map ownerDetail = callAs(applicant, 'carpaiGetMerchantApplication', [applicationNo: applicationNo])
        assert ownerDetail.code == 0
        assert ownerDetail.data.application.uscc.contains('********')

        // 队列过滤
        Map queue = callAs(reviewer, 'carpaiListMerchantReviewQueue',
                [status: 'ACTIVE', keyword: 'UT_ONB_店铺_LIFE', page: 1, pageSize: 10])
        assert queue.code == 0
        assert queue.data.applications.any { it.applicationNo == applicationNo }
    }

    @Test
    void rejectGuardsAndInFlightUsccConflict() {
        GenericValue applicant = createUser('ut_onb_app_rej', 'UT_ONB_APPL_REJ')
        GenericValue reviewer = createReviewer('ut_onb_rev_rej', 'UT_ONB_REV_REJ')

        String rejectedNo = createSubmittedApplication(applicant, uniqueUscc(), 'REJ')
        assert callAs(reviewer, 'carpaiRejectMerchantApplication', [applicationNo: rejectedNo]).code == 42259
        Map rejected = callAs(reviewer, 'carpaiRejectMerchantApplication',
                [applicationNo: rejectedNo, comment: '企业信息无法核验'])
        assert rejected.code == 0 && rejected.data.application.statusId == 'REJECTED'
        assert callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: rejectedNo]).code == 40916

        // 同一在途 USCC 的第二单提交被 40916 拦截并带原单号
        String uscc = uniqueUscc()
        String firstNo = createSubmittedApplication(applicant, uscc, 'CF1')
        Map second = callAs(applicant, 'carpaiSaveMerchantApplication', validBody(uscc, 'CF2'))
        assert second.code == 0
        String secondNo = second.data.application.applicationNo
        addLicense(applicant, secondNo)
        Map conflict = callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: secondNo])
        assert conflict.code == 40916: "期望在途 USCC 冲突: ${conflict}"
        assert (conflict.message ?: '').contains(firstNo)
    }

    private String createSubmittedApplication(GenericValue applicant, String uscc, String tag) {
        Map created = callAs(applicant, 'carpaiSaveMerchantApplication', validBody(uscc, tag))
        assert created.code == 0: "创建申请失败: ${created}"
        String applicationNo = created.data.application.applicationNo
        addLicense(applicant, applicationNo)
        Map submitted = callAs(applicant, 'carpaiSubmitMerchantApplication', [applicationNo: applicationNo])
        assert submitted.code == 0: "提交失败: ${submitted}"
        return applicationNo
    }

    private void addLicense(GenericValue applicant, String applicationNo) {
        Map qual = callAs(applicant, 'carpaiRegisterMerchantQualification', [
                applicationNo: applicationNo, qualType: 'BUSINESS_LICENSE',
                fileName: 'license.pdf', mimeType: 'application/pdf', fileSize: 2048
        ])
        assert qual.code == 0: "执照资质登记失败: ${qual}"
    }

    private Map validBody(String uscc, String tag) {
        return [
                shopName: "UT_ONB_店铺_${tag}", storeType: 'FACTORY', uscc: uscc,
                businessLicenseNo: "BL-${tag}", enterpriseName: "UT_ONB 企业 ${tag} 有限公司",
                legalPersonName: '张三', registeredAddress: '上海市浦东新区测试路 88 号',
                contactName: '李四', contactPhone: '13800138000', contactEmail: "ut_onb_${tag.toLowerCase(Locale.ROOT)}@example.com",
                brandNames: 'UTBRAND', categoryCodes: 'SEN,CBL', categoryNames: '传感器,工业线缆',
                agreementAccepted: 'Y'
        ]
    }

    private String uniqueUscc() {
        long seq = usccSeq++
        long n = Math.abs(System.currentTimeMillis() * 1000L + seq) % 10000000000000000L
        String seed17 = '9' + String.format('%016d', n)
        int sum = 0
        for (int i = 0; i < 17; i++) {
            sum += USCC_CHARSET.indexOf((int) seed17.charAt(i)) * USCC_WEIGHTS[i]
        }
        int checkIndex = (31 - (sum % 31)) % 31
        return seed17 + USCC_CHARSET.charAt(checkIndex)
    }

    private GenericValue createReviewer(String userLoginId, String partyId) {
        createUser(userLoginId, partyId)
        Timestamp now = UtilDateTime.nowTimestamp()
        if (EntityQuery.use(getDelegator()).from('SecurityGroup').where('groupId', REVIEWER_GROUP).queryOne() == null) {
            getDelegator().makeValue('SecurityGroup', [groupId: REVIEWER_GROUP, groupName: 'ONB Reviewer']).create()
        }
        if (EntityQuery.use(getDelegator()).from('UserLoginSecurityGroup')
                .where('userLoginId', userLoginId, 'groupId', REVIEWER_GROUP).queryOne() == null) {
            getDelegator().makeValue('UserLoginSecurityGroup',
                    [userLoginId: userLoginId, groupId: REVIEWER_GROUP, fromDate: now]).create()
        }
        return getUserLogin(userLoginId)
    }

    private GenericValue createUser(String userLoginId, String partyId) {
        if (EntityQuery.use(getDelegator()).from('UserLogin').where('userLoginId', userLoginId).queryOne() == null) {
            getDelegator().makeValue('Party', [
                    partyId: partyId, partyTypeId: 'PERSON', statusId: 'PARTY_ENABLED'
            ]).create()
            getDelegator().makeValue('UserLogin', [
                    userLoginId: userLoginId,
                    currentPassword: PASSWORD_HASH,
                    partyId: partyId,
                    enabled: 'Y',
                    hasLoggedOut: 'N'
            ]).create()
        }
        return getUserLogin(userLoginId)
    }

    private Map callAs(GenericValue userLogin, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        if (userLogin != null) {
            params.userLogin = userLogin
        }
        return getDispatcher().runSync(serviceName, params)
    }

}
