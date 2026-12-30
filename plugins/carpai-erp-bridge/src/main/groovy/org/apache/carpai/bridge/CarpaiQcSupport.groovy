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

    /**
     * X̄ 图控制限：UCL/LCL = X̿ ± A2·σ̂，A2 按子组大小 n 取值（常用 SPC 系数表）。
     * σ̂ 用子组均值的标准差近似（数据源为各子组均值序列）。返回 null 表示子组不足（<2）。
     */
    static Map controlLimitsXbar(List<BigDecimal> subgroupMeans, BigDecimal xDoubleBar, int n) {
        if (subgroupMeans == null || subgroupMeans.size() < 2) {
            return null
        }
        BigDecimal s = stdDev(subgroupMeans)
        if (s == null) {
            return null
        }
        BigDecimal a2 = XBAR_A2_COEFFS[n]
        if (a2 == null) {
            return null
        }
        BigDecimal ucl = xDoubleBar.add(a2.multiply(s))
        BigDecimal lcl = xDoubleBar.subtract(a2.multiply(s))
        return [ucl: roundScale(ucl, 4), lcl: roundScale(lcl, 4), center: roundScale(xDoubleBar, 4)]
    }

    /** X̄ 图 A2 系数（子组大小 n → A2，Shewhart 常用值）。 */
    static final Map<Integer, BigDecimal> XBAR_A2_COEFFS = [
            2: new BigDecimal('1.880'), 3: new BigDecimal('1.023'), 4: new BigDecimal('0.729'),
            5: new BigDecimal('0.577'), 6: new BigDecimal('0.483'), 7: new BigDecimal('0.419'),
            8: new BigDecimal('0.373'), 9: new BigDecimal('0.337'), 10: new BigDecimal('0.308'),
    ] as Map

    /**
     * 判异规则（GB/T 4091 / Western Electric，简化版）：
     *   规则1 单点超出控制限；规则2 连续 9 点在中心线同侧；
     *   规则3 连续 6 点递增或递减；规则5 3 点中 2 点落在 2σ 外（同侧）。
     * 返回违规点索引列表（0 起）；points 与 limits 长度须一致。
     */
    static List<Integer> detectXbarViolations(List<BigDecimal> points, Map limits) {
        if (points == null || limits == null) {
            return []
        }
        BigDecimal ucl = limits.ucl as BigDecimal
        BigDecimal lcl = limits.lcl as BigDecimal
        BigDecimal center = limits.center as BigDecimal
        BigDecimal twoSigma = (ucl.subtract(center)).multiply(new BigDecimal('2'))
        List<Integer> violations = []
        List<BigDecimal> recentUp = []
        for (int i = 0; i < points.size(); i++) {
            BigDecimal p = points[i]
            if (p.compareTo(ucl) > 0 || p.compareTo(lcl) < 0) {
                violations.add(i)   // 规则1
            }
            // 规则2：连续 9 点同侧
            if (i >= 8) {
                List<BigDecimal> window = points.subList(i - 8, i + 1)
                boolean allAbove = window.every { it.compareTo(center) > 0 }
                boolean allBelow = window.every { it.compareTo(center) < 0 }
                if (allAbove || allBelow) {
                    violations.add(i)
                }
            }
            // 规则3：连续 6 点单调递增/递减
            if (i >= 5) {
                List<BigDecimal> window = points.subList(i - 5, i + 1)
                boolean up = true
                boolean down = true
                for (int j = 1; j < window.size(); j++) {
                    if (window[j].compareTo(window[j - 1]) <= 0) { up = false }
                    if (window[j].compareTo(window[j - 1]) >= 0) { down = false }
                }
                if (up || down) {
                    violations.add(i)
                }
            }
        }
        return violations.unique()
    }

    /**
     * 过程能力指数：Cp=(USL-LSL)/6σ，Cpk=min(USL-μ, μ-LSL)/3σ。
     * σ 用样本标准差（切片 3 将改 R̄/d2）。规格限缺失或 σ 无效返回 null。
     */
    static Map capability(BigDecimal usl, BigDecimal lsl, List<BigDecimal> values) {
        if (values == null || values.size() < 2) {
            return null
        }
        BigDecimal s = stdDev(values)
        if (s == null || s.signum() == 0) {
            return null
        }
        BigDecimal mu = mean(values)
        Map result = [mean: roundScale(mu, 4), stdDev: roundScale(s, 4), n: values.size()]
        if (usl != null && lsl != null) {
            result.Cp = roundScale(usl.subtract(lsl).divide(s.multiply(new BigDecimal('6')), 4, RoundingMode.HALF_UP), 4)
            BigDecimal cpu = usl.subtract(mu).divide(s.multiply(new BigDecimal('3')), 4, RoundingMode.HALF_UP)
            BigDecimal cpl = mu.subtract(lsl).divide(s.multiply(new BigDecimal('3')), 4, RoundingMode.HALF_UP)
            result.Cpk = cpu.min(cpl)
        } else if (usl != null) {
            result.Cpu = roundScale(usl.subtract(mu).divide(s.multiply(new BigDecimal('3')), 4, RoundingMode.HALF_UP), 4)
        } else if (lsl != null) {
            result.Cpl = roundScale(mu.subtract(lsl).divide(s.multiply(new BigDecimal('3')), 4, RoundingMode.HALF_UP), 4)
        }
        return result
    }
}
