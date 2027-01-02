package org.apache.carpai.bridge

import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import groovy.json.JsonOutput

/**
 * ONB-1 平台商家入驻：申请草稿/提交/补正、资质元数据、审核队列/动作、审核通过后幂等开店编排。
 *
 * REST：/rest/carpai/merchant/*（见 api/carpai.rest.xml）。
 * 权威边界：申请/资质/审核/账号/Party/ProductStore/CarpaiTenantProfile 均在 OFBiz；
 * Medusa store_profile 投影由 BFF 在审核通过后同步（本类只在 provisionRef 记录建议投影载荷）。
 */

// ==================== 申请人侧：配置与申请单 ====================

Map carpaiGetOnboardingConfig() {
    return ok(CarpaiMerchantOnboardingSupport.configView())
}

/**
 * 创建入驻申请。默认 DRAFT；body.submit=true 时直接走提交校验（要求资质已登记，常规前端走「先建草稿→传资质→提交」）。
 */
Map carpaiSaveMerchantApplication() {
    String userLoginId = currentUserLoginId()
    if (!userLoginId) {
        return fail(403, 40311, '入驻申请需要登录经办人账号')
    }
    Map body = collectApplicationBody(parameters)
    boolean wantsSubmit = asBoolean(parameters.submit)
    try {
        String applicationId = delegator.getNextSeqId('CarpaiMerchantApplication')
        String applicationNo = nextApplicationNo(applicationId)
        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue application = delegator.makeValue('CarpaiMerchantApplication', [
                applicationId: applicationId,
                applicationNo: applicationNo,
                applicantUserLoginId: userLoginId,
                contactPartyId: parameters.userLogin?.getString('partyId'),
                shopName: CarpaiMerchantOnboardingSupport.trimToNull(body.shopName),
                storeType: CarpaiMerchantOnboardingSupport.normalizeUpper(body.storeType),
                uscc: CarpaiMerchantOnboardingSupport.normalizeUpper(body.uscc),
                businessLicenseNo: CarpaiMerchantOnboardingSupport.trimToNull(body.businessLicenseNo),
                enterpriseName: CarpaiMerchantOnboardingSupport.trimToNull(body.enterpriseName),
                legalPersonName: CarpaiMerchantOnboardingSupport.trimToNull(body.legalPersonName),
                registeredAddress: CarpaiMerchantOnboardingSupport.trimToNull(body.registeredAddress),
                contactName: CarpaiMerchantOnboardingSupport.trimToNull(body.contactName),
                contactPhone: CarpaiMerchantOnboardingSupport.trimToNull(body.contactPhone),
                contactEmail: CarpaiMerchantOnboardingSupport.trimToNull(body.contactEmail),
                brandNames: CarpaiMerchantOnboardingSupport.trimToNull(body.brandNames),
                categoryCodes: CarpaiMerchantOnboardingSupport.trimToNull(body.categoryCodes),
                agreementAccepted: normalizeIndicator(body.agreementAccepted),
                statusId: CarpaiMerchantOnboardingSupport.ST_DRAFT,
                createdByUserLogin: userLoginId,
                createdDate: now,
                lastUpdatedByUserLogin: userLoginId,
                lastUpdatedStamp: now
        ])
        application.create()
        replaceCategories(applicationId, body.categoryCodes, body.categoryNames, now)
        appendLog(applicationId, 'DRAFT_SAVE', null, CarpaiMerchantOnboardingSupport.ST_DRAFT, userLoginId, 'APPLICANT', '创建草稿')
        writeOnbAudit('ONB_CREATE', 'success', userLoginId, applicationNo)

        if (wantsSubmit) {
            Map submitted = doSubmit(application, userLoginId)
            if (submitted != null) {
                return submitted
            }
        }
        GenericValue fresh = reloadApplication(applicationId)
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(fresh)], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#saveApplication')
        return fail(500, 50001, e.getMessage())
    }
}

/** 保存草稿编辑或补正内容（仅 DRAFT/SUPPLEMENT 且为申请本人）。 */
Map carpaiUpdateMerchantApplication() {
    String userLoginId = currentUserLoginId()
    String applicationNo = parameters.applicationNo as String
    GenericValue application = findApplicationByNo(applicationNo)
    if (application == null || !isApplicationOwner(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${applicationNo}")
    }
    String status = application.getString('statusId')
    if (!(status in [CarpaiMerchantOnboardingSupport.ST_DRAFT, CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT])) {
        return fail(409, 40916, "当前状态 ${status} 不允许编辑；仅草稿/待补正申请可修改")
    }
    Map body = collectApplicationBody(parameters)
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        applyEditableFields(application, body)
        application.set('lastUpdatedByUserLogin', userLoginId)
        application.set('lastUpdatedStamp', now)
        application.store()
        replaceCategories(application.getString('applicationId'), body.categoryCodes, body.categoryNames, now)
        appendLog(application.getString('applicationId'), 'DRAFT_SAVE', status, status, userLoginId, 'APPLICANT', '保存申请内容')
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#updateApplication')
        return fail(500, 50001, e.getMessage())
    }
}

/** 草稿正式提交：执行提交级校验与在途 USCC 冲突检查。 */
Map carpaiSubmitMerchantApplication() {
    String userLoginId = currentUserLoginId()
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null || !isApplicationOwner(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${parameters.applicationNo}")
    }
    Map error = doSubmit(application, userLoginId)
    return error ?: ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
}

/** 补正后重新提交（SUPPLEMENT -> SUBMITTED），可携带修改后的主体字段。 */
Map carpaiResubmitMerchantSupplement() {
    String userLoginId = currentUserLoginId()
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null || !isApplicationOwner(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${parameters.applicationNo}")
    }
    if (application.getString('statusId') != CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT) {
        return fail(409, 40916, "仅待补正（SUPPLEMENT）申请可调用补正重提，当前=${application.getString('statusId')}")
    }
    Map body = collectApplicationBody(parameters)
    try {
        applyEditableFields(application, body)
        Timestamp now = UtilDateTime.nowTimestamp()
        application.set('lastUpdatedByUserLogin', userLoginId)
        application.set('lastUpdatedStamp', now)
        application.store()
        replaceCategories(application.getString('applicationId'), body.categoryCodes, body.categoryNames, now)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#resubmitSupplement#save')
        return fail(500, 50001, e.getMessage())
    }
    Map error = doSubmit(application, userLoginId, CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT, 'RESUBMIT')
    return error ?: ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
}

Map carpaiListMyMerchantApplications() {
    String userLoginId = currentUserLoginId()
    if (!userLoginId) {
        return fail(403, 40311, '需要登录后查询我的入驻申请')
    }
    try {
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiMerchantApplication')
                .where('applicantUserLoginId', userLoginId)
                .orderBy('-createdDate').queryList()
        List<Map> items = rows.collect { GenericValue row ->
            CarpaiMerchantOnboardingSupport.maskApplicationView(CarpaiMerchantOnboardingSupport.applicationView(row))
        }
        return ok([applications: items, count: items.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#listMyApplications')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiGetMerchantApplication() {
    String userLoginId = currentUserLoginId()
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null || !canViewApplication(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${parameters.applicationNo}")
    }
    boolean reviewer = isReviewer(userLoginId)
    return ok([application: buildDetailView(application, reviewer)])
}

/** 登记资质件元数据（ONB-1 不接收文件流；受控存储上传在 ONB-2，contentLocation 由上传通道返回）。 */
Map carpaiRegisterMerchantQualification() {
    String userLoginId = currentUserLoginId()
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null || !isApplicationOwner(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${parameters.applicationNo}")
    }
    String rawType = CarpaiMerchantOnboardingSupport.trimToNull(parameters.qualType)
    String qualType = normalizeQualType(rawType)
    if (qualType == null) {
        return fail(422, 42259, "qualType 非法：${rawType}；合法值 ${CarpaiMerchantOnboardingSupport.QUAL_TYPES.join('/')}")
    }
    String fileName = CarpaiMerchantOnboardingSupport.trimToNull(parameters.fileName)
    if (fileName == null) {
        return fail(422, 42259, '资质文件名 fileName 必填')
    }
    String mimeType = CarpaiMerchantOnboardingSupport.trimToNull(parameters.mimeType) ?: guessMime(fileName)
    if (!(mimeType in ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg'])) {
        return fail(422, 42259, "资质附件仅支持 pdf/jpg/png，收到 mimeType=${mimeType}")
    }
    Long fileSize = asLong(parameters.fileSize)
    if (fileSize != null && fileSize > 10L * 1024L * 1024L) {
        return fail(422, 42259, '资质附件大小不能超过 10MB')
    }
    try {
        String qualificationId = delegator.getNextSeqId('CarpaiMerchantQualification')
        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue qual = delegator.makeValue('CarpaiMerchantQualification', [
                qualificationId: qualificationId,
                applicationId: application.getString('applicationId'),
                qualType: qualType,
                fileName: fileName,
                mimeType: mimeType,
                fileSize: fileSize,
                contentLocation: CarpaiMerchantOnboardingSupport.trimToNull(parameters.contentLocation),
                fileHashSha256: CarpaiMerchantOnboardingSupport.trimToNull(parameters.fileHashSha256),
                statusId: 'VALID',
                expireDate: parseTimestamp(parameters.expireDate),
                reviewNote: null,
                createdByUserLogin: userLoginId,
                createdDate: now
        ])
        qual.create()
        appendLog(application.getString('applicationId'), 'DRAFT_SAVE',
                application.getString('statusId'), application.getString('statusId'),
                userLoginId, 'APPLICANT', "上传资质 ${qualType}:${fileName}")
        return ok([qualification: CarpaiMerchantOnboardingSupport.qualificationView(qual)], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#registerQualification')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiListMerchantQualifications() {
    String userLoginId = currentUserLoginId()
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null || !canViewApplication(application, userLoginId)) {
        return fail(404, 40433, "入驻申请不存在或无权访问：${parameters.applicationNo}")
    }
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiMerchantQualification')
            .where('applicationId', application.getString('applicationId')).orderBy('qualType', 'createdDate').queryList()
    return ok([qualifications: rows.collect { CarpaiMerchantOnboardingSupport.qualificationView(it) }])
}

// ==================== 审核侧 ====================

Map carpaiListMerchantReviewQueue() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅平台入驻审核员（CARPAI_ONB_REVIEWER/FULLADMIN）可访问审核队列')
    }
    try {
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiMerchantApplication')
        String status = CarpaiMerchantOnboardingSupport.normalizeUpper(parameters.status)
        if (status) {
            query = query.where('statusId', status)
        }
        String storeType = CarpaiMerchantOnboardingSupport.normalizeUpper(parameters.storeType)
        if (storeType) {
            query = query.where('storeType', storeType)
        }
        List<GenericValue> rows = query.orderBy('-submittedAt', '-createdDate').queryList()
        String keyword = CarpaiMerchantOnboardingSupport.trimToNull(parameters.keyword)?.toLowerCase(Locale.ROOT)
        if (keyword) {
            rows = rows.findAll { GenericValue row ->
                [row.getString('applicationNo'), row.getString('shopName'), row.getString('enterpriseName'), row.getString('uscc')]
                        .any { it != null && it.toLowerCase(Locale.ROOT).contains(keyword) }
            }
        }
        int page = Math.max(1, asInt(parameters.page, 1))
        int pageSize = Math.min(100, Math.max(1, asInt(parameters.pageSize, 20)))
        int total = rows.size()
        List<GenericValue> pageRows = rows.drop((page - 1) * pageSize).take(pageSize)
        List<Map> items = pageRows.collect { GenericValue row ->
            CarpaiMerchantOnboardingSupport.applicationView(row)
        }
        return ok([applications: items, total: total, page: page, pageSize: pageSize])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#reviewQueue')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiGetMerchantReviewDetail() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅平台入驻审核员可查看审核详情')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    return ok([application: buildDetailView(application, true)])
}

Map carpaiAcceptMerchantApplication() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅审核员可受理入驻申请')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    if (application.getString('statusId') != CarpaiMerchantOnboardingSupport.ST_SUBMITTED) {
        return fail(409, 40916, "仅已提交（SUBMITTED）申请可受理，当前=${application.getString('statusId')}")
    }
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        application.set('statusId', CarpaiMerchantOnboardingSupport.ST_REVIEWING)
        application.set('reviewerUserLoginId', reviewerId)
        application.set('reviewedAt', now)
        application.set('lastUpdatedByUserLogin', reviewerId)
        application.set('lastUpdatedStamp', now)
        application.store()
        appendLog(application.getString('applicationId'), 'ACCEPT',
                CarpaiMerchantOnboardingSupport.ST_SUBMITTED, CarpaiMerchantOnboardingSupport.ST_REVIEWING,
                reviewerId, 'REVIEWER', CarpaiMerchantOnboardingSupport.trimToNull(parameters.comment) ?: '受理进入审核')
        writeOnbAudit('ONB_ACCEPT', 'success', reviewerId, application.getString('applicationNo'))
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#accept')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiRequestMerchantSupplement() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅审核员可要求补正')
    }
    String comment = CarpaiMerchantOnboardingSupport.trimToNull(parameters.comment)
    if (comment == null) {
        return fail(422, 42259, '要求补正必须填写 comment 补正意见')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    if (application.getString('statusId') != CarpaiMerchantOnboardingSupport.ST_REVIEWING) {
        return fail(409, 40916, "仅审核中（REVIEWING）申请可要求补正，当前=${application.getString('statusId')}")
    }
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        application.set('statusId', CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT)
        application.set('supplementNote', comment)
        application.set('reviewerUserLoginId', reviewerId)
        application.set('reviewedAt', now)
        application.set('lastUpdatedByUserLogin', reviewerId)
        application.set('lastUpdatedStamp', now)
        application.store()
        appendLog(application.getString('applicationId'), 'SUPPLEMENT_REQUEST',
                CarpaiMerchantOnboardingSupport.ST_REVIEWING, CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT,
                reviewerId, 'REVIEWER', comment)
        writeOnbAudit('ONB_SUPPLEMENT_REQ', 'success', reviewerId, application.getString('applicationNo'))
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#requestSupplement')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiApproveMerchantApplication() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅审核员可通过入驻申请')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    String status = application.getString('statusId')
    if (status != CarpaiMerchantOnboardingSupport.ST_REVIEWING &&
            status != CarpaiMerchantOnboardingSupport.ST_PROV_FAILED) {
        return fail(409, 40916, "仅审核中（REVIEWING）或开店失败（PROV_FAILED）申请可审核通过，当前=${status}")
    }
    String comment = CarpaiMerchantOnboardingSupport.trimToNull(parameters.comment)
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        if (status == CarpaiMerchantOnboardingSupport.ST_REVIEWING) {
            application.set('statusId', CarpaiMerchantOnboardingSupport.ST_APPROVED)
            application.set('decidedAt', now)
            application.set('reviewComment', comment)
            application.set('reviewerUserLoginId', reviewerId)
            application.set('lastUpdatedByUserLogin', reviewerId)
            application.set('lastUpdatedStamp', now)
            application.store()
            appendLog(application.getString('applicationId'), 'APPROVE',
                    CarpaiMerchantOnboardingSupport.ST_REVIEWING, CarpaiMerchantOnboardingSupport.ST_APPROVED,
                    reviewerId, 'REVIEWER', comment ?: '审核通过')
            writeOnbAudit('ONB_APPROVE', 'success', reviewerId, application.getString('applicationNo'))
        }
        Map provisioned = provisionMerchantStore(application, reviewerId)
        if (provisioned != null) {
            return provisioned
        }
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(
                reloadApplication(application.getString('applicationId'))), provisioned: true])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#approve')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiRejectMerchantApplication() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅审核员可驳回入驻申请')
    }
    String comment = CarpaiMerchantOnboardingSupport.trimToNull(parameters.comment)
    if (comment == null) {
        return fail(422, 42259, '驳回必须填写 comment 驳回原因')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    String status = application.getString('statusId')
    if (!(status in [CarpaiMerchantOnboardingSupport.ST_SUBMITTED, CarpaiMerchantOnboardingSupport.ST_REVIEWING,
            CarpaiMerchantOnboardingSupport.ST_SUPPLEMENT])) {
        return fail(409, 40916, "当前状态 ${status} 不可驳回；仅待受理/审核中/待补正申请可驳回")
    }
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        application.set('statusId', CarpaiMerchantOnboardingSupport.ST_REJECTED)
        application.set('decidedAt', now)
        application.set('reviewComment', comment)
        application.set('reviewerUserLoginId', reviewerId)
        application.set('lastUpdatedByUserLogin', reviewerId)
        application.set('lastUpdatedStamp', now)
        application.store()
        appendLog(application.getString('applicationId'), 'REJECT', status,
                CarpaiMerchantOnboardingSupport.ST_REJECTED, reviewerId, 'REVIEWER', comment)
        writeOnbAudit('ONB_REJECT', 'success', reviewerId, application.getString('applicationNo'))
        return ok([application: CarpaiMerchantOnboardingSupport.applicationView(reloadApplication(application.getString('applicationId')))])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#reject')
        return fail(500, 50001, e.getMessage())
    }
}

/** 开店编排失败后的管理员/审核员重试（幂等）。 */
Map carpaiRetryMerchantProvision() {
    String reviewerId = currentUserLoginId()
    if (!isReviewer(reviewerId)) {
        return fail(403, 40311, '仅审核员/管理员可重试开店编排')
    }
    GenericValue application = findApplicationByNo(parameters.applicationNo?.toString())
    if (application == null) {
        return fail(404, 40433, "入驻申请不存在：${parameters.applicationNo}")
    }
    String status = application.getString('statusId')
    if (!(status in [CarpaiMerchantOnboardingSupport.ST_APPROVED, CarpaiMerchantOnboardingSupport.ST_PROV_FAILED,
            CarpaiMerchantOnboardingSupport.ST_PROVISIONING])) {
        return fail(409, 40916, "当前状态 ${status} 无需开店重试")
    }
    Map result = provisionMerchantStore(application, reviewerId)
    return result ?: ok([application: CarpaiMerchantOnboardingSupport.applicationView(
            reloadApplication(application.getString('applicationId'))), replayed: false])
}

// ==================== 提交校验与开店编排（内部） ====================

/**
 * 执行提交/重提的统一校验与状态迁移。返回非 null 表示应直接返回的失败信封；null 表示成功。
 */
@SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
private Map doSubmit(GenericValue application, String userLoginId,
                      String expectedStatus = CarpaiMerchantOnboardingSupport.ST_DRAFT,
                      String action = 'SUBMIT') {
    String applicationId = application.getString('applicationId')
    GenericValue refreshed = reloadApplication(applicationId)
    Map body = applicationToBody(refreshed)
    boolean hasLicense = countQualifications(applicationId, 'MQT_BUSINESS_LICENSE') > 0
    boolean hasBrandAuth = countQualifications(applicationId, 'MQT_BRAND_AUTH') > 0
    List<String> errors = CarpaiMerchantOnboardingSupport.validateApplicationBody(body, true, hasLicense, hasBrandAuth)
    if (!errors.isEmpty()) {
        return fail(422, 42259, errors.join('；'))
    }
    String uscc = CarpaiMerchantOnboardingSupport.normalizeUpper(refreshed.getString('uscc'))
    GenericValue duplicate = findInFlightByUscc(uscc, applicationId)
    if (duplicate != null) {
        return fail(409, 40916, "USCC=${uscc} 已存在在途入驻申请 ${duplicate.getString('applicationNo')}，请继续原申请")
    }
    String currentStatus = refreshed.getString('statusId')
    if (currentStatus != expectedStatus) {
        return fail(409, 40916, "申请当前状态 ${currentStatus} 不允许 ${action}（要求 ${expectedStatus}）")
    }
    try {
        Timestamp now = UtilDateTime.nowTimestamp()
        refreshed.set('statusId', CarpaiMerchantOnboardingSupport.ST_SUBMITTED)
        if (refreshed.getTimestamp('submittedAt') == null) {
            refreshed.set('submittedAt', now)
        }
        refreshed.set('lastUpdatedByUserLogin', userLoginId)
        refreshed.set('lastUpdatedStamp', now)
        refreshed.store()
        appendLog(applicationId, action, expectedStatus, CarpaiMerchantOnboardingSupport.ST_SUBMITTED,
                userLoginId, 'APPLICANT', action == 'RESUBMIT' ? '补正后重新提交' : '提交入驻申请')
        writeOnbAudit('ONB_SUBMIT', 'success', userLoginId, refreshed.getString('applicationNo'))
        return null
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiMerchantOnboarding#doSubmit')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 审核通过后的幂等开店编排：企业 Party/角色/标识、卖家组绑定、租户档案、ProductStore/角色。
 * 每步先查后建；任一步异常落 PROV_FAILED 并返回 50001，可由 provision-retry 安全重试。
 * 返回非 null 为失败信封；null 表示 ACTIVE 成功。
 */
@SuppressWarnings('ReturnsNullInsteadOfEmptyCollection')
private Map provisionMerchantStore(GenericValue application, String operatorId) {
    String applicationId = application.getString('applicationId')
    String applicationNo = application.getString('applicationNo')
    Timestamp now = UtilDateTime.nowTimestamp()
    try {
        application.set('statusId', CarpaiMerchantOnboardingSupport.ST_PROVISIONING)
        application.set('lastUpdatedByUserLogin', operatorId)
        application.set('lastUpdatedStamp', now)
        application.store()
        appendLog(applicationId, 'PROVISION', CarpaiMerchantOnboardingSupport.ST_APPROVED,
                CarpaiMerchantOnboardingSupport.ST_PROVISIONING, operatorId, 'SYSTEM', '开始开店编排')

        String merchantPartyId = application.getString('merchantPartyId')
        if (!merchantPartyId) {
            merchantPartyId = delegator.getNextSeqId('Party')
            delegator.makeValue('Party', [partyId: merchantPartyId, partyTypeId: 'PARTY_GROUP',
                    statusId: 'PARTY_ENABLED']).create()
            delegator.makeValue('PartyGroup', [partyId: merchantPartyId,
                    groupName: application.getString('enterpriseName')]).create()
            delegator.makeValue('PartyRole', [partyId: merchantPartyId, roleTypeId: CarpaiMerchantOnboardingSupport.SELLER_ROLE]).create()
            delegator.makeValue('PartyIdentification', [partyId: merchantPartyId,
                    partyIdentificationTypeId: 'USCC', idValue: application.getString('uscc')]).create()
            // 立即回写 Party 归属：后续步骤失败重试时复用同一 Party，避免孤儿企业主体
            application.set('merchantPartyId', merchantPartyId)
            application.store()
        }

        String applicantLoginId = application.getString('applicantUserLoginId')
        if (applicantLoginId) {
            ensureSecurityGroup(applicantLoginId, CarpaiMerchantOnboardingSupport.SELLER_GROUP, now)
            String personPartyId = application.getString('contactPartyId')
            if (personPartyId) {
                ensurePartyRelationship(personPartyId, merchantPartyId, now)
            }
        }

        String tenantProfileId = ensureTenantProfile(merchantPartyId, operatorId, now)
        String productStoreId = ensureProductStore(application, merchantPartyId, now)

        Map refs = [
                merchantPartyId: merchantPartyId,
                sellerGroup: CarpaiMerchantOnboardingSupport.SELLER_GROUP,
                tenantProfileId: tenantProfileId,
                productStoreId: productStoreId,
                storeProfileHint: [code: productStoreId, ofbizStoreId: productStoreId,
                                   ofbizPartyId: merchantPartyId, name: application.getString('shopName'),
                                   currencyCode: 'CNY', status: 'active']
        ]
        application.set('merchantPartyId', merchantPartyId)
        application.set('statusId', CarpaiMerchantOnboardingSupport.ST_ACTIVE)
        application.set('activatedAt', now)
        application.set('provisionRef', JsonOutput.toJson(refs))
        application.set('provisionError', null)
        application.set('lastUpdatedByUserLogin', operatorId)
        application.set('lastUpdatedStamp', now)
        application.store()
        appendLog(applicationId, 'PROVISION', CarpaiMerchantOnboardingSupport.ST_PROVISIONING,
                CarpaiMerchantOnboardingSupport.ST_ACTIVE, operatorId, 'SYSTEM', "开店成功 store=${productStoreId} party=${merchantPartyId}")
        writeOnbAudit('ONB_PROVISION', 'success', operatorId, "${applicationNo}:${productStoreId}")
        return null
    } catch (Exception e) {
        String message = e.getMessage() ?: e.getClass().getSimpleName()
        Debug.logError(e, "CarpaiMerchantOnboarding#provision 失败 app=${applicationNo}")
        try {
            GenericValue failed = reloadApplication(applicationId)
            if (failed != null) {
                failed.set('statusId', CarpaiMerchantOnboardingSupport.ST_PROV_FAILED)
                failed.set('provisionError', truncate(message, 1000))
                failed.set('lastUpdatedByUserLogin', operatorId)
                failed.set('lastUpdatedStamp', UtilDateTime.nowTimestamp())
                failed.store()
                appendLog(applicationId, 'PROVISION_RETRY', CarpaiMerchantOnboardingSupport.ST_PROVISIONING,
                        CarpaiMerchantOnboardingSupport.ST_PROV_FAILED, operatorId, 'SYSTEM', truncate(message, 500))
                writeOnbAudit('ONB_PROVISION', 'failure', operatorId, "${applicationNo}:${truncate(message, 180)}")
            }
        } catch (Exception inner) {
            Debug.logError(inner, 'CarpaiMerchantOnboarding#provision 失败状态回写异常')
        }
        return fail(500, 50001, "开店编排失败，可调用 provision-retry 重试：${truncate(message, 300)}")
    }
}

// ==================== 视图与通用辅助 ====================

private Map buildDetailView(GenericValue application, boolean reviewer) {
    String applicationId = application.getString('applicationId')
    List<GenericValue> categoryRows = EntityQuery.use(delegator).from('CarpaiMerchantAppCategory')
            .where('applicationId', applicationId).orderBy('categoryCode').queryList()
    List<Map> categories = categoryRows.collect { GenericValue row ->
        [categoryCode: row.getString('categoryCode'), categoryName: row.getString('categoryName')]
    }
    List<GenericValue> qualRows = EntityQuery.use(delegator).from('CarpaiMerchantQualification')
            .where('applicationId', applicationId).orderBy('qualType', 'createdDate').queryList()
    List<Map> qualifications = qualRows.collect { CarpaiMerchantOnboardingSupport.qualificationView(it) }
    List<GenericValue> logRows = EntityQuery.use(delegator).from('CarpaiMerchantReviewLog')
            .where('applicationId', applicationId).orderBy('createdStamp', 'reviewLogId').queryList()
    List<Map> logs = logRows.collect { CarpaiMerchantOnboardingSupport.reviewLogView(it) }
    Map view = CarpaiMerchantOnboardingSupport.applicationView(application, categories, qualifications, logs)
    return reviewer ? view : CarpaiMerchantOnboardingSupport.maskApplicationView(view)
}

private void replaceCategories(String applicationId, Object codesRaw, Object namesRaw, Timestamp now) {
    // 未显式携带 categoryCodes（null）时保留既有类目；空串表示显式清空
    if (codesRaw == null) {
        return
    }
    List<String> codes = splitCsv(codesRaw)
    delegator.removeByAnd('CarpaiMerchantAppCategory', [applicationId: applicationId])
    if (!codes) {
        return
    }
    List<String> names = splitCsv(namesRaw)
    codes.eachWithIndex { String code, int idx ->
        String categoryRowId = delegator.getNextSeqId('CarpaiMerchantAppCategory')
        delegator.makeValue('CarpaiMerchantAppCategory', [
                categoryRowId: categoryRowId,
                applicationId: applicationId,
                categoryCode: code,
                categoryName: idx < names.size() ? names[idx] : code,
                createdDate: now
        ]).create()
    }
}

private void applyEditableFields(GenericValue application, Map body) {
    setIfPresent(application, 'shopName', CarpaiMerchantOnboardingSupport.trimToNull(body.shopName))
    setIfPresent(application, 'storeType', CarpaiMerchantOnboardingSupport.normalizeUpper(body.storeType))
    setIfPresent(application, 'uscc', CarpaiMerchantOnboardingSupport.normalizeUpper(body.uscc))
    setIfPresent(application, 'businessLicenseNo', CarpaiMerchantOnboardingSupport.trimToNull(body.businessLicenseNo))
    setIfPresent(application, 'enterpriseName', CarpaiMerchantOnboardingSupport.trimToNull(body.enterpriseName))
    setIfPresent(application, 'legalPersonName', CarpaiMerchantOnboardingSupport.trimToNull(body.legalPersonName))
    setIfPresent(application, 'registeredAddress', CarpaiMerchantOnboardingSupport.trimToNull(body.registeredAddress))
    setIfPresent(application, 'contactName', CarpaiMerchantOnboardingSupport.trimToNull(body.contactName))
    setIfPresent(application, 'contactPhone', CarpaiMerchantOnboardingSupport.trimToNull(body.contactPhone))
    setIfPresent(application, 'contactEmail', CarpaiMerchantOnboardingSupport.trimToNull(body.contactEmail))
    setIfPresent(application, 'brandNames', CarpaiMerchantOnboardingSupport.trimToNull(body.brandNames))
    setIfPresent(application, 'categoryCodes', CarpaiMerchantOnboardingSupport.trimToNull(body.categoryCodes))
    if (body.agreementAccepted != null) {
        application.set('agreementAccepted', normalizeIndicator(body.agreementAccepted))
    }
}

private Map applicationToBody(GenericValue row) {
    return [
            uscc: row.getString('uscc'),
            storeType: row.getString('storeType'),
            enterpriseName: row.getString('enterpriseName'),
            legalPersonName: row.getString('legalPersonName'),
            shopName: row.getString('shopName'),
            contactName: row.getString('contactName'),
            contactPhone: row.getString('contactPhone'),
            contactEmail: row.getString('contactEmail'),
            categoryCodes: row.getString('categoryCodes'),
            agreementAccepted: row.getString('agreementAccepted')
    ]
}

private Map collectApplicationBody(Object source) {
    Map body = [:]
    if (source instanceof Map) {
        ['shopName', 'storeType', 'uscc', 'businessLicenseNo', 'enterpriseName', 'legalPersonName',
         'registeredAddress', 'contactName', 'contactPhone', 'contactEmail', 'brandNames',
         'categoryCodes', 'categoryNames', 'agreementAccepted', 'submit'].each { key ->
            if (source.containsKey(key)) {
                body[key] = source[key]
            }
        }
    }
    return body
}

private void appendLog(String applicationId, String action, String fromStatus, String toStatus,
                       String operatorId, String operatorRole, String comment) {
    delegator.makeValue('CarpaiMerchantReviewLog', [
            reviewLogId: delegator.getNextSeqId('CarpaiMerchantReviewLog'),
            applicationId: applicationId,
            action: action,
            fromStatusId: fromStatus,
            toStatusId: toStatus,
            operatorUserLoginId: operatorId,
            operatorRole: operatorRole,
            comment: truncate(comment, 1000),
            createdStamp: UtilDateTime.nowTimestamp()
    ]).create()
}

private void writeOnbAudit(String eventType, String result, String userLoginId, String reason) {
    delegator.makeValue('CarpaiAuthAudit', [
            auditId: delegator.getNextSeqId('CarpaiAuthAudit'),
            eventType: eventType,
            userLoginId: userLoginId,
            roleTypeId: null,
            identifierMasked: null,
            result: result,
            reason: truncate(reason, 255),
            createdDate: UtilDateTime.nowTimestamp()
    ]).create()
}

private GenericValue findApplicationByNo(String applicationNo) {
    if (!applicationNo) {
        return null
    }
    return EntityQuery.use(delegator).from('CarpaiMerchantApplication')
            .where('applicationNo', applicationNo.toString().trim()).queryOne()
}

private GenericValue reloadApplication(String applicationId) {
    return EntityQuery.use(delegator).from('CarpaiMerchantApplication').where('applicationId', applicationId).queryOne()
}

private GenericValue findInFlightByUscc(String uscc, String excludeApplicationId) {
    if (!uscc) {
        return null
    }
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiMerchantApplication')
            .where('uscc', uscc).queryList()
    return rows.find { GenericValue row ->
        row.getString('applicationId') != excludeApplicationId &&
                CarpaiMerchantOnboardingSupport.IN_FLIGHT_STATUSES.contains(row.getString('statusId'))
    }
}

private long countQualifications(String applicationId, String qualType) {
    return EntityQuery.use(delegator).from('CarpaiMerchantQualification')
            .where('applicationId', applicationId, 'qualType', qualType).queryCount()
}

private boolean isApplicationOwner(GenericValue application, String userLoginId) {
    return application != null && userLoginId != null &&
            application.getString('applicantUserLoginId') == userLoginId
}

private boolean canViewApplication(GenericValue application, String userLoginId) {
    if (application == null || userLoginId == null) {
        return false
    }
    return isApplicationOwner(application, userLoginId) || isReviewer(userLoginId)
}

private boolean isReviewer(String userLoginId) {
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
        inWindow && (membership.getString('groupId') == CarpaiMerchantOnboardingSupport.REVIEWER_GROUP ||
                membership.getString('groupId') == CarpaiTenantModeSupport.PLATFORM_ADMIN_GROUP)
    }
}

private void ensureSecurityGroup(String userLoginId, String groupId, Timestamp now) {
    List<GenericValue> existing = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId, 'groupId', groupId).queryList()
    boolean active = existing.any { GenericValue m ->
        Timestamp thru = m.getTimestamp('thruDate')
        thru == null || thru.after(now)
    }
    if (!active) {
        delegator.makeValue('UserLoginSecurityGroup', [userLoginId: userLoginId, groupId: groupId, fromDate: now]).create()
    }
}

private void ensurePartyRelationship(String personPartyId, String merchantPartyId, Timestamp now) {
    // PartyRelationship 联合主键含 roleTypeIdFrom/To（PG NOT NULL）；关系类型与 FROM 角色按库中种子可用性选择
    List<Map> candidates = [
            [relType: 'OWNER', roleFrom: 'OWNER'],
            [relType: 'EMPLOYMENT', roleFrom: 'EMPLOYEE'],
            [relType: 'ASSOCIATED', roleFrom: 'ASSOCIATED']
    ]
    Map chosen = candidates.find { Map candidate ->
        EntityQuery.use(delegator).from('PartyRelationshipType')
                .where('partyRelationshipTypeId', candidate.relType).queryCount() > 0 &&
                EntityQuery.use(delegator).from('RoleType')
                        .where('roleTypeId', candidate.roleFrom).queryCount() > 0
    }
    if (chosen == null) {
        return
    }
    String roleFrom = chosen.roleFrom as String
    if (EntityQuery.use(delegator).from('PartyRole')
            .where('partyId', personPartyId, 'roleTypeId', roleFrom).queryCount() == 0) {
        delegator.makeValue('PartyRole', [partyId: personPartyId, roleTypeId: roleFrom]).create()
    }
    long exists = EntityQuery.use(delegator).from('PartyRelationship')
            .where('partyIdFrom', personPartyId, 'partyIdTo', merchantPartyId,
                    'roleTypeIdFrom', roleFrom,
                    'roleTypeIdTo', CarpaiMerchantOnboardingSupport.SELLER_ROLE,
                    'partyRelationshipTypeId', chosen.relType).queryCount()
    if (exists == 0) {
        delegator.makeValue('PartyRelationship', [
                partyIdFrom: personPartyId,
                partyIdTo: merchantPartyId,
                roleTypeIdFrom: roleFrom,
                roleTypeIdTo: CarpaiMerchantOnboardingSupport.SELLER_ROLE,
                partyRelationshipTypeId: chosen.relType,
                fromDate: now,
                statusId: 'PARTYREL_CREATED'
        ]).create()
    }
}

private String ensureTenantProfile(String merchantPartyId, String operatorId, Timestamp now) {
    GenericValue existing = EntityQuery.use(delegator).from('CarpaiTenantProfile')
            .where('partyId', merchantPartyId).queryOne()
    if (existing != null) {
        if (existing.getString('tenantMode') != CarpaiTenantModeSupport.MODE_SELLER) {
            existing.set('tenantMode', CarpaiTenantModeSupport.MODE_SELLER)
            existing.set('statusId', 'ACTIVE')
            existing.set('updatedByUserLogin', operatorId)
            existing.set('updatedDate', now)
            existing.store()
        }
        return existing.getString('tenantProfileId')
    }
    String tenantProfileId = delegator.getNextSeqId('CarpaiTenantProfile')
    delegator.makeValue('CarpaiTenantProfile', [
            tenantProfileId: tenantProfileId,
            partyId: merchantPartyId,
            tenantMode: CarpaiTenantModeSupport.MODE_SELLER,
            dealerDeployment: null,
            externalErpVendor: null,
            statusId: 'ACTIVE',
            createdByUserLogin: operatorId,
            createdDate: now,
            updatedByUserLogin: operatorId,
            updatedDate: now
    ]).create()
    return tenantProfileId
}

private String ensureProductStore(GenericValue application, String merchantPartyId, Timestamp now) {
    // 幂等：同一收款 Party 已有 ProductStore 时复用（PROV_FAILED 重试不重复建店）
    GenericValue existingStore = EntityQuery.use(delegator).from('ProductStore')
            .where('payToPartyId', merchantPartyId).orderBy('productStoreId').queryFirst()
    String productStoreId
    if (existingStore != null) {
        productStoreId = existingStore.getString('productStoreId')
    } else {
        productStoreId = delegator.getNextSeqId('ProductStore')
        delegator.makeValue('ProductStore', [
                productStoreId: productStoreId,
                storeName: application.getString('shopName'),
                companyName: application.getString('enterpriseName'),
                payToPartyId: merchantPartyId
        ]).create()
    }
    // ProductStoreRole 有 FK 指向 PartyRole(partyId,VENDOR)，先幂等补齐企业的 VENDOR 角色
    if (EntityQuery.use(delegator).from('PartyRole')
            .where('partyId', merchantPartyId, 'roleTypeId', 'VENDOR').queryCount() == 0) {
        delegator.makeValue('PartyRole', [partyId: merchantPartyId, roleTypeId: 'VENDOR']).create()
    }
    long roleExists = EntityQuery.use(delegator).from('ProductStoreRole')
            .where('productStoreId', productStoreId, 'partyId', merchantPartyId, 'roleTypeId', 'VENDOR').queryCount()
    if (roleExists == 0) {
        delegator.makeValue('ProductStoreRole', [
                productStoreId: productStoreId,
                partyId: merchantPartyId,
                roleTypeId: 'VENDOR',
                fromDate: now
        ]).create()
    }
    return productStoreId
}

private String nextApplicationNo(String applicationId) {
    String datePart = new java.text.SimpleDateFormat('yyyyMMdd', Locale.ROOT).format(UtilDateTime.nowDate())
    long seq = 0L
    try {
        seq = Long.parseLong(applicationId)
    } catch (Exception ignored) {
        seq = Math.abs(applicationId.hashCode())
    }
    return "MA${datePart}${String.format('%06d', seq % 1000000L)}"
}

private String normalizeQualType(String raw) {
    if (!raw) {
        return null
    }
    String upper = raw.trim().toUpperCase(Locale.ROOT)
    if (upper.startsWith('MQT_')) {
        String shortCode = upper.substring(4)
        return CarpaiMerchantOnboardingSupport.QUAL_TYPES.contains(shortCode) ? upper : null
    }
    return CarpaiMerchantOnboardingSupport.QUAL_TYPES.contains(upper) ? "MQT_${upper}" : null
}

private String guessMime(String fileName) {
    String lower = fileName?.toLowerCase(Locale.ROOT) ?: ''
    if (lower.endsWith('.pdf')) {
        return 'application/pdf'
    }
    if (lower.endsWith('.png')) {
        return 'image/png'
    }
    return (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) ? 'image/jpeg' : 'application/octet-stream'
}

private List<String> splitCsv(Object raw) {
    if (raw == null) {
        return []
    }
    if (raw instanceof Collection) {
        return raw.collect { it?.toString()?.trim() }.findAll { it }.unique()
    }
    return raw.toString().split(',')*.trim().findAll { it }.unique()
}

private void setIfPresent(GenericValue row, String fieldName, String value) {
    if (value != null) {
        row.set(fieldName, value)
    }
}

private String normalizeIndicator(Object value) {
    if (value == null) {
        return 'N'
    }
    if (value instanceof Boolean) {
        return value ? 'Y' : 'N'
    }
    String text = value.toString().trim().toUpperCase(Locale.ROOT)
    return (text == 'Y' || text == 'TRUE' || text == '1') ? 'Y' : 'N'
}

private boolean asBoolean(Object value) {
    if (value == null) {
        return false
    }
    if (value instanceof Boolean) {
        return value
    }
    String text = value.toString().trim().toLowerCase(Locale.ROOT)
    return text == 'true' || text == 'y' || text == '1'
}

private int asInt(Object value, int defaultValue) {
    if (value == null) {
        return defaultValue
    }
    try {
        return Integer.parseInt(value.toString().trim())
    } catch (Exception ignored) {
        return defaultValue
    }
}

private Long asLong(Object value) {
    if (value == null) {
        return null
    }
    if (value instanceof Number) {
        return ((Number) value).longValue()
    }
    Long parsed = null
    try {
        parsed = Long.parseLong(value.toString().trim())
    } catch (Exception ignored) {
        parsed = null
    }
    return parsed
}

private Timestamp parseTimestamp(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    if (value instanceof Timestamp) {
        return (Timestamp) value
    }
    Timestamp parsed = null
    try {
        parsed = Timestamp.valueOf(value.toString().trim().replace('T', ' ').take(19))
    } catch (Exception ignored) {
        parsed = null
    }
    return parsed
}

private String truncate(String text, int max) {
    if (text == null) {
        return null
    }
    return text.length() <= max ? text : text.substring(0, max)
}

private String currentUserLoginId() {
    return parameters.userLogin?.getString('userLoginId')
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
