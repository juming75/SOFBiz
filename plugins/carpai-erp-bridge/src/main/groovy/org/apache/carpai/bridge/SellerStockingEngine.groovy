package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerStockingSupport.ceilQty
import static org.apache.carpai.bridge.SellerStockingSupport.clamp
import static org.apache.carpai.bridge.SellerStockingSupport.configDecimal
import static org.apache.carpai.bridge.SellerStockingSupport.roundUpMoq
import static org.apache.carpai.bridge.SellerStockingSupport.scale6
import static org.apache.carpai.bridge.SellerStockingSupport.weightsMap
import java.math.RoundingMode

/**
 * P1b 备货决策规则引擎：数据充分性、单件利润、需求/周转门禁、数量区间与评分。
 */
final class SellerStockingEngine {

    static Map enrichSignals(Map signals) {
        BigDecimal landed = dec(signals.landedCostPerUnit)
        BigDecimal warehouseFee = dec(signals.warehouseFeePerUnitDay)
        BigDecimal review = dec(signals.reviewCycleDays)
        BigDecimal transit = dec(signals.transitDays)
        BigDecimal capitalRate = dec(signals.capitalCostRate)
        BigDecimal price = dec(signals.unitSellingPrice)
        BigDecimal atp = dec(signals.atpQty) ?: BigDecimal.ZERO
        BigDecimal inTransit = dec(signals.inTransitQty) ?: BigDecimal.ZERO
        BigDecimal avgDaily = dec(signals.avgDailySales)
        BigDecimal holdingDays = review != null && transit != null ? (review + transit).max(BigDecimal.ONE) : null
        BigDecimal capitalCostPerUnit = null
        if (landed != null && capitalRate != null && holdingDays != null) {
            capitalCostPerUnit = landed * capitalRate * holdingDays / 365
        }
        BigDecimal unitCost = null
        if (landed != null && warehouseFee != null && holdingDays != null && capitalCostPerUnit != null) {
            unitCost = landed + warehouseFee * holdingDays + capitalCostPerUnit
        }
        BigDecimal unitMarginRate = null
        if (unitCost != null && price != null && price.signum() > 0) {
            unitMarginRate = (price - unitCost).divide(price, 6, RoundingMode.HALF_UP)
        }
        BigDecimal turnoverDays = null
        if (avgDaily != null && avgDaily.signum() > 0) {
            turnoverDays = (atp + inTransit).divide(avgDaily, 6, RoundingMode.HALF_UP)
        }
        Map enriched = new LinkedHashMap(signals)
        enriched.putAll([
                holdingDays: holdingDays,
                capitalCostPerUnit: capitalCostPerUnit,
                unitCost: unitCost,
                unitMarginRate: unitMarginRate,
                turnoverDays: turnoverDays
        ])
        return enriched
    }

    static Map evaluate(Map signals, Map config, List<Map> gaps, List<String> assumptions) {
        List<Map> reasons = []
        List<String> finalAssumptions = []
        finalAssumptions.addAll(assumptions)
        BigDecimal minHistory = configDecimal(config, 'minHistoryDays')
        BigDecimal minSample = configDecimal(config, 'minSampleOrders')
        BigDecimal historyDays = dec(signals.historyDays) ?: BigDecimal.ZERO
        BigDecimal orderCount = dec(signals.orderCount) ?: BigDecimal.ZERO
        boolean dataPassed = historyDays >= minHistory && orderCount >= minSample && gaps.isEmpty()
        reasons.add(reason('DATA_SUFFICIENCY', dataPassed,
                [historyDays: historyDays, orderCount: orderCount, gapCount: gaps.size()],
                [minHistoryDays: minHistory, minSampleOrders: minSample],
                dataPassed ? '数据充分性门禁通过' : '历史/样本不足或存在必填缺口'))
        if (!dataPassed) {
            reasons.add(reason('UNIT_MARGIN', false, [:], [minMarginRate: configDecimal(config, 'minMarginRate')],
                    '数据不足，未评估单件利润'))
            reasons.add(reason('DEMAND_TURNOVER', false, [:],
                    [trialMaxDailySales: configDecimal(config, 'trialMaxDailySales'),
                     highTurnoverDays: configDecimal(config, 'highTurnoverDays')], '数据不足，未评估需求/周转'))
            return [adviceType: 'INSUFFICIENT_DATA', qtyMin: null, qtyMax: null, reorderPoint: null, score: null,
                    reasons: reasons, assumptions: finalAssumptions]
        }
        BigDecimal minMargin = configDecimal(config, 'minMarginRate')
        BigDecimal unitMarginRate = dec(signals.unitMarginRate)
        boolean marginPassed = unitMarginRate != null && unitMarginRate.signum() > 0 && unitMarginRate >= minMargin
        reasons.add(reason('UNIT_MARGIN', marginPassed,
                [unitSellingPrice: signals.unitSellingPrice, landedCostPerUnit: signals.landedCostPerUnit,
                 warehouseFeePerUnitDay: signals.warehouseFeePerUnitDay, holdingDays: signals.holdingDays,
                 capitalCostPerUnit: signals.capitalCostPerUnit, unitCost: signals.unitCost,
                 unitMarginRate: unitMarginRate],
                [minMarginRate: minMargin],
                marginPassed ? '单件利润门禁通过' : '单件利润率为负或低于阈值'))
        String adviceType
        if (marginPassed) {
            BigDecimal recentAvg = dec(signals.recentAvgDailySales) ?: BigDecimal.ZERO
            BigDecimal trialMaxDaily = configDecimal(config, 'trialMaxDailySales')
            BigDecimal minHistoryTimes2 = minHistory * 2
            boolean trialBySales = recentAvg <= trialMaxDaily
            boolean trialByHistory = historyDays < minHistoryTimes2
            BigDecimal growthRate = dec(signals.growthRate)
            BigDecimal turnoverDays = dec(signals.turnoverDays)
            BigDecimal negativeThreshold = configDecimal(config, 'negativeGrowthThreshold')
            BigDecimal highTurnover = configDecimal(config, 'highTurnoverDays')
            boolean negativeTrend = growthRate != null && growthRate < negativeThreshold &&
                    turnoverDays != null && turnoverDays > highTurnover
            String message
            if (negativeTrend) {
                message = '负增长且周转天数高于阈值'
            } else if (trialBySales || trialByHistory) {
                message = '需求偏小或历史不足，进入试销'
            } else {
                message = '需求/周转门禁通过'
            }
            reasons.add(reason('DEMAND_TURNOVER', !negativeTrend,
                    [recentAvgDailySales: recentAvg, growthRate: growthRate, turnoverDays: turnoverDays,
                     historyDays: historyDays],
                    [trialMaxDailySales: trialMaxDaily, trialHistoryDays: minHistoryTimes2,
                     negativeGrowthThreshold: negativeThreshold, highTurnoverDays: highTurnover],
                    message))
            if (negativeTrend) {
                adviceType = 'DO_NOT_STOCK'
            } else if (trialBySales || trialByHistory) {
                adviceType = 'TRIAL'
            } else {
                adviceType = 'STOCK'
            }
        } else {
            adviceType = 'DO_NOT_STOCK'
        }
        Map quantities = computeQuantities(adviceType, signals, config)
        reasons.add((Map) quantities.reason)
        if (quantities.assumption != null) {
            finalAssumptions.add((String) quantities.assumption)
        }
        Map scoreInfo = scoreBreakdown(signals, config)
        reasons.add(reason('SCORE', true,
                [demandScore: scoreInfo.demandScore, marginScore: scoreInfo.marginScore,
                 turnoverScore: scoreInfo.turnoverScore, returnScore: scoreInfo.returnScore,
                 weights: scoreInfo.weights], [:], '评分 0-100'))
        return [adviceType: adviceType, qtyMin: quantities.qtyMin, qtyMax: quantities.qtyMax,
                reorderPoint: quantities.reorderPoint, score: scoreInfo.score, reasons: reasons,
                assumptions: finalAssumptions]
    }

    static Map computeQuantities(String adviceType, Map signals, Map config) {
        if (adviceType == 'STOCK') {
            return stockQuantities(signals, config)
        }
        if (adviceType == 'TRIAL') {
            return trialQuantities(signals, config)
        }
        return [qtyMin: null, qtyMax: null, reorderPoint: null, assumption: null,
                reason: reason('QUANTITY', false, [:], [:], '不建议备货，不输出数量区间')]
    }

    static Map scoreBreakdown(Map signals, Map config) {
        Map<String, BigDecimal> weights = weightsMap(config)
        BigDecimal recentAvg = dec(signals.recentAvgDailySales) ?: BigDecimal.ZERO
        BigDecimal demandDenom = configDecimal(config, 'trialMaxDailySales') * 5
        BigDecimal demandScore = demandDenom.signum() > 0 ?
                clamp(recentAvg.divide(demandDenom, 6, RoundingMode.HALF_UP), BigDecimal.ZERO, BigDecimal.ONE) :
                BigDecimal.ZERO
        BigDecimal minMargin = configDecimal(config, 'minMarginRate')
        BigDecimal marginDenom = 0.35 - minMargin
        BigDecimal unitMarginRate = dec(signals.unitMarginRate)
        BigDecimal marginScore = BigDecimal.ZERO
        if (marginDenom.signum() != 0 && unitMarginRate != null) {
            marginScore = clamp((unitMarginRate - minMargin).divide(marginDenom, 6, RoundingMode.HALF_UP),
                    BigDecimal.ZERO, BigDecimal.ONE)
        }
        BigDecimal highTurnover = configDecimal(config, 'highTurnoverDays')
        BigDecimal turnoverDays = dec(signals.turnoverDays)
        BigDecimal turnoverScore = turnoverDays != null && highTurnover.signum() > 0 ?
                clamp(BigDecimal.ONE - turnoverDays.divide(highTurnover, 6, RoundingMode.HALF_UP),
                        BigDecimal.ZERO, BigDecimal.ONE) : BigDecimal.ZERO
        BigDecimal returnRate = dec(signals.returnRate) ?: BigDecimal.ZERO
        BigDecimal returnScore = clamp(BigDecimal.ONE - returnRate.divide(0.2, 6, RoundingMode.HALF_UP),
                BigDecimal.ZERO, BigDecimal.ONE)
        BigDecimal weighted = weights.demand * demandScore + weights.margin * marginScore +
                weights.turnover * turnoverScore + weights.return * returnScore
        BigDecimal score = (weighted * 100).setScale(2, RoundingMode.HALF_UP)
        return [score: score, demandScore: scale6(demandScore), marginScore: scale6(marginScore),
                turnoverScore: scale6(turnoverScore), returnScore: scale6(returnScore), weights: weights]
    }

    static Map reason(String gate, boolean passed, Map inputs, Map thresholds, String message) {
        return [gate: gate, passed: passed, inputs: inputs, thresholds: thresholds, message: message]
    }

    private static Map stockQuantities(Map signals, Map config) {
        BigDecimal avgDaily = dec(signals.avgDailySales) ?: BigDecimal.ZERO
        BigDecimal lead = dec(signals.leadTimeDays) ?: BigDecimal.ZERO
        BigDecimal transit = dec(signals.transitDays) ?: BigDecimal.ZERO
        BigDecimal review = dec(signals.reviewCycleDays) ?: BigDecimal.ZERO
        BigDecimal safetyStockDays = dec(signals.safetyStockDays) ?: BigDecimal.ZERO
        BigDecimal moq = dec(signals.moq) ?: BigDecimal.ZERO
        BigDecimal rangePct = configDecimal(config, 'rangePct')
        BigDecimal onHand = dec(signals.atpQty) ?: BigDecimal.ZERO
        BigDecimal inTransit = dec(signals.inTransitQty) ?: BigDecimal.ZERO
        BigDecimal safetyStock = ceilQty(avgDaily * safetyStockDays)
        BigDecimal reorderPoint = ceilQty(avgDaily * (lead + transit) + safetyStock)
        BigDecimal targetStock = ceilQty(avgDaily * (review + lead + transit) + safetyStock)
        BigDecimal netNeed = targetStock - onHand - inTransit
        if (netNeed.signum() < 0) {
            netNeed = BigDecimal.ZERO
        }
        BigDecimal qtyMin
        BigDecimal qtyMax
        if (netNeed.signum() == 0) {
            qtyMin = BigDecimal.ZERO
            qtyMax = BigDecimal.ZERO
        } else {
            BigDecimal low = netNeed * (BigDecimal.ONE - rangePct)
            if (low < moq) {
                low = moq
            }
            qtyMin = roundUpMoq(low, moq)
            qtyMax = roundUpMoq(netNeed * (BigDecimal.ONE + rangePct), moq)
        }
        String message = netNeed.signum() == 0 ? '库存已覆盖目标水位，无需补货' : '按目标水位与 MOQ 取整计算数量区间'
        return [qtyMin: qtyMin, qtyMax: qtyMax, reorderPoint: reorderPoint, assumption: null,
                reason: reason('QUANTITY', true,
                        [avgDailySales: avgDaily, safetyStock: safetyStock, reorderPoint: reorderPoint,
                         targetStock: targetStock, atpQty: onHand, inTransitQty: inTransit, netNeed: netNeed,
                         moq: moq, rangePct: rangePct],
                        [safetyStockDays: safetyStockDays, leadTimeDays: lead, transitDays: transit,
                         reviewCycleDays: review, moq: moq], message)]
    }

    private static Map trialQuantities(Map signals, Map config) {
        BigDecimal avgDaily = dec(signals.avgDailySales) ?: BigDecimal.ZERO
        BigDecimal moq = dec(signals.moq) ?: BigDecimal.ZERO
        BigDecimal trialDays = configDecimal(config, 'trialDays')
        BigDecimal trialMaxQty = configDecimal(config, 'trialMaxQty')
        BigDecimal rawMax = roundUpMoq(ceilQty(avgDaily * trialDays), moq)
        BigDecimal qtyMin
        BigDecimal qtyMax
        String message
        if (moq > trialMaxQty) {
            qtyMin = trialMaxQty
            qtyMax = trialMaxQty
            message = 'MOQ 超试销上限，数量按 trialMaxQty 截断'
        } else {
            qtyMin = moq
            qtyMax = rawMax > trialMaxQty ? trialMaxQty : rawMax
            if (qtyMax < qtyMin) {
                qtyMax = qtyMin
            }
            message = '试销小批量，按 MOQ 与试销上限计算'
        }
        return [qtyMin: qtyMin, qtyMax: qtyMax, reorderPoint: null, assumption: '试销期按人工复核，不输出补货点',
                reason: reason('QUANTITY', true,
                        [avgDailySales: avgDaily, moq: moq, trialDays: trialDays, trialMaxQty: trialMaxQty,
                         rawMax: rawMax], [trialDays: trialDays, trialMaxQty: trialMaxQty, moq: moq], message)]
    }

    private static BigDecimal dec(Object value) {
        if (value == null) {
            return null
        }
        if (value instanceof BigDecimal) {
            return (BigDecimal) value
        }
        return new BigDecimal(value.toString())
    }

}
