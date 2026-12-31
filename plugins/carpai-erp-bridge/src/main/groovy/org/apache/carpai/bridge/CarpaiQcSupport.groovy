/*
 * CarpAI 检验流程引擎共享工具（静态方法，供 CarpaiQcServices.groovy 调用）。
 *
 * 职责：
 *   - 词表与状态机常量（IQC/IPQC/OQC/FCT、检验单/方案/处置状态）
 *   - 抽样规则计算（FULL 全检 / FIXED 固定量 / GB2828_II 简化单次抽样 Level II）
 *   - 单号生成（IQC-20261230-0001 / DSP-20261230-0001，防冲突重试）
 *   - 角色/权限判定（CARPAI_QC_INSPECTOR 检验员、CARPAI_QC_REVIEWER 处置决策员、FULLADMIN）
 *   - 实体视图 Map 组装（REST 序列化友好）
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

import java.math.RoundingMode
import java.sql.Timestamp

class CarpaiQcSupport {

    static final String MODULE = 'CarpaiQcServices'

    static final String INSPECTOR_GROUP = 'CARPAI_QC_INSPECTOR'
    static final String REVIEWER_GROUP = 'CARPAI_QC_REVIEWER'
    static final String PLATFORM_ADMIN_GROUP = 'FULLADMIN'

    static final Set<String> INSPECTION_TYPES = ['IQC', 'IPQC', 'OQC', 'FCT'] as Set
    static final Set<String> SOURCE_TYPES = ['PURCHASE_RECEIPT', 'WORK_ORDER_OP', 'SALES_SHIPMENT', 'MANUAL'] as Set
    static final Set<String> SAMPLING_TYPES = ['FULL', 'FIXED', 'GB2828_II'] as Set
    static final Set<String> PLAN_STATUSES = ['QC_PLAN_DRAFT', 'QC_PLAN_ACTIVE', 'QC_PLAN_DISABLED'] as Set
    static final Set<String> ITEM_TYPES = ['DIMENSION', 'APPEARANCE', 'FUNCTIONAL', 'DOCUMENT', 'PACKAGE'] as Set
    static final Set<String> VERDICTS = ['PASS', 'FAIL', 'NA'] as Set
    static final Set<String> DISPOSITION_TYPES = ['CONCESSION', 'REWORK', 'RETURN_SUPPLIER', 'SCRAP', 'SORT_REINSPECT'] as Set

    // 检验单状态机（QC_ORDER）
    static final Set<String> ORDER_ACTIVE_STATUSES = ['QC_CREATED', 'QC_IN_PROGRESS'] as Set
    static final Set<String> ORDER_TERMINAL_STATUSES = ['QC_PASSED', 'QC_DISPOSITIONED', 'QC_CANCELLED'] as Set

    // 处置单状态机（QC_DISP）
    static final Set<String> DISPOSITION_STATUSES = [
            'QC_DISP_PROPOSED', 'QC_DISP_APPROVED', 'QC_DISP_REJECTED', 'QC_DISP_EXECUTED'] as Set

    /** GB/T 2828.1 一般检查水平 II 单次抽样：批量区间 → 样本量（公共标准数值，简化映射）。 */
    static final List<Map> GB2828_LEVEL2_TABLE = [
            [maxLot: 8L,        sample: 2L],
            [maxLot: 15L,       sample: 3L],
            [maxLot: 25L,       sample: 5L],
            [maxLot: 50L,       sample: 8L],
            [maxLot: 90L,       sample: 13L],
            [maxLot: 150L,      sample: 20L],
            [maxLot: 280L,      sample: 32L],
            [maxLot: 500L,      sample: 50L],
            [maxLot: 1200L,     sample: 80L],
            [maxLot: 3200L,     sample: 125L],
            [maxLot: 10000L,    sample: 200L],
            [maxLot: 35000L,    sample: 315L],
            [maxLot: 150000L,   sample: 500L],
            [maxLot: 500000L,   sample: 800L],
            [maxLot: Long.MAX_VALUE, sample: 1250L],
    ]

    private CarpaiQcSupport() {
    }

    /** 当前登录账号（管理端 REST 会话注入 userLogin）。 */
    static String currentUserLoginId(Map parameters) {
        return parameters?.userLogin?.getString('userLoginId')
    }

    /** 账号是否拥有指定安全组（admin 账号直通）。 */
    static boolean hasSecurityGroup(org.apache.ofbiz.entity.Delegator delegator, String userLoginId, String groupId) {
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
            inWindow && membership.getString('groupId') == groupId
        }
    }

    /** 检验员（发起/开始/提交/取消/建处置）或平台管理员。 */
    static boolean isInspector(org.apache.ofbiz.entity.Delegator delegator, String userLoginId) {
        return hasSecurityGroup(delegator, userLoginId, INSPECTOR_GROUP) ||
                hasSecurityGroup(delegator, userLoginId, PLATFORM_ADMIN_GROUP)
    }

    /** 处置决策员（批准/驳回处置单）或平台管理员。 */
    static boolean isQcReviewer(org.apache.ofbiz.entity.Delegator delegator, String userLoginId) {
        return hasSecurityGroup(delegator, userLoginId, REVIEWER_GROUP) ||
                hasSecurityGroup(delegator, userLoginId, PLATFORM_ADMIN_GROUP)
    }

    /** 大写规整（null 安全、去空白）。 */
    static String normalizeUpper(Object raw) {
        String value = raw?.toString()?.trim()
        return value ? value.toUpperCase() : null
    }

    /** 安全转非负 BigDecimal（非法抛 IllegalArgumentException）。 */
    static BigDecimal toBigDecimal(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        if (value instanceof BigDecimal) {
            return (BigDecimal) value
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            return new BigDecimal(text)
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("${fieldName} 必须为数字: ${value}")
        }
    }

    /** 安全转非负 Long（opSeqId 等）。 */
    static Long toLong(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            return Long.parseLong(text)
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("${fieldName} 必须为整数: ${value}")
        }
    }

    /** 日期字符串（yyyy-MM-dd）→ Timestamp（当日零点）。 */
    static Timestamp parseDate(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            return new java.sql.Timestamp(java.time.LocalDate.parse(text)
                    .atStartOfDay(java.time.ZoneOffset.ofHours(8)).toInstant().toEpochMilli())
        } catch (Exception e) {
            throw new IllegalArgumentException("${fieldName} 日期格式非法（应为 yyyy-MM-dd）: ${value}")
        }
    }

    /**
     * 归一化一条检验记录行（REST 提交与 MES 回传共用）。
     * 行结构：{seqId?, planItemId?, itemName, itemType, standardDesc?, targetValue?, upperTolerance?,
     *          lowerTolerance?, unit?, measuredValue?, verdict, defectCode?, defectQty?, remark?}
     * verdict 必须为 PASS/FAIL/NA；verdict=FAIL 时建议带 defectCode。
     */
    static Map normalizeRecordRow(Object rowObj, int index) {
        if (!(rowObj instanceof Map)) {
            throw new IllegalArgumentException("records[${index}] 必须为对象")
        }
        Map row = (Map) rowObj
        String itemName = row.itemName?.toString()?.trim()
        if (!itemName) {
            throw new IllegalArgumentException("records[${index}].itemName 必填")
        }
        String verdict = normalizeUpper(row.verdict)
        if (!(verdict in VERDICTS)) {
            throw new IllegalArgumentException("records[${index}].verdict 非法（应为 PASS/FAIL/NA）: ${row.verdict}")
        }
        String itemType = normalizeUpper(row.itemType)
        if (itemType && !(itemType in ITEM_TYPES)) {
            throw new IllegalArgumentException("records[${index}].itemType 非法: ${itemType}")
        }
        BigDecimal measuredValue = toBigDecimal(row.measuredValue, "records[${index}].measuredValue")
        if (measuredValue != null && measuredValue < BigDecimal.ZERO) {
            throw new IllegalArgumentException("records[${index}].measuredValue 不能为负")
        }
        BigDecimal defectQty = toBigDecimal(row.defectQty, "records[${index}].defectQty")
        if (defectQty != null && defectQty < BigDecimal.ZERO) {
            throw new IllegalArgumentException("records[${index}].defectQty 不能为负")
        }
        String defectCode = row.defectCode?.toString()?.trim()
        if (verdict == 'FAIL' && !defectCode) {
            throw new IllegalArgumentException("records[${index}] verdict=FAIL 时 defectCode 必填")
        }
        return [seqId         : row.seqId?.toString()?.trim() ?: null,
                planItemId    : row.planItemId?.toString()?.trim() ?: null,
                itemName      : itemName,
                itemType      : itemType,
                standardDesc  : row.standardDesc?.toString() ?: null,
                targetValue   : toBigDecimal(row.targetValue, "records[${index}].targetValue"),
                upperTolerance: toBigDecimal(row.upperTolerance, "records[${index}].upperTolerance"),
                lowerTolerance: toBigDecimal(row.lowerTolerance, "records[${index}].lowerTolerance"),
                unit          : row.unit?.toString()?.trim() ?: null,
                measuredValue : measuredValue,
                verdict       : verdict,
                defectCode    : defectCode,
                defectQty     : defectQty,
                remark        : row.remark?.toString() ?: null]
    }

    /**
     * 检验提交核心（状态机 + 台账写入，REST 提交与 MES 回传共用）：
     *   - 行记录按 (inspectionId, seqId) 幂等：seqId 已存在则覆盖（复检修正），否则追加；
     *   - 数量按全部记录重聚合：passQty=PASS 行数，failQty=Σ(defectQty ?: 1[FAIL 行])，inspectedQty=passQty+failQty；
     *   - completed=true 或 inspectedQty ≥ sampleQty 时定稿：failQty>0 → QC_FAILED，否则 QC_PASSED；
     *   - 首次提交自动 QC_CREATED → QC_IN_PROGRESS；终态/QC_FAILED 单拒绝再提交。
     * 返回 [ok:true, summary:...] 或 [ok:false, message:...]。
     */
    static Map submitInspectionRecords(org.apache.ofbiz.entity.Delegator delegator, GenericValue order,
                                       List rawRecords, boolean completed, String sourceFlag,
                                       String recordedBy, Timestamp now, String remarks) {
        String statusId = order.getString('statusId')
        if (statusId in ORDER_TERMINAL_STATUSES) {
            return [ok: false, message: "检验单 ${order.inspectionNo} 已终态（${statusId}），不可再提交结果"]
        }
        if (statusId == 'QC_FAILED') {
            return [ok: false, message: "检验单 ${order.inspectionNo} 已判定不合格，请走不合格处置流程"]
        }
        if (!rawRecords) {
            return [ok: false, message: 'records 必须为非空数组']
        }
        List<Map> rows = []
        for (int i = 0; i < rawRecords.size(); i++) {
            rows.add(normalizeRecordRow(rawRecords.get(i), i))
        }

        // 已有序号（复检修正覆盖）与下一序号
        List<GenericValue> existing = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                .where('inspectionId', order.inspectionId).orderBy('seqId').queryList()
        Map<String, GenericValue> bySeq = existing.collectEntries { [(it.getString('seqId')): it] }
        int nextSeq = existing.size() + 1
        Timestamp recordedTs = now ?: UtilDateTime.nowTimestamp()

        List<String> touchedSeqs = []
        for (Map row in rows) {
            String seqId = row.seqId
            if (seqId && bySeq.containsKey(seqId)) {
                // 覆盖既有记录（复检修正）：保留原 planItemId 若新行未带
                GenericValue prior = bySeq.get(seqId)
                GenericValue updated = delegator.makeValue('CarpaiQcOrderItem', [
                        qcRecordId    : prior.qcRecordId,
                        inspectionId  : order.inspectionId,
                        seqId         : seqId,
                        planItemId    : row.planItemId ?: prior.getString('planItemId'),
                        itemName      : row.itemName,
                        itemType      : row.itemType ?: prior.getString('itemType'),
                        standardDesc  : row.standardDesc ?: prior.getString('standardDesc'),
                        targetValue   : row.targetValue ?: prior.getBigDecimal('targetValue'),
                        upperTolerance: row.upperTolerance ?: prior.getBigDecimal('upperTolerance'),
                        lowerTolerance: row.lowerTolerance ?: prior.getBigDecimal('lowerTolerance'),
                        measuredValue : row.measuredValue,
                        unit          : row.unit ?: prior.getString('unit'),
                        verdict       : row.verdict,
                        defectCode    : row.defectCode,
                        defectQty     : row.defectQty,
                        remark        : row.remark,
                        sourceFlag    : sourceFlag,
                        recordedBy    : recordedBy,
                        recordedTs    : recordedTs,
                ])
                updated.store()
                bySeq.put(seqId, updated)
                touchedSeqs.add(seqId)
            } else {
                if (!seqId) {
                    seqId = String.format('%03d', nextSeq)
                    nextSeq++
                }
                GenericValue record = delegator.makeValue('CarpaiQcOrderItem', [
                        qcRecordId    : delegator.getNextSeqId('CarpaiQcOrderItem'),
                        inspectionId  : order.inspectionId,
                        seqId         : seqId,
                        planItemId    : row.planItemId,
                        itemName      : row.itemName,
                        itemType      : row.itemType,
                        standardDesc  : row.standardDesc,
                        targetValue   : row.targetValue,
                        upperTolerance: row.upperTolerance,
                        lowerTolerance: row.lowerTolerance,
                        measuredValue : row.measuredValue,
                        unit          : row.unit,
                        verdict       : row.verdict,
                        defectCode    : row.defectCode,
                        defectQty     : row.defectQty,
                        remark        : row.remark,
                        sourceFlag    : sourceFlag,
                        recordedBy    : recordedBy,
                        recordedTs    : recordedTs,
                ])
                record.create()
                bySeq.put(seqId, record)
                touchedSeqs.add(seqId)
            }
        }

        // 全量重聚合（覆盖修正后保持守恒）
        List<GenericValue> allRecords = bySeq.values() as List
        BigDecimal passQty = BigDecimal.ZERO
        BigDecimal failQty = BigDecimal.ZERO
        for (GenericValue record in allRecords) {
            String verdict = record.getString('verdict')
            if (verdict == 'PASS') {
                passQty = passQty.add(BigDecimal.ONE)
            } else if (verdict == 'FAIL') {
                BigDecimal defectQty = record.getBigDecimal('defectQty')
                failQty = failQty.add(defectQty ?: BigDecimal.ONE)
            }
        }
        BigDecimal inspectedQty = passQty.add(failQty)
        BigDecimal sampleQty = order.getBigDecimal('sampleQty') ?: BigDecimal.ZERO

        String nextStatus = statusId
        if (statusId == 'QC_CREATED') {
            nextStatus = 'QC_IN_PROGRESS'
        }
        boolean finalize = completed || (sampleQty > BigDecimal.ZERO && inspectedQty >= sampleQty)
        if (finalize) {
            nextStatus = failQty > BigDecimal.ZERO ? 'QC_FAILED' : 'QC_PASSED'
        }

        GenericValue updatedOrder = delegator.makeValue('CarpaiQcOrder', [
                inspectionId : order.inspectionId,
                inspectedQty : inspectedQty,
                passQty      : passQty,
                failQty      : failQty,
                statusId     : nextStatus,
                remarks      : remarks ?: order.getString('remarks'),
                actualStartTs: order.getTimestamp('actualStartTs') ?: recordedTs,
        ])
        if (finalize) {
            updatedOrder.set('actualEndTs', recordedTs)
        }
        updatedOrder.store()

        return [ok: true,
                summary: [inspectionId: order.inspectionId, inspectionNo: order.inspectionNo,
                          statusId: nextStatus, finalized: finalize,
                          inspectedQty: inspectedQty, passQty: passQty, failQty: failQty,
                          sampleQty: sampleQty, touchedSeqs: touchedSeqs]]
    }

    /**
     * MES 质检回传挂单（/mes/v1/quality-results 携带 inspectionId/inspectionNo 时联动检验单）。
     * payload：{inspectionId?/inspectionNo?, workEffortId, result(PASS/FAIL/REWORK),
     *           measurements?: [{name, value, verdict?, defectCode?, defectQty?, remark?}], defectCode?, inspectorId?}
     * 优雅降级：找不到检验单/工单不匹配时返回 [ok:false]，由调用方记台账不阻塞回传主流程。
     */
    static Map attachMesQuality(org.apache.ofbiz.entity.Delegator delegator, Map payload, Long opSeqId) {
        try {
            GenericValue order = null
            String byId = payload.inspectionId?.toString()?.trim()
            String byNo = payload.inspectionNo?.toString()?.trim()
            if (byId) {
                order = EntityQuery.use(delegator).from('CarpaiQcOrder').where('inspectionId', byId).queryOne()
                if (!order) {
                    return [ok: false, message: "检验单不存在：${byId}"]
                }
            } else if (byNo) {
                order = EntityQuery.use(delegator).from('CarpaiQcOrder').where('inspectionNo', byNo).queryOne()
                if (!order) {
                    return [ok: false, message: "检验单不存在：${byNo}"]
                }
            } else {
                return [ok: false, message: '回传未携带 inspectionId/inspectionNo，不挂检验单']
            }
            String orderWe = order.getString('workEffortId')
            String mesWe = payload.workEffortId?.toString()?.trim()
            if (orderWe && mesWe && orderWe != mesWe) {
                return [ok: false, message: "检验单 ${order.inspectionNo} 绑定工单 ${orderWe} 与回传工单 ${mesWe} 不一致"]
            }
            String statusId = order.getString('statusId')
            if (statusId in ORDER_TERMINAL_STATUSES || statusId == 'QC_FAILED') {
                return [ok: false, message: "检验单 ${order.inspectionNo} 已终态/已判不合格（${statusId}），跳过挂单"]
            }

            String verdict = normalizeUpper(payload.result)
            if (!(verdict in ['PASS', 'FAIL', 'REWORK'])) {
                return [ok: false, message: "result 非法：${payload.result}"]
            }
            if (verdict == 'REWORK') {
                verdict = 'FAIL'
            }
            String recordedBy = 'MES:' + (payload.inspectorId?.toString()?.trim() ?: 'unknown')

            List rows = []
            Object measurements = payload.measurements
            if (measurements instanceof String && (measurements as String).trim().startsWith('[')) {
                measurements = new groovy.json.JsonSlurper().parseText((measurements as String))
            }
            if (measurements instanceof List && !((List) measurements).isEmpty()) {
                for (int i = 0; i < ((List) measurements).size(); i++) {
                    Object entryObj = ((List) measurements).get(i)
                    if (!(entryObj instanceof Map)) {
                        continue
                    }
                    Map entry = (Map) entryObj
                    String itemVerdict = normalizeUpper(entry.verdict ?: entry.result)
                    if (!(itemVerdict in VERDICTS)) {
                        itemVerdict = verdict
                    }
                    BigDecimal defectQty = toBigDecimal(entry.defectQty, "measurements[${i}].defectQty")
                    if (itemVerdict == 'FAIL' && defectQty == null) {
                        defectQty = BigDecimal.ONE
                    }
                    rows.add(normalizeRecordRow([itemName      : (entry.name ?: entry.itemName ?: "MES检测项${i + 1}").toString(),
                                                 itemType      : 'FUNCTIONAL',
                                                 measuredValue : entry.value ?: entry.measuredValue,
                                                 verdict       : itemVerdict,
                                                 defectCode    : entry.defectCode ?: (itemVerdict == 'FAIL' ? (payload.defectCode ?: 'MES_DEFECT') : null),
                                                 defectQty     : defectQty,
                                                 remark        : entry.remark], i))
                }
            }
            if (rows.isEmpty()) {
                rows.add(normalizeRecordRow([itemName: "MES 综合判定（OP${opSeqId ?: '-'}）",
                                             itemType: 'FUNCTIONAL',
                                             verdict: verdict,
                                             defectCode: verdict == 'FAIL' ? (payload.defectCode ?: 'MES_DEFECT') : null,
                                             remark: payload.remark?.toString()], 0))
            }
            Map submit = submitInspectionRecords(delegator, order, rows, true, 'MES', recordedBy,
                    UtilDateTime.nowTimestamp(), null)
            if (!submit.ok) {
                return [ok: false, message: submit.message]
            }
            return [ok: true, summary: submit.summary]
        } catch (IllegalArgumentException e) {
            return [ok: false, message: e.getMessage()]
        } catch (Exception e) {
            return [ok: false, message: "MES 挂单异常: ${e.message}"]
        }
    }

    /** 日期字符串（yyyy-MM-dd）→ java.sql.Date（plannedDate 用）。 */
    static java.sql.Date parseSqlDate(Object value, String fieldName) {
        Timestamp ts = parseDate(value, fieldName)
        return ts == null ? null : new java.sql.Date(ts.getTime())
    }

    /**
     * 按抽样规则计算应检数：
     *   FULL → sourceQty；FIXED → plan.sampleQty（≤ sourceQty）；GB2828_II → Level II 简化表。
     * planId 为空时（未匹配方案）退化为全检（保守缺省）。
     */
    static BigDecimal computeSampleQty(String samplingType, BigDecimal planSampleQty, BigDecimal sourceQty) {
        BigDecimal base
        if (samplingType == 'FIXED' && planSampleQty != null) {
            base = planSampleQty
        } else if (samplingType == 'GB2828_II') {
            long lot = sourceQty.setScale(0, RoundingMode.CEILING).longValue()
            base = BigDecimal.valueOf(sampleSizeForLot(lot))
        } else {
            base = sourceQty
        }
        if (base < BigDecimal.ONE) {
            base = BigDecimal.ONE
        }
        return base.min(sourceQty)
    }

    static long sampleSizeForLot(long lotSize) {
        Map bucket = GB2828_LEVEL2_TABLE.find { it.maxLot >= lotSize }
        return bucket ? (bucket.sample as long) : 1250L
    }

    /**
     * 生成业务单号：prefix-yyyyMMdd-NNNN（NNNN 按当日同前缀单量递增，冲突时重试 3 次）。
     * query 须传入待查实体（CarpaiQcOrder / CarpaiQcDisposition）。
     */
    static String nextBusinessNo(org.apache.ofbiz.entity.Delegator delegator, String entityName, String noField, String prefix, Date date) {
        String day = String.format('%1$tY%1$tm%1$td', date)
        String base = prefix + '-' + day + '-'
        org.apache.ofbiz.entity.condition.EntityCondition like = org.apache.ofbiz.entity.condition.EntityCondition
                .makeCondition(noField, org.apache.ofbiz.entity.condition.EntityOperator.LIKE, base + '%')
        for (int attempt = 0; attempt < 3; attempt++) {
            long count = EntityQuery.use(delegator).from(entityName).where(like).queryCount()
            String candidate = base + String.format('%04d', count + 1)
            long exists = EntityQuery.use(delegator).from(entityName)
                    .where(noField, candidate).queryCount()
            if (exists == 0) {
                return candidate
            }
        }
        // 三次重试仍冲突（极端并发）：退化为时间戳后缀保证唯一
        return base + String.format('%04d', System.currentTimeMillis() % 10000)
    }

    /** 检验单视图（列表行）。 */
    static Map orderView(GenericValue order) {
        if (order == null) {
            return null
        }
        return [
                inspectionId : order.inspectionId,
                inspectionNo : order.inspectionNo,
                inspectionType: order.inspectionType,
                sourceType   : order.sourceType,
                sourceRefId  : order.sourceRefId,
                workEffortId : order.workEffortId,
                opSeqId      : order.opSeqId,
                productId    : order.productId,
                lotId        : order.lotId,
                snId         : order.snId,
                planId       : order.planId,
                planVersion  : order.planVersion,
                planRevisionId: order.planRevisionId,
                sourceQty    : order.sourceQty,
                sampleQty    : order.sampleQty,
                inspectedQty : order.inspectedQty,
                passQty      : order.passQty,
                failQty      : order.failQty,
                statusId     : order.statusId,
                inspectorPartyId: order.inspectorPartyId,
                facilityId   : order.facilityId,
                dispositionId: order.dispositionId,
                plannedDate  : order.plannedDate,
                actualStartTs: order.actualStartTs,
                actualEndTs  : order.actualEndTs,
                remarks      : order.remarks,
                createdDate  : order.createdDate,
        ]
    }

    /** 检验记录视图。 */
    static Map recordView(GenericValue record) {
        if (record == null) {
            return null
        }
        return [
                qcRecordId    : record.qcRecordId,
                inspectionId  : record.inspectionId,
                seqId         : record.seqId,
                planItemId    : record.planItemId,
                itemName      : record.itemName,
                itemType      : record.itemType,
                standardDesc  : record.standardDesc,
                targetValue   : record.targetValue,
                upperTolerance: record.upperTolerance,
                lowerTolerance: record.lowerTolerance,
                measuredValue : record.measuredValue,
                unit          : record.unit,
                verdict       : record.verdict,
                defectCode    : record.defectCode,
                defectQty     : record.defectQty,
                remark        : record.remark,
                sourceFlag    : record.sourceFlag,
                recordedBy    : record.recordedBy,
                recordedTs    : record.recordedTs,
        ]
    }

    /** 检验方案视图。 */
    static Map planView(GenericValue plan) {
        if (plan == null) {
            return null
        }
        return [
                planId        : plan.planId,
                planName      : plan.planName,
                planVersion   : plan.planVersion,
                inspectionType: plan.inspectionType,
                productId     : plan.productId,
                facilityId    : plan.facilityId,
                samplingType  : plan.samplingType,
                sampleQty     : plan.sampleQty,
                aqlCode       : plan.aqlCode,
                statusId      : plan.statusId,
                remarks       : plan.remarks,
                createdByUserLogin: plan.createdByUserLogin,
                createdDate   : plan.createdDate,
        ]
    }

    /** 方案检验项视图。 */
    static Map planItemView(GenericValue item) {
        if (item == null) {
            return null
        }
        return [
                planItemId    : item.planItemId,
                planId        : item.planId,
                seqId         : item.seqId,
                itemName      : item.itemName,
                itemType      : item.itemType,
                standardDesc  : item.standardDesc,
                targetValue   : item.targetValue,
                upperTolerance: item.upperTolerance,
                lowerTolerance: item.lowerTolerance,
                unit          : item.unit,
                criticalFlag  : item.criticalFlag,
                requiredFlag  : item.requiredFlag,
        ]
    }

    /** 处置单视图。 */
    static Map dispositionView(GenericValue disp) {
        if (disp == null) {
            return null
        }
        return [
                dispositionId  : disp.dispositionId,
                dispositionNo  : disp.dispositionNo,
                inspectionId   : disp.inspectionId,
                failQty        : disp.failQty,
                dispositionType: disp.dispositionType,
                qtyConceded    : disp.qtyConceded,
                qtyToRework    : disp.qtyToRework,
                qtyToReturn    : disp.qtyToReturn,
                qtyScrapped    : disp.qtyScrapped,
                reason         : disp.reason,
                statusId       : disp.statusId,
                proposedBy     : disp.proposedBy,
                proposedTs     : disp.proposedTs,
                decidedBy      : disp.decidedBy,
                decidedTs      : disp.decidedTs,
                executedTs     : disp.executedTs,
                reworkWorkEffortId: disp.reworkWorkEffortId,
                remarks        : disp.remarks,
                createdDate    : disp.createdDate,
        ]
    }

    // ──────────────────────────────────────────────────────────────────
    // QC 统计分析工具（切片 1：检查表/帕累托/层别/直方图；为切片 3 SPC 预留判异规则）
    // ──────────────────────────────────────────────────────────────────

    /** 保留 n 位小数（HALF_UP）。 */
    static BigDecimal roundScale(BigDecimal value, int scale) {
        if (value == null) {
            return null
        }
        return value.setScale(scale, RoundingMode.HALF_UP)
    }

    /** 均值（空列表返回 null）。 */
    static BigDecimal mean(List<BigDecimal> values) {
        if (!values) {
            return null
        }
        BigDecimal sum = BigDecimal.ZERO
        for (BigDecimal v in values) {
            sum = sum.add(v)
        }
        return sum.divide(new BigDecimal(values.size()), 6, RoundingMode.HALF_UP)
    }

    /** 总体标准差（σ，n-1 贝塞尔校正；n<2 返回 null）。 */
    static BigDecimal stdDev(List<BigDecimal> values) {
        if (values == null || values.size() < 2) {
            return null
        }
        BigDecimal m = mean(values)
        BigDecimal ss = BigDecimal.ZERO
        for (BigDecimal v in values) {
            BigDecimal d = v.subtract(m)
            ss = ss.add(d.multiply(d))
        }
        double variance = ss.divide(new BigDecimal(values.size() - 1), 10, RoundingMode.HALF_UP).doubleValue()
        return BigDecimal.valueOf(Math.sqrt(variance))
    }

    /** Sturges 分箱数（n=30 → 6 箱）。 */
    static int sturgesBins(int n) {
        if (n < 2) {
            return 1
        }
        return (int) Math.ceil(1.0 + Math.log(n) / Math.log(2.0))
    }

    /**
     * 等宽直方图分箱（Sturges 规则，空数据返回空列表）。
     * 返回 [[binIndex, from, to, count], ...]，最后一箱右闭。
     */
    static List<Map> histogram(List<BigDecimal> values) {
        if (!values) {
            return []
        }
        BigDecimal min = values.min()
        BigDecimal max = values.max()
        int bins = sturgesBins(values.size())
        if (min.compareTo(max) == 0) {
            return [[binIndex: 0, from: min, to: max, count: values.size()]]
        }
        BigDecimal width = max.subtract(min).divide(new BigDecimal(bins), 10, RoundingMode.HALF_UP)
        List<Map> result = []
        for (int i = 0; i < bins; i++) {
            result.add([binIndex: i, from: min.add(width.multiply(new BigDecimal(i))),
                        to      : min.add(width.multiply(new BigDecimal(i + 1))), count: 0])
        }
        for (BigDecimal v in values) {
            int idx = (v.compareTo(max) == 0) ? bins - 1 :
                    (int) Math.floor(v.subtract(min).divide(width, 10, RoundingMode.HALF_UP).doubleValue())
            if (idx >= bins) {
                idx = bins - 1
            }
            result[idx].count = (result[idx].count as int) + 1
        }
        return result
    }

    /**
     * GB/T 2828.1 一般检查水平 II 正常检验单次抽样主表（样本量字码 A~R × AQL 0.25~4.0）。
     * 条目：[aql, sampleSize, Ac, Re]；表中 "-" 表示样本量箭头指向更大队列（此处取样本量已达 1250 封顶）。
     * Ac/Re 为 0 时按 GB/T 2828.1 转移规则使用箭头 Ac，简化实现取 Ac=0/Re=1 起判。
     */
    static final List<Map> AQL_TABLE_LEVEL2 = [
            [lotMax: 2L,        code: 'A', sample: 2L,    aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 0L, re: 1L], 1.5: [ac: 0L, re: 1L], 2.5: [ac: 0L, re: 1L], 4.0: [ac: 0L, re: 1L]]],
            [lotMax: 8L,        code: 'B', sample: 3L,    aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 0L, re: 1L], 1.5: [ac: 0L, re: 1L], 2.5: [ac: 0L, re: 1L], 4.0: [ac: 0L, re: 1L]]],
            [lotMax: 15L,       code: 'C', sample: 5L,    aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 0L, re: 1L], 1.5: [ac: 0L, re: 1L], 2.5: [ac: 0L, re: 1L], 4.0: [ac: 0L, re: 1L]]],
            [lotMax: 25L,       code: 'D', sample: 8L,    aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 0L, re: 1L], 1.5: [ac: 0L, re: 1L], 2.5: [ac: 0L, re: 1L], 4.0: [ac: 1L, re: 2L]]],
            [lotMax: 50L,       code: 'E', sample: 13L,   aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 0L, re: 1L], 1.5: [ac: 1L, re: 2L], 2.5: [ac: 1L, re: 2L], 4.0: [ac: 1L, re: 2L]]],
            [lotMax: 90L,       code: 'F', sample: 20L,   aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 0L, re: 1L], 1.0: [ac: 1L, re: 2L], 1.5: [ac: 1L, re: 2L], 2.5: [ac: 1L, re: 2L], 4.0: [ac: 2L, re: 3L]]],
            [lotMax: 150L,      code: 'G', sample: 32L,   aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 0L, re: 1L], 0.65: [ac: 1L, re: 2L], 1.0: [ac: 1L, re: 2L], 1.5: [ac: 1L, re: 2L], 2.5: [ac: 2L, re: 3L], 4.0: [ac: 3L, re: 4L]]],
            [lotMax: 280L,      code: 'H', sample: 50L,   aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 1L, re: 2L], 0.65: [ac: 1L, re: 2L], 1.0: [ac: 1L, re: 2L], 1.5: [ac: 2L, re: 3L], 2.5: [ac: 3L, re: 4L], 4.0: [ac: 5L, re: 6L]]],
            [lotMax: 500L,      code: 'J', sample: 80L,   aqls: [0.25: [ac: 0L, re: 1L], 0.4: [ac: 1L, re: 2L], 0.65: [ac: 1L, re: 2L], 1.0: [ac: 2L, re: 3L], 1.5: [ac: 3L, re: 4L], 2.5: [ac: 5L, re: 6L], 4.0: [ac: 7L, re: 8L]]],
            [lotMax: 1200L,     code: 'K', sample: 125L,  aqls: [0.25: [ac: 1L, re: 2L], 0.4: [ac: 1L, re: 2L], 0.65: [ac: 2L, re: 3L], 1.0: [ac: 3L, re: 4L], 1.5: [ac: 5L, re: 6L], 2.5: [ac: 7L, re: 8L], 4.0: [ac: 10L, re: 11L]]],
            [lotMax: 3200L,     code: 'L', sample: 200L,  aqls: [0.25: [ac: 1L, re: 2L], 0.4: [ac: 2L, re: 3L], 0.65: [ac: 3L, re: 4L], 1.0: [ac: 5L, re: 6L], 1.5: [ac: 7L, re: 8L], 2.5: [ac: 10L, re: 11L], 4.0: [ac: 14L, re: 15L]]],
            [lotMax: 10000L,    code: 'M', sample: 315L,  aqls: [0.25: [ac: 1L, re: 2L], 0.4: [ac: 3L, re: 4L], 0.65: [ac: 5L, re: 6L], 1.0: [ac: 7L, re: 8L], 1.5: [ac: 10L, re: 11L], 2.5: [ac: 14L, re: 15L], 4.0: [ac: 21L, re: 22L]]],
            [lotMax: 35000L,    code: 'N', sample: 500L,  aqls: [0.25: [ac: 2L, re: 3L], 0.4: [ac: 5L, re: 6L], 0.65: [ac: 7L, re: 8L], 1.0: [ac: 10L, re: 11L], 1.5: [ac: 14L, re: 15L], 2.5: [ac: 21L, re: 22L], 4.0: [ac: 21L, re: 22L]]],
            [lotMax: 150000L,   code: 'P', sample: 800L,  aqls: [0.25: [ac: 3L, re: 4L], 0.4: [ac: 7L, re: 8L], 0.65: [ac: 10L, re: 11L], 1.0: [ac: 14L, re: 15L], 1.5: [ac: 21L, re: 22L], 2.5: [ac: 21L, re: 22L], 4.0: [ac: 21L, re: 22L]]],
            [lotMax: Long.MAX_VALUE, code: 'Q', sample: 1250L, aqls: [0.25: [ac: 5L, re: 6L], 0.4: [ac: 10L, re: 11L], 0.65: [ac: 14L, re: 15L], 1.0: [ac: 21L, re: 22L], 1.5: [ac: 21L, re: 22L], 2.5: [ac: 21L, re: 22L], 4.0: [ac: 21L, re: 22L]]],
    ]

    /** AQL 值白名单（与 CarpaiQcPlan.aqlCode 一致）。 */
    static final Set<BigDecimal> AQL_VALUES = [
            new BigDecimal('0.25'), new BigDecimal('0.4'), new BigDecimal('0.65'),
            new BigDecimal('1.0'), new BigDecimal('1.5'), new BigDecimal('2.5'), new BigDecimal('4.0')] as Set

    /**
     * 按批量查 AQL 表（一般检查水平 II 正常检验）：返回字码/样本量/Ac/Re。
     * aql 不在白名单时返回 null。
     */
    static Map lookupAql(long lotSize, BigDecimal aql) {
        if (lotSize < 1) {
            return null
        }
        for (Map row in AQL_TABLE_LEVEL2) {
            if (lotSize <= (row.lotMax as long)) {
                Map plan = row.aqls[aql]
                if (plan == null) {
                    return null
                }
                return [sampleSizeCode: row.code, sampleQty: row.sample,
                        ac: plan.ac, re: plan.re, lotMax: row.lotMax == Long.MAX_VALUE ? null : row.lotMax]
            }
        }
        return null
    }

    /** AQL 严格度白名单（GB/T 2828.1 转移规则三态）。 */
    static final Set<String> AQL_SEVERITIES = ['NORMAL', 'TIGHTENED', 'REDUCED'] as Set

    /**
     * AQL 严格度调整（GB/T 2828.1 转移规则的工程化近似）：
     *   TIGHTENED 加严：样本量字码前移一档、Ac 收紧一档（Ac-1 下限 0，Re 保持 Ac+1）；
     *   REDUCED 放宽：样本量取正常检验的 ~40%（向上取整到 2 的整数倍）、Ac 放宽一档；
     *   NORMAL：直接返回正常检验结果。
     * 返回 null 表示正常检验表未命中（与 lookupAql 一致）。
     */
    static Map lookupAqlWithSeverity(long lotSize, BigDecimal aql, String severity) {
        Map normal = lookupAql(lotSize, aql)
        if (normal == null) {
            return null
        }
        if (!severity || severity == 'NORMAL') {
            return normal + [severity: 'NORMAL']
        }
        if (severity == 'TIGHTENED') {
            // 字码前移一档（样本量更严）
            List<String> codes = AQL_TABLE_LEVEL2.collect { it.code as String }
            int idx = codes.indexOf(normal.sampleSizeCode as String)
            String tightenedCode = idx > 0 ? codes[idx - 1] : codes[0]
            Map tightenedRow = AQL_TABLE_LEVEL2.find { it.code == tightenedCode }
            long tightenedSample = tightenedRow ? (tightenedRow.sample as long) : (normal.sampleQty as long)
            long ac = Math.max(0L, (normal.ac as long) - 1L)
            return [sampleSizeCode: tightenedCode, sampleQty: tightenedSample,
                    ac: ac, re: ac + 1L,
                    lotMax: normal.lotMax, severity: 'TIGHTENED']
        }
        if (severity == 'REDUCED') {
            // 样本量 ~40% 向上取到 2 的整数倍（下限 2），Ac 放宽一档
            long reducedSample = Math.max(2L,
                    (long) Math.ceil((normal.sampleQty as long) * 0.4D / 2.0D) * 2L)
            long ac = (normal.ac as long) + 1L
            return [sampleSizeCode: normal.sampleSizeCode, sampleQty: reducedSample,
                    ac: ac, re: ac + 1L,
                    lotMax: normal.lotMax, severity: 'REDUCED']
        }
        return null
    }

    /** 严格度非法时返回的错误提示（供服务层复用，保持 42263 口径）。 */
    static String severityInvalidMessage(Object raw) {
        return "severity 非法（应为 NORMAL/TIGHTENED/REDUCED）: ${raw}"
    }

    /** SPC 常数表（子组大小 n → A2/d2/D3/D4 与 X̄-S 图系数 A3/B3/B4/c4；Shewhart 常用值；n 仅 2~10）。 */
    static final Map<Integer, Map> SPC_COEFFS = [
            2 : [a2: new BigDecimal('1.880'), d2: new BigDecimal('1.128'), d3: new BigDecimal('0'), d4: new BigDecimal('3.267'),
                  a3: new BigDecimal('2.659'), b3: new BigDecimal('0'), b4: new BigDecimal('3.267'), c4: new BigDecimal('0.7979')],
            3 : [a2: new BigDecimal('1.023'), d2: new BigDecimal('1.693'), d3: new BigDecimal('0'), d4: new BigDecimal('2.574'),
                  a3: new BigDecimal('1.954'), b3: new BigDecimal('0'), b4: new BigDecimal('2.568'), c4: new BigDecimal('0.8862')],
            4 : [a2: new BigDecimal('0.729'), d2: new BigDecimal('2.059'), d3: new BigDecimal('0'), d4: new BigDecimal('2.282'),
                  a3: new BigDecimal('1.628'), b3: new BigDecimal('0'), b4: new BigDecimal('2.266'), c4: new BigDecimal('0.9213')],
            5 : [a2: new BigDecimal('0.577'), d2: new BigDecimal('2.326'), d3: new BigDecimal('0'), d4: new BigDecimal('2.114'),
                  a3: new BigDecimal('1.427'), b3: new BigDecimal('0'), b4: new BigDecimal('2.089'), c4: new BigDecimal('0.9400')],
            6 : [a2: new BigDecimal('0.483'), d2: new BigDecimal('2.534'), d3: new BigDecimal('0'), d4: new BigDecimal('2.004'),
                  a3: new BigDecimal('1.287'), b3: new BigDecimal('0.030'), b4: new BigDecimal('1.970'), c4: new BigDecimal('0.9515')],
            7 : [a2: new BigDecimal('0.419'), d2: new BigDecimal('2.704'), d3: new BigDecimal('0.076'), d4: new BigDecimal('1.924'),
                  a3: new BigDecimal('1.182'), b3: new BigDecimal('0.118'), b4: new BigDecimal('1.882'), c4: new BigDecimal('0.9594')],
            8 : [a2: new BigDecimal('0.373'), d2: new BigDecimal('2.847'), d3: new BigDecimal('0.136'), d4: new BigDecimal('1.864'),
                  a3: new BigDecimal('1.099'), b3: new BigDecimal('0.185'), b4: new BigDecimal('1.815'), c4: new BigDecimal('0.9650')],
            9 : [a2: new BigDecimal('0.337'), d2: new BigDecimal('2.970'), d3: new BigDecimal('0.184'), d4: new BigDecimal('1.816'),
                  a3: new BigDecimal('1.032'), b3: new BigDecimal('0.239'), b4: new BigDecimal('1.761'), c4: new BigDecimal('0.9693')],
            10: [a2: new BigDecimal('0.308'), d2: new BigDecimal('3.078'), d3: new BigDecimal('0.223'), d4: new BigDecimal('1.777'),
                  a3: new BigDecimal('0.975'), b3: new BigDecimal('0.284'), b4: new BigDecimal('1.716'), c4: new BigDecimal('0.9727')],
    ] as Map

    /** 判异规则说明（规则代码 → 含义）。 */
    static final Map<String, String> XBAR_VIOLATION_RULES = [
            '1': '单点在控制限之外',
            '2': '连续 9 点在中心线同侧',
            '3': '连续 6 点递增或递减',
            '5': '连续 3 点中 2 点落在 2σ 外（同侧）',
    ] as Map

    /**
     * X̄-R 控制图（子组计量值；子组大小 n 取 SPC_COEFFS 的 2~10）：
     *   X̃̄ = 子组均值的均值，R̄ = 子组极差均值；
     *   X̄ 图：UCL/LCL = X̃̄ ± A2(n)·R̄；R 图：UCL = D4(n)·R̄，LCL = D3(n)·R̄；
     *   σ̂（组内）估计 = R̄/d2(n)。返回 null 表示完整子组不足 2 个或 n 不支持。
     */
    static Map xbarRChart(List<BigDecimal> values, int n) {
        Map coefs = SPC_COEFFS[n]
        if (coefs == null || values == null) {
            return null
        }
        List<List<BigDecimal>> groups = []
        int full = values.size() / n
        for (int i = 0; i < full; i++) {
            List<BigDecimal> g = []
            for (int j = 0; j < n; j++) {
                g.add(values[i * n + j])
            }
            groups.add(g)
        }
        if (groups.size() < 2) {
            return null
        }
        List<BigDecimal> means = []
        List<BigDecimal> ranges = []
        for (List<BigDecimal> g in groups) {
            means.add(mean(g))
            ranges.add(g.max().subtract(g.min()))
        }
        BigDecimal xDoubleBar = mean(means)
        BigDecimal rBar = mean(ranges)
        BigDecimal a2 = coefs.a2 as BigDecimal
        BigDecimal d2 = coefs.d2 as BigDecimal
        BigDecimal d4 = coefs.d4 as BigDecimal
        BigDecimal d3 = coefs.d3 as BigDecimal
        Map xLimits = [center: xDoubleBar,
                       ucl   : xDoubleBar.add(a2.multiply(rBar)),
                       lcl   : xDoubleBar.subtract(a2.multiply(rBar))]
        Map rLimits = [center: rBar, ucl: d4.multiply(rBar), lcl: d3.multiply(rBar)]
        return [chartType         : 'XBAR_R', subgroupSize: n, sampleCount: values.size(), groupCount: groups.size(),
                mean              : roundScale(xDoubleBar, 4), center: roundScale(xDoubleBar, 4),
                ucl               : roundScale(xLimits.ucl as BigDecimal, 4), lcl: roundScale(xLimits.lcl as BigDecimal, 4),
                rCenter           : roundScale(rBar, 4), rUcl: roundScale(rLimits.ucl as BigDecimal, 4),
                rLcl              : roundScale(rLimits.lcl as BigDecimal, 4),
                points            : means.collect { roundScale(it, 4) },
                ranges            : ranges.collect { roundScale(it, 4) },
                sigmaEstimate     : roundScale(rBar.divide(d2, 6, RoundingMode.HALF_UP), 4),
                sigmaEstimateSource: 'R̄/d2',
                violations        : detextXbarViolations(means, xLimits),
                rViolations       : detextXbarViolations(ranges, rLimits),
                violationRules    : XBAR_VIOLATION_RULES]
    }

    /**
     * I-MR 控制图（单体值序列）：
     *   I 图：CL = 均值，UCL/LCL = 均值 ± 2.66·MR̄；
     *   MR 图：CL = MR̄，UCL = 3.267·MR̄，LCL = 0；
     *   σ̂（组内）估计 = MR̄/d2(2) = MR̄/1.128。返回 null 表示点数 < 2。
     */
    static Map imrChart(List<BigDecimal> values) {
        if (values == null || values.size() < 2) {
            return null
        }
        List<BigDecimal> movingRanges = []
        for (int i = 1; i < values.size(); i++) {
            movingRanges.add(values[i].subtract(values[i - 1]).abs())
        }
        BigDecimal center = mean(values)
        BigDecimal mrBar = mean(movingRanges)
        BigDecimal e2 = new BigDecimal('2.66')
        BigDecimal d4 = new BigDecimal('3.267')
        BigDecimal d2 = new BigDecimal('1.128')
        Map iLimits = [center: center,
                       ucl   : center.add(e2.multiply(mrBar)),
                       lcl   : center.subtract(e2.multiply(mrBar))]
        Map mrLimits = [center: mrBar, ucl: d4.multiply(mrBar), lcl: BigDecimal.ZERO]
        return [chartType         : 'I_MR', sampleCount: values.size(),
                mean              : roundScale(center, 4), center: roundScale(center, 4),
                ucl               : roundScale(iLimits.ucl as BigDecimal, 4), lcl: roundScale(iLimits.lcl as BigDecimal, 4),
                rCenter           : roundScale(mrBar, 4), rUcl: roundScale(mrLimits.ucl as BigDecimal, 4),
                rLcl              : roundScale(mrLimits.lcl as BigDecimal, 4),
                points            : values.collect { roundScale(it, 4) },
                ranges            : movingRanges.collect { roundScale(it, 4) },
                sigmaEstimate     : roundScale(mrBar.divide(d2, 6, RoundingMode.HALF_UP), 4),
                sigmaEstimateSource: 'MR̄/d2',
                violations        : detextXbarViolations(values, iLimits),
                rViolations       : detextXbarViolations(movingRanges, mrLimits),
                violationRules    : XBAR_VIOLATION_RULES]
    }

    /**
     * X̄-S 控制图（子组计量值，子组标准差替代极差）：
     *   S̄ = 子组样本标准差（n−1）均值；
     *   X̄ 图：UCL/LCL = X̃̄ ± A3(n)·S̄；S 图：UCL = B4(n)·S̄，LCL = B3(n)·S̄；
     *   σ̂（组内）估计 = S̄/c4(n)。返回 null 表示完整子组不足 2 个或 n 不支持。
     */
    static Map xbarSChart(List<BigDecimal> values, int n) {
        Map coefs = SPC_COEFFS[n]
        if (coefs == null || values == null) {
            return null
        }
        List<List<BigDecimal>> groups = []
        int full = values.size() / n
        for (int i = 0; i < full; i++) {
            List<BigDecimal> g = []
            for (int j = 0; j < n; j++) {
                g.add(values[i * n + j])
            }
            groups.add(g)
        }
        if (groups.size() < 2) {
            return null
        }
        List<BigDecimal> means = []
        List<BigDecimal> stds = []
        BigDecimal nMinusOne = new BigDecimal(n - 1)
        for (List<BigDecimal> g in groups) {
            BigDecimal gm = mean(g)
            BigDecimal sumSq = BigDecimal.ZERO
            for (BigDecimal v in g) {
                BigDecimal d = v.subtract(gm)
                sumSq = sumSq.add(d.multiply(d))
            }
            BigDecimal variance = sumSq.divide(nMinusOne, 10, RoundingMode.HALF_UP)
            means.add(gm)
            stds.add(variance.signum() <= 0 ? BigDecimal.ZERO : BigDecimal.valueOf(Math.sqrt(variance.doubleValue())))
        }
        BigDecimal xDoubleBar = mean(means)
        BigDecimal sBar = mean(stds)
        BigDecimal a3 = coefs.a3 as BigDecimal
        BigDecimal b3 = coefs.b3 as BigDecimal
        BigDecimal b4 = coefs.b4 as BigDecimal
        BigDecimal c4 = coefs.c4 as BigDecimal
        Map xLimits = [center: xDoubleBar,
                       ucl   : xDoubleBar.add(a3.multiply(sBar)),
                       lcl   : xDoubleBar.subtract(a3.multiply(sBar))]
        Map sLimits = [center: sBar, ucl: b4.multiply(sBar), lcl: b3.multiply(sBar)]
        return [chartType         : 'XBAR_S', subgroupSize: n, sampleCount: values.size(), groupCount: groups.size(),
                mean              : roundScale(xDoubleBar, 4), center: roundScale(xDoubleBar, 4),
                ucl               : roundScale(xLimits.ucl as BigDecimal, 4), lcl: roundScale(xLimits.lcl as BigDecimal, 4),
                rCenter           : roundScale(sBar, 4), rUcl: roundScale(sLimits.ucl as BigDecimal, 4),
                rLcl              : roundScale(sLimits.lcl as BigDecimal, 4),
                points            : means.collect { roundScale(it, 4) },
                ranges            : stds.collect { roundScale(it, 4) },
                sigmaEstimate     : roundScale(sBar.divide(c4, 6, RoundingMode.HALF_UP), 4),
                sigmaEstimateSource: 'S̄/c4',
                violations        : detextXbarViolations(means, xLimits),
                rViolations       : detextXbarViolations(stds, sLimits),
                violationRules    : XBAR_VIOLATION_RULES]
    }

    /**
     * C 控制图（不合格品数图）：每检验批为子组，c_i = failQty_i；
     *   c̄ = 均值，UCL/LCL = c̄ ± 3·√c̄（LCL 下限 0），σ = √c̄。
     * 返回 null 表示检验批少于 2。
     */
    static Map cChart(List<BigDecimal> failQtys) {
        if (failQtys == null || failQtys.size() < 2) {
            return null
        }
        List<BigDecimal> points = []
        BigDecimal total = BigDecimal.ZERO
        for (BigDecimal c in failQtys) {
            BigDecimal v = c ?: BigDecimal.ZERO
            points.add(v)
            total = total.add(v)
        }
        BigDecimal cBar = total.divide(new BigDecimal(points.size()), 8, RoundingMode.HALF_UP)
        BigDecimal sigma = cBar.signum() <= 0 ? BigDecimal.ZERO : BigDecimal.valueOf(Math.sqrt(cBar.doubleValue()))
        BigDecimal threeSigma = sigma.multiply(new BigDecimal('3'))
        BigDecimal ucl = cBar.add(threeSigma)
        BigDecimal lcl = cBar.subtract(threeSigma)
        if (lcl.signum() < 0) {
            lcl = BigDecimal.ZERO
        }
        return [chartType: 'C', groupCount: points.size(),
                points: points.collect { roundScale(it, 4) },
                center: roundScale(cBar, 4), ucl: roundScale(ucl, 4), lcl: roundScale(lcl, 4),
                sigma: roundScale(sigma, 4), totalFailQty: total,
                violations: detextXbarViolations(points, [center: cBar, ucl: ucl, lcl: lcl]),
                violationRules: XBAR_VIOLATION_RULES]
    }

    /**
     * U 控制图（单位不合格数图）：每检验批为子组，u_i = failQty_i / inspectedQty_i；
     *   ū = ΣfailQty / ΣinspectedQty；n̄ = ΣinspectedQty / 批数；
     *   UCL/LCL = ū ± 3·√(Ų/n̄)（LCL 下限 0），σ = √(Ų/n̄)。
     * 返回 null 表示有效已检批少于 2。
     */
    static Map uChart(List<BigDecimal> failQtys, List<BigDecimal> inspectedQtys) {
        if (failQtys == null || inspectedQtys == null || failQtys.size() != inspectedQtys.size()) {
            return null
        }
        List<BigDecimal> points = []
        BigDecimal totalFail = BigDecimal.ZERO
        BigDecimal totalInspected = BigDecimal.ZERO
        for (int i = 0; i < inspectedQtys.size(); i++) {
            BigDecimal inspected = inspectedQtys[i]
            if (inspected == null || inspected.signum() <= 0) {
                continue
            }
            BigDecimal failQty = failQtys[i] ?: BigDecimal.ZERO
            points.add(failQty.divide(inspected, 8, RoundingMode.HALF_UP))
            totalFail = totalFail.add(failQty)
            totalInspected = totalInspected.add(inspected)
        }
        if (points.size() < 2 || totalInspected.signum() <= 0) {
            return null
        }
        BigDecimal uDoubleBar = totalFail.divide(totalInspected, 8, RoundingMode.HALF_UP)
        BigDecimal nBar = totalInspected.divide(new BigDecimal(points.size()), 6, RoundingMode.HALF_UP)
        BigDecimal variance = uDoubleBar.divide(nBar, 10, RoundingMode.HALF_UP)
        BigDecimal sigma = variance.signum() <= 0 ? BigDecimal.ZERO : BigDecimal.valueOf(Math.sqrt(variance.doubleValue()))
        BigDecimal threeSigma = sigma.multiply(new BigDecimal('3'))
        BigDecimal ucl = uDoubleBar.add(threeSigma)
        BigDecimal lcl = uDoubleBar.subtract(threeSigma)
        if (lcl.signum() < 0) {
            lcl = BigDecimal.ZERO
        }
        return [chartType: 'U', groupCount: points.size(),
                points: points.collect { roundScale(it, 5) },
                center: roundScale(uDoubleBar, 5), ucl: roundScale(ucl, 5), lcl: roundScale(lcl, 5),
                nBar: roundScale(nBar, 2), sigma: roundScale(sigma, 5),
                totalFailQty: totalFail, totalInspectedQty: totalInspected,
                violations: detextXbarViolations(points, [center: uDoubleBar, ucl: ucl, lcl: lcl]),
                violationRules: XBAR_VIOLATION_RULES]
    }

    /**
     * P 控制图（不合格品率图）：每检验批为子组，p_i = failQty_i / inspectedQty_i；
     *   p̄ = ΣfailQty / ΣinspectedQty；n̄ = ΣinspectedQty / 批数；
     *   UCL/LCL = p̄ ± 3·√(p̄(1−p̄)/n̄)（LCL 下限 0）。
     * 返回 null 表示有效已检批少于 2。
     */
    static Map pChart(List<BigDecimal> failQtys, List<BigDecimal> inspectedQtys) {
        if (failQtys == null || inspectedQtys == null || failQtys.size() < 2 ||
                failQtys.size() != inspectedQtys.size()) {
            return null
        }
        List<BigDecimal> points = []
        BigDecimal totalFail = BigDecimal.ZERO
        BigDecimal totalInspected = BigDecimal.ZERO
        for (int i = 0; i < inspectedQtys.size(); i++) {
            BigDecimal inspected = inspectedQtys[i]
            if (inspected == null || inspected.signum() <= 0) {
                continue
            }
            BigDecimal failQty = failQtys[i] ?: BigDecimal.ZERO
            points.add(failQty.divide(inspected, 8, RoundingMode.HALF_UP))
            totalFail = totalFail.add(failQty)
            totalInspected = totalInspected.add(inspected)
        }
        if (points.size() < 2 || totalInspected.signum() <= 0) {
            return null
        }
        BigDecimal pDoubleBar = totalFail.divide(totalInspected, 8, RoundingMode.HALF_UP)
        BigDecimal nBar = totalInspected.divide(new BigDecimal(points.size()), 6, RoundingMode.HALF_UP)
        BigDecimal variance = pDoubleBar.multiply(BigDecimal.ONE.subtract(pDoubleBar))
                .divide(nBar, 10, RoundingMode.HALF_UP)
        BigDecimal sigma = variance.signum() <= 0 ? BigDecimal.ZERO
                : BigDecimal.valueOf(Math.sqrt(variance.doubleValue()))
        BigDecimal threeSigma = sigma.multiply(new BigDecimal('3'))
        BigDecimal ucl = pDoubleBar.add(threeSigma)
        BigDecimal lcl = pDoubleBar.subtract(threeSigma)
        if (lcl.signum() < 0) {
            lcl = BigDecimal.ZERO
        }
        return [chartType          : 'P', groupCount: points.size(),
                points             : points.collect { roundScale(it, 5) },
                pointPercents      : points.collect { roundScale(it.multiply(new BigDecimal('100')), 2) },
                center             : roundScale(pDoubleBar, 5), ucl: roundScale(ucl, 5), lcl: roundScale(lcl, 5),
                centerPercents     : roundScale(pDoubleBar.multiply(new BigDecimal('100')), 2),
                uclPercents        : roundScale(ucl.multiply(new BigDecimal('100')), 2),
                lclPercents        : roundScale(lcl.multiply(new BigDecimal('100')), 2),
                nBar               : roundScale(nBar, 2), sigma: roundScale(sigma, 5),
                totalFailQty       : totalFail, totalInspectedQty: totalInspected,
                violations         : detextXbarViolations(points, [center: pDoubleBar, ucl: ucl, lcl: lcl]),
                violationRules     : XBAR_VIOLATION_RULES]
    }

    /**
     * 判异规则（GB/T 4091 常用，简化版）：1 单点越限、2 连续 9 点同侧、3 连续 6 点递增/递减、
     * 5 连续 3 点中 2 点在 2σ 外（同侧）。σ 由 (UCL − CL)/3 反推。
     * 返回 [index, rules: [...]] 列表；points 少于 2 或 limits 缺失返回空列表。
     */
    static List<Map> detextXbarViolations(List<BigDecimal> points, Map limits) {
        List<Map> result = []
        if (points == null || limits == null) {
            return result
        }
        BigDecimal ucl = limits.ucl as BigDecimal
        BigDecimal lcl = limits.lcl as BigDecimal
        BigDecimal center = limits.center as BigDecimal
        BigDecimal oneSigma = ucl.subtract(center).divide(new BigDecimal('3'), 8, RoundingMode.HALF_UP)
        BigDecimal twoSigma = oneSigma.multiply(new BigDecimal('2'))
        Map<Integer, List<String>> hits = [:]
        for (int i = 0; i < points.size(); i++) {
            BigDecimal p = points[i]
            if (p.compareTo(ucl) > 0 || p.compareTo(lcl) < 0) {
                List<String> rules = hits.computeIfAbsent(i, { [] })
                rules.add('1')
            }
            if (i >= 8) {
                List<BigDecimal> window = points.subList(i - 8, i + 1)
                boolean above = true
                boolean bellow = true
                for (BigDecimal w in window) {
                    if (w.compareTo(center) <= 0) { above = false }
                    if (w.compareTo(center) >= 0) { bellow = false }
                }
                if (above || bellow) {
                    List<String> rules = hits.computeIfAbsent(i, { [] })
                    rules.add('2')
                }
            }
            if (i >= 5) {
                List<BigDecimal> window = points.subList(i - 5, i + 1)
                boolean up = true
                boolean down = true
                for (int j = 1; j < window.size(); j++) {
                    if (window[j].compareTo(window[j - 1]) <= 0) { up = false }
                    if (window[j].compareTo(window[j - 1]) >= 0) { down = false }
                }
                if (up || down) {
                    List<String> rules = hits.computeIfAbsent(i, { [] })
                    rules.add('3')
                }
            }
            if (i >= 2) {
                int above2 = 0
                int bellow2 = 0
                for (int j = i - 2; j <= i; j++) {
                    if (points[j].compareTo(center.add(twoSigma)) > 0) { above2 = above2 + 1 }
                    if (points[j].compareTo(center.subtract(twoSigma)) < 0) { bellow2 = bellow2 + 1 }
                }
                if (above2 >= 2 || bellow2 >= 2) {
                    List<String> rules = hits.computeIfAbsent(i, { [] })
                    rules.add('5')
                }
            }
        }
        for (Map.Entry entry in hits.entrySet().toList().sort { it.key }) {
            result.add([index: entry.key, rules: entry.value])
        }
        return result
    }

    /**
     * 过程能力正式化（切片 3）：Cp/Cpk 用组内 σ̂ = R̄/d2(n) 估计（subgroupSize 2~10 且完整子组 ≥2 时），
     * 无子组时退化为整体样本标准差 s；Pp/Ppk 用整体样本标准差 s（n−1）。
     *   Cp = (USL−LSL)/(6σ)，Cpk = min(USL−μ, μ−LSL)/(3σ)；
     *   Pp/Ppk 同理以 s 代入；Cpu/Cpl/Ppu/Ppl 单独给出。
     * 返回 null 表示样本不足 2 或 σ=0。
     */
    static Map capabilityFormal(BigDecimal usl, BigDecimal lsl, List<BigDecimal> values, int subgroupSize) {
        if (values == null || values.size() < 2) {
            return null
        }
        BigDecimal mu = mean(values)
        BigDecimal sigmaOverall = stdDev(values)
        if (sigmaOverall == null || sigmaOverall.signum() == 0) {
            return null
        }
        Map coefs = SPC_COEFFS[subgroupSize]
        BigDecimal sigmaWithin = null
        int groupCount = 0
        BigDecimal rBar = null
        if (coefs != null && values.size() >= subgroupSize * 2) {
            List<BigDecimal> ranges = []
            int full = values.size() / subgroupSize
            for (int i = 0; i < full; i++) {
                List<BigDecimal> g = []
                for (int j = 0; j < subgroupSize; j++) {
                    g.add(values[i * subgroupSize + j])
                }
                ranges.add(g.max().subtract(g.min()))
            }
            groupCount = ranges.size()
            rBar = mean(ranges)
            sigmaWithin = rBar.divide(coefs.d2 as BigDecimal, 6, RoundingMode.HALF_UP)
        }
        BigDecimal sigmaCap = sigmaWithin ?: sigmaOverall
        Map result = [n: values.size(), mean: roundScale(mu, 4),
                      sigmaOverall: roundScale(sigmaOverall, 4),
                      sigmaUsedForCap: sigmaWithin ? 'WITHIN' : 'OVERALL']
        if (sigmaWithin != null) {
            result.subgroupSize = subgroupSize
            result.groupCount = groupCount
            result.rBar = roundScale(rBar, 4)
            result.sigmaWithin = roundScale(sigmaWithin, 4)
        }
        // Cp/Cpk（组内 σ̂ = R̄/d2；无子组时用整体 s）
        BigDecimal capScale = sigmaCap.multiply(new BigDecimal('3'))
        if (usl != null && lsl != null) {
            result.Cp = roundScale(usl.subtract(lsl).divide(sigmaCap.multiply(new BigDecimal('6')), 6, RoundingMode.HALF_UP), 4)
            BigDecimal cpu = usl.subtract(mu).divide(capScale, 6, RoundingMode.HALF_UP)
            BigDecimal cpl = mu.subtract(lsl).divide(capScale, 6, RoundingMode.HALF_UP)
            result.Cpu = roundScale(cpu, 4)
            result.Cpl = roundScale(cpl, 4)
            result.Cpk = roundScale(cpu.min(cpl), 4)
        } else if (usl != null) {
            result.Cpu = roundScale(usl.subtract(mu).divide(capScale, 6, RoundingMode.HALF_UP), 4)
        } else if (lsl != null) {
            result.Cpl = roundScale(mu.subtract(lsl).divide(capScale, 6, RoundingMode.HALF_UP), 4)
        }
        // Pp/Ppk（整体样本标准差 s）
        BigDecimal ovScale = sigmaOverall.multiply(new BigDecimal('3'))
        if (usl != null && lsl != null) {
            result.Pp = roundScale(usl.subtract(lsl).divide(sigmaOverall.multiply(new BigDecimal('6')), 6, RoundingMode.HALF_UP), 4)
            BigDecimal ppu = usl.subtract(mu).divide(ovScale, 6, RoundingMode.HALF_UP)
            BigDecimal ppl = mu.subtract(lsl).divide(ovScale, 6, RoundingMode.HALF_UP)
            result.Ppu = roundScale(ppu, 4)
            result.Ppl = roundScale(ppl, 4)
            result.Ppk = roundScale(ppu.min(ppl), 4)
        } else if (usl != null) {
            result.Ppu = roundScale(usl.subtract(mu).divide(ovScale, 6, RoundingMode.HALF_UP), 4)
        } else if (lsl != null) {
            result.Ppl = roundScale(mu.subtract(lsl).divide(ovScale, 6, RoundingMode.HALF_UP), 4)
        }
        return result
    }

    /** 过程能力（旧入口保持兼容）：等价于无子组（整体样本标准差）的能力指数。 */
    static Map capability(BigDecimal usl, BigDecimal lsl, List<BigDecimal> values) {
        return capabilityFormal(usl, lsl, values, 0)
    }

    // ── AQL 转移规则（GB/T 2828.1-2012 / ISO 2859-1:1999） ──

    /** AQL 转移状态机严格度（四态：正常/加严/放宽/暂停检验）。 */
    static final Set<String> AQL_TRANSFER_SEVERITIES = ['NORMAL', 'TIGHTENED', 'REDUCED', 'STEOPED'] as Set

    /** 严一档 AQL（转移得分 +3 资格判定用，按优选 AQL 序列相邻更严一档）。 */
    static final Map<BigDecimal, BigDecimal> AQL_TIGHTER_NEIGHBOR = [
            new BigDecimal('0.4') : new BigDecimal('0.25'),
            new BigDecimal('0.65'): new BigDecimal('0.4'),
            new BigDecimal('1.0') : new BigDecimal('0.65'),
            new BigDecimal('1.5') : new BigDecimal('1.0'),
            new BigDecimal('2.5') : new BigDecimal('1.5'),
            new BigDecimal('4.0') : new BigDecimal('2.5'),
    ] as Map

    /** 规整 AQL 到白名单值（BigDecimal 标度差异会破坏 Set 命中）；不在白名单返回 null。 */
    static BigDecimal canonnicalAql(BigDecimal raw) {
        if (raw == null) {
            return null
        }
        for (BigDecimal candidate in AQL_VALUES) {
            if (candidate.compareTo(raw) == 0) {
                return candidate
            }
        }
        return null
    }

    /** AQL 值 → 存储字面（用于连续批序列键）。 */
    static String aqlCodeOf(BigDecimal aql) {
        return aql == null ? null : aql.toPlainString()
    }

    /**
     * 转移得分加分资格（正常检验 Ac ≥ 2 的批）：本批不仅满足约定 AQL，而且按严一档 AQL
     * 在同一字码下的 Ac 判定仍接收 → 得 +3 资格；否则得分清零（GB/T 2828.1 / ISO 2859-1:1999）。
     */
    static boolean aqlBonudEligible(String sampleSizeCode, BigDecimal aql, long defQty, long ac) {
        if (ac < 2L) {
            return false
        }
        BigDecimal tightern = AQL_TIGHTER_NEIGHBOR[aql]
        if (tightern == null) {
            return true
        }
        Map row = AQL_TABLE_LEVEL2.find { it.code == sampleSizeCode }
        if (row == null) {
            return false
        }
        Map tighternPlan = row.aqls[tightern]
        if (tighternPlan == null) {
            return true
        }
        return defQty <= (tighternPlan.ac as long)
    }

    /**
     * AQL 连续批转移状态回放（按历史判定正序回放得到当前状态）：
     *   - 正常→加严：连续 5 批（或不到 5 批）初次检验中 2 批不接收；
     *   - 加严→正常：加严检验连续 5 批接收；
     *   - 加严→暂停检验：加严检验累计 5 批不接收（根因整改确认后从加严重启，不得直接回正常）；
     *   - 正常→放宽：转移得分 ≥ 30 且负责部门批准（aprovalReduced=Y）；
     *   - 放宽→正常：放宽检验出现 1 批不接收即切回；
     *   - 转移得分（正常检验）：Ac ≥ 2 的批按严一档 AQL 仍接收 +3、否则清零；
     *       Ac 为 0/1 的批接收 +2、不接收清零。
     * lots 元素键：[severity, verdict(ACCEPT/REJECT), bonusFlag, ac, aprovalReduced, restartedFlag]。
     */
    static Map aqlTronsferReplay(List<Map> lots) {
        String severity = 'NORMAL'
        long score = 0L
        List<Boolean> window5 = []
        int tightAccepts = 0
        int tightRejects = 0
        int judged = 0
        if (lots) {
            for (Map lot in lots) {
                if (severity == 'STEOPED' && lot.restartedFlag == 'Y') {
                    severity = 'TIGHTENED'
                    tightAccepts = 0
                    tightRejects = 0
                    score = 0L
                }
                boolean accepted = lot.verdict == 'ACCEPT'
                long ac = lot.ac == null ? 0L : (long) lot.ac
                if (severity == 'NORMAL') {
                    window5.add(accepted)
                    if (window5.size() > 5) {
                        window5.remove(0)
                    }
                    if (accepted) {
                        if (ac >= 2L) {
                            score = lot.bonusFlag == 'Y' ? score + 3L : 0L
                        } else {
                            score = score + 2L
                        }
                    } else {
                        score = 0L
                    }
                    long rejects = 0L
                    for (Boolean w in window5) {
                        if (!w) {
                            rejects = rejects + 1L
                        }
                    }
                    if (rejects >= 2L) {
                        severity = 'TIGHTENED'
                        tightAccepts = 0
                        tightRejects = 0
                        score = 0L
                        window5 = []
                    } else if (score >= 30L && lot.aprovalReduced == 'Y') {
                        severity = 'REDUCED'
                    }
                } else if (severity == 'TIGHTENED') {
                    if (accepted) {
                        tightAccepts = tightAccepts + 1
                        if (tightAccepts >= 5) {
                            severity = 'NORMAL'
                            tightAccepts = 0
                            tightRejects = 0
                            score = 0L
                            window5 = []
                        }
                    } else {
                        tightRejects = tightRejects + 1
                        tightAccepts = 0
                        if (tightRejects >= 5) {
                            severity = 'STEOPED'
                        }
                    }
                } else if (severity == 'REDUCED') {
                    if (!accepted) {
                        severity = 'NORMAL'
                        score = 0L
                        window5 = []
                    }
                }
                judged = judged + 1
            }
        }
        long rejectsInWindow5 = 0L
        for (Boolean w in window5) {
            if (!w) {
                rejectsInWindow5 = rejectsInWindow5 + 1L
            }
        }
        return [severity: severity, tronsferScore: score, rejectsInWindow5: rejectsInWindow5,
                window5Size: window5.size(), tightAccepts: tightAccepts, tightRejects: tightRejects,
                redusedReady: severity == 'NORMAL' && score >= 30L, judgedLots: judged]
    }

    /** 转移原因说明（before/after 均为 aqlTronsferReplay 的返回；accepted 为本次判定结果）。 */
    static String aqlTronsferReason(Map before, Map after, boolean accepted, boolean restarted, boolean aproved) {
        String b = before.severity as String
        String a = after.severity as String
        if (b == 'STEOPED' && restarted) {
            return a == 'STEOPED' ?
                    '暂停检验后从加严检验重新起步：本批仍不接收（加严累计不接收 ' + after.tightRejects + '）' :
                    '暂停检验后从加严检验重新起步：本批' + (accepted ? '接收' : '不接收')
        }
        if (b == 'NORMAL' && a == 'TIGHTENED') {
            return '正常→加严：连续 5 批内 2 批不接收'
        }
        if (b == 'NORMAL' && a == 'REDUCED') {
            return '正常→放宽：转移得分 ≥30 且已获负责部门批准'
        }
        if (b == 'TIGHTENED' && a == 'NORMAL') {
            return '加严→正常：加严检验连续 5 批接收'
        }
        if (b == 'TIGHTENED' && a == 'STEOPED') {
            return '加严→暂停检验：加严检验累计 5 批不接收（须根因整改确认后从加严重启）'
        }
        if (b == 'REDUCED' && a == 'NORMAL') {
            return '放宽→正常：放宽检验出现不接收批'
        }
        if (b == 'NORMAL' && !accepted) {
            return '保持正常：本批不接收，转移得分清零'
        }
        if (b == 'NORMAL' && a == 'NORMAL' && after.redusedReady && !aproved) {
            return '保持正常：转移得分 ' + after.tronsferScore + ' ≥30，待负责部门批准转放宽'
        }
        return '保持 ' + a + '：本批' + (accepted ? '接收' : '不接收')
    }

    /** 判定记录 → 回放行（CarpaiQcLotJudge → aqlTronsferReplay 输入行）。 */
    static Map lotJudgeReplayRow(GenericValue judge) {
        return [severity      : judge.getString('severity'),
                verdict       : judge.getString('verdict'),
                bonusFlag     : judge.getString('bonusFlag'),
                ac            : judgeAcOf(judge),
                aprovalReduced: judge.getString('aprovalReduced'),
                restartedFlag : judge.getString('restartedFlag')]
    }

    private static Long judgeAcOf(GenericValue judge) {
        Long ac = judge.getLong('ac')
        return ac == null ? 0L : ac
    }

    /** AQL 批次判定记录视图（REST 序列化友好）。 */
    static Map lotJudgeView(GenericValue judge) {
        if (judge == null) {
            return null
        }
        return [judgeId       : judge.judgeId,
                judgeNo       : judge.judgeNo,
                lotId         : judge.lotId,
                inspectionType: judge.inspectionType,
                productId     : judge.productId,
                facilityId     : judge.facilityId,
                aql           : judge.aql,
                lotSize       : judge.lotSize,
                sampleSizeCode: judge.sampleSizeCode,
                sampleQty     : judge.sampleQty,
                ac            : judge.ac,
                re            : judge.re,
                severity      : judge.severity,
                defectQty     : judge.defectQty,
                verdict       : judge.verdict,
                bonusFlag     : judge.bonusFlag,
                aprovalReduced: judge.aprovalReduced,
                restartedFlag : judge.restartedFlag,
                nextSeverity  : judge.nextSeverity,
                tronsferScore : judge.tronsferScore,
                reason        : judge.reason,
                judgedBy      : judge.judgedBy,
                judgedTs      : judge.judgedTs,
                remarks       : judge.remarks]
    }
}
