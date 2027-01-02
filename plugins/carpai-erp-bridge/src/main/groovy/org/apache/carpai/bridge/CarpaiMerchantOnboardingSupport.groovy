package org.apache.carpai.bridge

import org.apache.ofbiz.entity.GenericValue

/**
 * ONB-1 平台商家入驻：常量、USCC/联系方式校验、状态机迁移表与视图组装。
 * 无状态工具类；所有写操作与鉴权在 CarpaiMerchantOnboardingServices。
 */
final class CarpaiMerchantOnboardingSupport {

    static final List<String> STORE_TYPES = ['FACTORY', 'DEALER', 'CATEGORY'].asImmutable()
    static final Map<String, String> STORE_TYPE_ENUM = [
            FACTORY: 'MST_FACTORY',
            DEALER: 'MST_DEALER',
            CATEGORY: 'MST_CATEGORY'
    ].asImmutable()

    static final List<String> QUAL_TYPES = [
            'BUSINESS_LICENSE', 'LEGAL_ID', 'BANK_PERMIT', 'BRAND_AUTH', 'INDUSTRY_LICENSE', 'OTHER'
    ].asImmutable()

    static final String ST_DRAFT = 'DRAFT'
    static final String ST_SUBMITTED = 'SUBMITTED'
    static final String ST_REVIEWING = 'REVIEWING'
    static final String ST_SUPPLEMENT = 'SUPPLEMENT'
    static final String ST_APPROVED = 'APPROVED'
    static final String ST_REJECTED = 'REJECTED'
    static final String ST_PROVISIONING = 'PROVISIONING'
    static final String ST_ACTIVE = 'ACTIVE'
    static final String ST_PROV_FAILED = 'PROV_FAILED'

    /** 允许的状态迁移；key=当前状态，value=可调用动作集合（与 REST 动作同名）。 */
    static final Map<String, List<String>> ALLOWED_ACTIONS = [
            (ST_DRAFT): ['submit', 'deleteDraft', 'saveDraft'],
            (ST_SUBMITTED): ['accept', 'reject'],
            (ST_REVIEWING): ['requestSupplement', 'approve', 'reject'],
            (ST_SUPPLEMENT): ['resubmit', 'reject'],
            (ST_APPROVED): ['provision', 'provisionRetry'],
            (ST_PROVISIONING): ['provisionRetry'],
            (ST_PROV_FAILED): ['provisionRetry', 'approve'],
            (ST_ACTIVE): []
    ].asImmutable()

    static final List<String> IN_FLIGHT_STATUSES = [ST_SUBMITTED, ST_REVIEWING, ST_SUPPLEMENT].asImmutable()

    static final String REVIEWER_GROUP = 'CARPAI_ONB_REVIEWER'
    static final String SELLER_GROUP = 'CARPAI_SELLER'
    static final String APPLICANT_GROUP = 'CARPAI_ONB_APPLICANT'
    static final String SELLER_ROLE = 'MARKET_SELLER'

    /** GB 32100-2015 统一社会信用代码字符集（31 个，去除 I/O/S/V/Z）。 */
    private static final String USCC_CHARSET = '0123456789ABCDEFGHJKLMNPQRTUWXY'
    private static final int[] USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]

    private CarpaiMerchantOnboardingSupport() {
    }

    static String trimToNull(Object value) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        return text.isEmpty() ? null : text
    }

    static String normalizeUpper(Object value) {
        String text = trimToNull(value)
        return text == null ? null : text.toUpperCase(Locale.ROOT)
    }

    /** 18 位 USCC：长度、字符集与 GB32100 加权校验位。 */
    static boolean validUscc(String uscc) {
        if (uscc == null || uscc.length() != 18) {
            return false
        }
        int sum = 0
        for (int i = 0; i < 17; i++) {
            int idx = USCC_CHARSET.indexOf((int) uscc.charAt(i))
            if (idx < 0) {
                return false
            }
            sum += idx * USCC_WEIGHTS[i]
        }
        int expected = (31 - (sum % 31)) % 31
        int last = USCC_CHARSET.indexOf((int) uscc.charAt(17))
        return last >= 0 && last == expected
    }

    /** 手机号（11 位 1 开头）或带区号座机（如 021-12345678）。 */
    static boolean validPhone(String phone) {
        if (phone == null) {
            return false
        }
        return phone ==~ /1[3-9]\d{9}/ || phone ==~ /0\d{2,3}-?\d{7,8}/
    }

    static boolean validEmail(String email) {
        if (email == null) {
            return false
        }
        return email ==~ /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
    }

    /**
     * 校验申请主体字段。submitting=true 时强制提交级必填与材料规则；false（草稿）仅做格式校验。
     * @param hasLicense 是否已登记 BUSINESS_LICENSE 资质
     * @param hasBrandAuth 是否已登记 BRAND_AUTH 资质
     * @return 错误信息列表，空列表表示通过
     */
    static List<String> validateApplicationBody(Map body, boolean submitting, boolean hasLicense, boolean hasBrandAuth) {
        List<String> errors = []
        String uscc = normalizeUpper(body.uscc)
        String storeType = normalizeUpper(body.storeType)
        String phone = trimToNull(body.contactPhone)
        String email = trimToNull(body.contactEmail)

        if (uscc != null && !validUscc(uscc)) {
            errors.add('统一社会信用代码应为 18 位且校验位正确（GB32100）')
        }
        if (storeType != null && !STORE_TYPES.contains(storeType)) {
            errors.add("storeType 非法：${storeType}；合法值 ${STORE_TYPES.join('/')}")
        }
        if (phone != null && !validPhone(phone)) {
            errors.add('联系电话格式不正确（需 11 位手机号或区号-座机）')
        }
        if (email != null && !validEmail(email)) {
            errors.add('联系邮箱格式不正确')
        }

        if (submitting) {
            if (uscc == null) {
                errors.add('缺少统一社会信用代码 uscc')
            }
            if (trimToNull(body.enterpriseName) == null) {
                errors.add('缺少企业名称 enterpriseName')
            }
            if (trimToNull(body.legalPersonName) == null) {
                errors.add('缺少法定代表人 legalPersonName')
            }
            if (trimToNull(body.shopName) == null) {
                errors.add('缺少拟开店铺名称 shopName')
            }
            if (storeType == null) {
                errors.add('缺少店铺类型 storeType')
            }
            if (trimToNull(body.contactName) == null) {
                errors.add('缺少联系人 contactName')
            }
            if (phone == null) {
                errors.add('缺少联系电话 contactPhone')
            } else if (!validPhone(phone)) {
                errors.add('联系电话格式不正确')
            }
            if (email == null) {
                errors.add('缺少联系邮箱 contactEmail')
            } else if (!validEmail(email)) {
                errors.add('联系邮箱格式不正确')
            }
            if (trimToNull(body.categoryCodes) == null) {
                errors.add('至少选择一个经营类目 categoryCodes')
            }
            if (!hasLicense) {
                errors.add('提交前必须上传营业执照（BUSINESS_LICENSE 资质）')
            }
            if (STORE_TYPES[1] == storeType && !hasBrandAuth) {
                errors.add('授权经销店（DEALER）必须上传品牌授权书（BRAND_AUTH 资质）')
            }
            if (body.agreementAccepted != true && !'Y'.equalsIgnoreCase(body.agreementAccepted as String)) {
                errors.add('必须勾选并接受《平台入驻服务协议》agreementAccepted=Y')
            }
        }
        return errors
    }

    @SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
    static Map applicationView(GenericValue row, List<Map> categories = null,
                               List<Map> qualifications = null, List<Map> logs = null) {
        if (row == null) {
            return null
        }
        Map view = [
                applicationId: row.getString('applicationId'),
                applicationNo: row.getString('applicationNo'),
                applicantUserLoginId: row.getString('applicantUserLoginId'),
                contactPartyId: row.getString('contactPartyId'),
                merchantPartyId: row.getString('merchantPartyId'),
                shopName: row.getString('shopName'),
                storeType: row.getString('storeType'),
                uscc: row.getString('uscc'),
                businessLicenseNo: row.getString('businessLicenseNo'),
                enterpriseName: row.getString('enterpriseName'),
                legalPersonName: row.getString('legalPersonName'),
                registeredAddress: row.getString('registeredAddress'),
                contactName: row.getString('contactName'),
                contactPhone: row.getString('contactPhone'),
                contactEmail: row.getString('contactEmail'),
                brandNames: row.getString('brandNames'),
                categoryCodes: row.getString('categoryCodes'),
                agreementAccepted: row.getString('agreementAccepted'),
                statusId: row.getString('statusId'),
                submittedAt: row.getTimestamp('submittedAt'),
                reviewedAt: row.getTimestamp('reviewedAt'),
                decidedAt: row.getTimestamp('decidedAt'),
                activatedAt: row.getTimestamp('activatedAt'),
                reviewerUserLoginId: row.getString('reviewerUserLoginId'),
                reviewComment: row.getString('reviewComment'),
                supplementNote: row.getString('supplementNote'),
                provisionRef: row.getString('provisionRef'),
                provisionError: row.getString('provisionError'),
                createdDate: row.getTimestamp('createdDate'),
                lastUpdatedStamp: row.getTimestamp('lastUpdatedStamp')
        ]
        if (categories != null) {
            view.categories = categories
        }
        if (qualifications != null) {
            view.qualifications = qualifications
        }
        if (logs != null) {
            view.logs = logs
        }
        return view
    }

    @SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
    static Map qualificationView(GenericValue row) {
        return row == null ? null : [
                qualificationId: row.getString('qualificationId'),
                applicationId: row.getString('applicationId'),
                qualType: row.getString('qualType'),
                fileName: row.getString('fileName'),
                mimeType: row.getString('mimeType'),
                fileSize: row.getLong('fileSize'),
                contentLocation: row.getString('contentLocation'),
                fileHashSha256: row.getString('fileHashSha256'),
                statusId: row.getString('statusId'),
                expireDate: row.getTimestamp('expireDate'),
                reviewNote: row.getString('reviewNote'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')
        ]
    }

    @SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
    static Map reviewLogView(GenericValue row) {
        return row == null ? null : [
                reviewLogId: row.getString('reviewLogId'),
                applicationId: row.getString('applicationId'),
                action: row.getString('action'),
                fromStatusId: row.getString('fromStatusId'),
                toStatusId: row.getString('toStatusId'),
                operatorUserLoginId: row.getString('operatorUserLoginId'),
                operatorRole: row.getString('operatorRole'),
                comment: row.getString('comment'),
                createdStamp: row.getTimestamp('createdStamp')
        ]
    }

    /** 招商首页/申请表配置：店型、资质清单、材料与协议占位（正式文案待法务 OQ3）。 */
    static Map configView() {
        return [
                storeTypes: [
                        [code: 'FACTORY', enumId: 'MST_FACTORY', name: '工厂/品牌店',
                         tmallMapping: '旗舰店', requiredQualTypes: ['BUSINESS_LICENSE'],
                         description: '自产工厂或自有品牌，需营业执照与品牌/生产资质（选填）。'],
                        [code: 'DEALER', enumId: 'MST_DEALER', name: '授权经销店',
                         tmallMapping: '专卖店', requiredQualTypes: ['BUSINESS_LICENSE', 'BRAND_AUTH'],
                         description: '持品牌授权经营，必须上传品牌授权书（ONB-1 不做授权链验真）。'],
                        [code: 'CATEGORY', enumId: 'MST_CATEGORY', name: '工业品专营店',
                         tmallMapping: '专营店/卖场', requiredQualTypes: ['BUSINESS_LICENSE'],
                         description: '同一工业品大类下多品牌/多类目经营，至少选择一个经营类目。']
                ],
                qualTypes: QUAL_TYPES.collect { String code ->
                    [code: code, enumId: ('MQT_' + code), name: qualTypeName(code)]
                },
                categoryPresets: [
                        [code: 'SEN', name: '传感器'],
                        [code: 'CBL', name: '工业线缆'],
                        [code: 'CTN', name: '包装耗材'],
                        [code: 'STL', name: '钢材供应链'],
                        [code: 'MRO', name: 'MRO 工业品'],
                        [code: 'LOG', name: '物流装备']
                ],
                agreement: [
                        version: 'ONB-1-DRAFT',
                        title: '平台入驻服务协议（占位文本，待法务确认）',
                        acceptedRequired: true
                ],
                feeNote: 'ONB-1 本地演示阶段免收入驻费/保证金；保证金、年费与佣金分账在 ONB-3 提供。',
                processSteps: ['提交入驻材料', '平台审核（受理/补正/通过）', '开通卖家账号与店铺', '店铺上线（商品/库存/直播/增长）']
        ]
    }

    static String qualTypeName(String code) {
        switch (code) {
            case 'BUSINESS_LICENSE': return '营业执照'
            case 'LEGAL_ID': return '法定代表人身份证'
            case 'BANK_PERMIT': return '开户许可/对公账户证明'
            case 'BRAND_AUTH': return '品牌授权书'
            case 'INDUSTRY_LICENSE': return '行业生产/经营许可证'
            default: return '其他资质材料'
        }
    }

    /** 列表场景对 PII 做轻量掩码；详情与审核台按权限返回明文。 */
    @SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
    static Map maskApplicationView(Map view) {
        if (view == null) {
            return null
        }
        if (view.uscc && view.uscc.length() == 18) {
            view.uscc = view.uscc.substring(0, 6) + '********' + view.uscc.substring(14)
        }
        if (view.contactPhone && view.contactPhone.length() == 11) {
            view.contactPhone = view.contactPhone.substring(0, 3) + '****' + view.contactPhone.substring(7)
        }
        if (view.contactEmail && view.contactEmail.contains('@')) {
            int at = view.contactEmail.indexOf('@')
            view.contactEmail = view.contactEmail.substring(0, Math.min(2, at)) + '***' + view.contactEmail.substring(at)
        }
        return view
    }

}
