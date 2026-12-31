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

package org.apache.ofbiz.webtools.qc

// 质量控制（QC）分析前端图表页脚本：调 carpai-erp-bridge 的 QC 统计服务，
// 把控制图/过程能力/批次判定结果整理成模板渲染所需的数据。

String qcTrim(Object v) {
    if (v == null) {
        return ''
    }
    return v.toString().trim()
}

String qcJoinNums(List nums) {
    String out = ''
    if (nums == null) {
        return out
    }
    for (int i = 0; i < nums.size(); i++) {
        if (i > 0) {
            out = out + ','
        }
        out = out + '' + nums[i]
    }
    return out
}

String qcViolIndexes(List violations) {
    String out = ''
    if (violations == null) {
        return out
    }
    for (int i = 0; i < violations.size(); i++) {
        if (i > 0) {
            out = out + ','
        }
        out = out + '' + violations[i].index
    }
    return out
}

context.qcMsg = ''
context.qcChartType = ''
context.qcChartPointsJs = ''
context.qcChartCenter = ''
context.qcChartUcl = ''
context.qcChartLcl = ''
context.qcViolIndexes = ''
context.qcRangePointsJs = ''
context.qcRangeCenter = ''
context.qcRangeUcl = ''
context.qcRangeLcl = ''
context.qcRangeViolIndexes = ''
context.qcChartRows = []
context.qcCapRows = []
context.qcStateRows = []
context.qcJudgeRows = []

String pChartType = qcTrim(parameters.chartType)
if (pChartType == '') {
    pChartType = 'XBAR_R'
}
String pInspectionType = qcTrim(parameters.inspectionType)
String pFacility = qcTrim(parameters.facilityId)
String pItem = qcTrim(parameters.itemName)
String pDateFrom = qcTrim(parameters.dateFrom)
String pDateTo = qcTrim(parameters.dateTo)
String pSubgrup = qcTrim(parameters.subgroupSize)
String pUsl = qcTrim(parameters.usl)
String pLsl = qcTrim(parameters.lsl)
String pProduct = qcTrim(parameters.productId)
String pAql = qcTrim(parameters.aql)
def qcUserLogin = session.getAttribute('userLogin')

try {
    if (pInspectionType != '') {
        // ── 控制图 ──
        Map chartParams = [:]
        chartParams.userLogin = qcUserLogin
        chartParams.chartType = pChartType
        chartParams.inspectionType = pInspectionType
        if (pFacility != '') {
            chartParams.facilityId = pFacility
        }
        if (pItem != '') {
            chartParams.itemName = pItem
        }
        if (pDateFrom != '') {
            chartParams.dateFrom = pDateFrom
        }
        if (pDateTo != '') {
            chartParams.dateTo = pDateTo
        }
        if (pSubgrup != '') {
            chartParams.subgroupSize = pSubgrup
        }
        res = dispatcher.runSync('carpaiQcControlChart', chartParams)
        if (res && res.code == 0 && res.data) {
            chart = res.data
            context.qcChartType = pChartType
            context.qcChartPointsJs = qcJoinNums(chart.points)
            context.qcChartCenter = qcTrim(chart.center)
            context.qcChartUcl = qcTrim(chart.ucl)
            context.qcChartLcl = qcTrim(chart.lcl)
            context.qcViolIndexes = qcViolIndexes(chart.violations)
            List rows = []
            rows.add([label: 'chartType', value: qcTrim(chart.chartType)])
            rows.add([label: 'inspectionType', value: pInspectionType])
            rows.add([label: 'itemName', value: qcTrim(chart.itemName)])
            rows.add([label: 'sampleCount', value: qcTrim(chart.sampleCount)])
            rows.add([label: 'groupCount', value: qcTrim(chart.groupCount)])
            rows.add([label: 'center', value: qcTrim(chart.center)])
            rows.add([label: 'ucl', value: qcTrim(chart.ucl)])
            rows.add([label: 'lcl', value: qcTrim(chart.lcl)])
            rows.add([label: 'rCenter', value: qcTrim(chart.rCenter)])
            rows.add([label: 'rUcl', value: qcTrim(chart.rUcl)])
            rows.add([label: 'rLcl', value: qcTrim(chart.rLcl)])
            rows.add([label: 'sigmaEstimate', value: qcTrim(chart.sigmaEstimate)])
            rows.add([label: 'sigmaEstimateSource', value: qcTrim(chart.sigmaEstimateSource)])
            context.qcChartRows = rows
            if (chart.ranges && chart.ranges.size() > 0) {
                context.qcRangePointsJs = qcJoinNums(chart.ranges)
                context.qcRangeCenter = qcTrim(chart.rCenter)
                context.qcRangeUcl = qcTrim(chart.rUcl)
                context.qcRangeLcl = qcTrim(chart.rLcl)
                context.qcRangeViolIndexes = qcViolIndexes(chart.rViolations)
            }
        } else {
            context.qcMsg = '控制图：' + res.message
        }

        // ── 过程能力（提供 usl 或 lsl 时） ──
        if (pUsl != '' || pLsl != '') {
            Map capParams = [:]
            capParams.userLogin = qcUserLogin
            capParams.inspectionType = pInspectionType
            if (pUsl != '') {
                capParams.usl = pUsl
            }
            if (pLsl != '') {
                capParams.lsl = pLsl
            }
            if (pFacility != '') {
                capParams.facilityId = pFacility
            }
            if (pItem != '') {
                capParams.itemName = pItem
            }
            if (pDateFrom != '') {
                capParams.dateFrom = pDateFrom
            }
            if (pDateTo != '') {
                capParams.dateTo = pDateTo
            }
            if (pSubgrup != '') {
                capParams.subgroupSize = pSubgrup
            }
            capRes = dispatcher.runSync('carpaiQcCapability', capParams)
            if (capRes && capRes.code == 0 && capRes.data) {
                cap = capRes.data
                List capRows = []
                capRows.add([label: 'itemName', value: qcTrim(cap.itemName)])
                capRows.add([label: 'n', value: qcTrim(cap.n)])
                capRows.add([label: 'mean', value: qcTrim(cap.mean)])
                capRows.add([label: 'sigmaWithin', value: qcTrim(cap.sigmaWithin)])
                capRows.add([label: 'sigmaOverall', value: qcTrim(cap.sigmaOverall)])
                capRows.add([label: 'sigmaUsedForCap', value: qcTrim(cap.sigmaUsedForCap)])
                capRows.add([label: 'Cp', value: qcTrim(cap.Cp)])
                capRows.add([label: 'Cpk', value: qcTrim(cap.Cpk)])
                capRows.add([label: 'Cpu', value: qcTrim(cap.Cpu)])
                capRows.add([label: 'Cpl', value: qcTrim(cap.Cpl)])
                capRows.add([label: 'Pp', value: qcTrim(cap.Pp)])
                capRows.add([label: 'Ppk', value: qcTrim(cap.Ppk)])
                capRows.add([label: 'Ppu', value: qcTrim(cap.Ppu)])
                capRows.add([label: 'Ppl', value: qcTrim(cap.Ppl)])
                capRows.add([label: 'usl', value: qcTrim(cap.usl)])
                capRows.add([label: 'lsl', value: qcTrim(cap.lsl)])
                capRows.add([label: 'outOfSpecCount', value: qcTrim(cap.outOfSpecCount)])
                capRows.add([label: 'outOfSpecPercents', value: qcTrim(cap.outOfSpecPercents)])
                context.qcCapRows = capRows
            } else {
                context.qcMsg = context.qcMsg + ' 能力分析：' + capRes.message
            }
        }
    }

    // ── AQL 批次判定记录 + 当前转移状态 ──
    if (pProduct != '' && pAql != '') {
        Map judgeParams = [:]
        judgeParams.userLogin = qcUserLogin
        judgeParams.productId = pProduct
        judgeParams.aql = pAql
        if (pInspectionType != '') {
            judgeParams.inspectionType = pInspectionType
        }
        if (pFacility != '') {
            judgeParams.facilityId = pFacility
        }
        jRes = dispatcher.runSync('carpaiQcListLotJudges', judgeParams)
        if (jRes && jRes.code == 0 && jRes.data) {
            jdata = jRes.data
            List stateRows = []
            state = jdata.state
            if (state) {
                stateRows.add([label: 'severity', value: qcTrim(state.severity)])
                stateRows.add([label: 'tronsferScore', value: qcTrim(state.tronsferScore)])
                stateRows.add([label: 'tightAccepts', value: qcTrim(state.tightAccepts)])
                stateRows.add([label: 'tightRejects', value: qcTrim(state.tightRejects)])
                stateRows.add([label: 'redusedReady', value: qcTrim(state.redusedReady)])
                stateRows.add([label: 'judgedLots', value: qcTrim(state.judgedLots)])
            }
            context.qcStateRows = stateRows
            List judgeRows = []
            judments = jdata.judments
            if (judments) {
                for (int i = 0; i < judments.size(); i++) {
                    j = judments[i]
                    judgeRows.add([lotId: qcTrim(j.lotId), aql: qcTrim(j.aql), lotSize: qcTrim(j.lotSize),
                                   sampleQty: qcTrim(j.sampleQty), ac: qcTrim(j.ac), re: qcTrim(j.re),
                                   defQty: qcTrim(j.defectQty), verdict: qcTrim(j.verdict),
                                   severity: qcTrim(j.severity), restarted: qcTrim(j.restartedFlag),
                                   reason: qcTrim(j.reason)])
                }
            }
            context.qcJudgeRows = judgeRows
        } else {
            context.qcMsg = context.qcMsg + ' 批次判定：' + jRes.message
        }
    }
} catch (Exception e) {
    context.qcMsg = 'QC 分析失败: ' + e.message
}
