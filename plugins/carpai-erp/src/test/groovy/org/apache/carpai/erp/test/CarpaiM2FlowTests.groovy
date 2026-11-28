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
package org.apache.carpai.erp.test

import java.sql.Timestamp

import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.service.ServiceUtil
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test

/**
 * M2 端到端样例：报价 -> 订单 -> 工单 -> 库存 -> 成本。
 * 四业态同构：纸箱（CTN）、线缆（CBL）、传感器（SEN）、钢材（STL）。
 * 钢材走工艺路线：createProductionRun + createProductionRunTaskCosts（工时成本），并含边丝回收。
 * 测试容器在每个 suite 结束后回滚，不会污染演示数据。
 */
@JunitJupiterTest
class CarpaiM2FlowTests implements JupiterTestHelper {

    private static final String CURRENCY_UOM_ID = 'CNY'

    private static final List<Map<String, Object>> SCENARIOS = [
            [key: 'CTN', label: '纸箱', productId: 'CTN-001', orderId: 'M2SO00002',
             fgFacility: 'CARPAI_FAC_CTN_FG', rmFacility: 'CARPAI_FAC_CTN_RM',
             quantity: 1000G, uomId: 'UOM_PIECE', price: 3.50G, premium: 0.10G, processRate: 0.35G,
             componentPrices: ['RM-PAPER-150': 1.60G, 'RM-PAPER-110': 1.40G, 'RM-INK': 12.00G, 'RM-GLUE': 8.00G],
             useRouting: false, scrapCredit: false],
            [key: 'CBL', label: '线缆', productId: 'CBL-001', orderId: 'M2SO00003',
             fgFacility: 'CARPAI_FAC_CBL_FG', rmFacility: 'CARPAI_FAC_CBL_RM',
             quantity: 1000G, uomId: 'LEN_m', price: 85.00G, premium: 1.00G, processRate: 4.00G,
             componentPrices: ['RM-CU-ROD': 62.00G, 'RM-XLPE': 9.50G, 'RM-PVC': 7.00G],
             useRouting: false, scrapCredit: false],
            [key: 'SEN', label: '传感器', productId: 'SEN-001', orderId: 'M2SO00004',
             fgFacility: 'CARPAI_FAC_SEN_FG', rmFacility: 'CARPAI_FAC_SEN_RM',
             quantity: 200G, uomId: 'UOM_PIECE', price: 680.00G, premium: 10.00G, processRate: 15.00G,
             componentPrices: ['RM-STRAIN': 18.00G, 'RM-PCB': 45.00G, 'RM-HOUSING': 30.00G,
                               'RM-SENSOR-CABLE': 6.00G],
             useRouting: false, scrapCredit: false],
            [key: 'STL', label: '钢材', productId: 'STL-001', orderId: 'M2SO00001',
             fgFacility: 'CARPAI_FAC_STL_01', rmFacility: 'CARPAI_FAC_STL_01',
             quantity: 1000G, uomId: 'WT_kg', price: 4.20G, premium: 0.15G, processRate: 0G,
             componentPrices: ['RM-COIL-Q235': 3.50G],
             useRouting: true, scrapCredit: true],
    ]

    @Test
    @Order(1)
    void cartonQuoteToCost() {
        runFlow(SCENARIOS[0])
    }

    @Test
    @Order(2)
    void cableQuoteToCost() {
        runFlow(SCENARIOS[1])
    }

    @Test
    @Order(3)
    void sensorQuoteToCost() {
        runFlow(SCENARIOS[2])
    }

    @Test
    @Order(4)
    void steelProductionRunQuoteToCost() {
        runFlow(SCENARIOS[3])
    }

    private void runFlow(Map<String, Object> s) {
        GenericValue userLogin = getUserLogin('admin')
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp validThru = new Timestamp(now.time + 7L * 24 * 60 * 60 * 1000)
        String key = s.key as String
        BigDecimal orderQty = s.quantity as BigDecimal
        BigDecimal marketPrice = s.price as BigDecimal

        // ------------------------------------------------------------ 1. 报价
        Map quoteResult = getDispatcher().runSync('createQuote', [
                userLogin: userLogin, partyId: 'DemoCustCompany', quoteTypeId: 'PRODUCT_QUOTE',
                currencyUomId: CURRENCY_UOM_ID, quoteName: "M2 ${s.label}报价单", issueDate: now,
                validFromDate: now, validThruDate: validThru, statusId: 'QUO_CREATED'])
        assert ServiceUtil.isSuccess(quoteResult): ServiceUtil.getErrorMessage(quoteResult)
        String quoteId = quoteResult.quoteId

        Map quoteItemResult = getDispatcher().runSync('createQuoteItem', [
                userLogin: userLogin, quoteId: quoteId, productId: s.productId,
                quantity: orderQty, quoteUnitPrice: marketPrice, uomId: s.uomId])
        assert ServiceUtil.isSuccess(quoteItemResult): ServiceUtil.getErrorMessage(quoteItemResult)
        String quoteItemSeqId = quoteItemResult.quoteItemSeqId

        BigDecimal premium = s.premium as BigDecimal
        getDelegator().makeValue('CarpaiPriceLock', [
                priceLockId: "M2-PL-${key}", quoteId: quoteId, productId: s.productId,
                basePrice: marketPrice - premium, premium: premium, currencyUomId: CURRENCY_UOM_ID,
                validFromDate: now, validThruDate: validThru, statusId: 'ACTIVE']).create()

        // ------------------------------------------------------------ 2. 订单
        Map orderResult = getDispatcher().runSync('createOrderHeader', [
                userLogin: userLogin, orderId: s.orderId, orderTypeId: 'SALES_ORDER',
                productStoreId: '9000', salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderName: "M2 ${s.label}订单", currencyUom: CURRENCY_UOM_ID,
                grandTotal: (orderQty * marketPrice).setScale(2, BigDecimal.ROUND_HALF_UP),
                statusId: 'ORDER_CREATED'])
        assert ServiceUtil.isSuccess(orderResult): ServiceUtil.getErrorMessage(orderResult)

        getDelegator().makeValue('OrderItem', [
                orderId: s.orderId, orderItemSeqId: '00001', orderItemTypeId: 'PRODUCT_ORDER_ITEM',
                productId: s.productId, quantity: orderQty, unitPrice: marketPrice,
                unitListPrice: marketPrice, itemDescription: "M2 ${s.label}端到端样例",
                quoteId: quoteId, quoteItemSeqId: quoteItemSeqId, statusId: 'ITEM_CREATED']).create()

        // ------------------------------------------------------------ BOM 展开
        List<GenericValue> bomComponents = from('ProductAssoc').where(
                productId: s.productId, productAssocTypeId: 'MANUF_COMPONENT').queryList()
        assert !bomComponents.isEmpty(): "${s.productId} 缺少 MANUF_COMPONENT BOM"

        BigDecimal materialCost = BigDecimal.ZERO
        BigDecimal scrapCredit = BigDecimal.ZERO
        BigDecimal totalInputQty = BigDecimal.ZERO
        Map<String, BigDecimal> requiredByComponent = [:]
        bomComponents.each { GenericValue assoc ->
            String componentId = assoc.productIdTo as String
            BigDecimal perUnit = assoc.getBigDecimal('quantity') ?: BigDecimal.ZERO
            BigDecimal scrapFactor = assoc.getBigDecimal('scrapFactor') ?: BigDecimal.ZERO
            BigDecimal unitPrice = s.componentPrices[componentId] as BigDecimal
            assert unitPrice != null: "${s.label} 缺少 ${componentId} 样例单价"

            BigDecimal grossQty = orderQty * perUnit * (BigDecimal.ONE + scrapFactor)
            requiredByComponent[componentId] = (requiredByComponent[componentId] ?: BigDecimal.ZERO) + grossQty
            materialCost += grossQty * unitPrice
            scrapCredit += orderQty * perUnit * scrapFactor * unitPrice
            totalInputQty += grossQty
        }
        materialCost = materialCost.setScale(2, BigDecimal.ROUND_HALF_UP)
        scrapCredit = (s.scrapCredit ? scrapCredit : BigDecimal.ZERO).setScale(2, BigDecimal.ROUND_HALF_UP)
        totalInputQty = totalInputQty.setScale(3, BigDecimal.ROUND_HALF_UP)

        // ------------------------------------------------------------ 3. 工单
        String workEffortId
        BigDecimal laborCost
        List<GenericValue> productionTasks = []
        if (s.useRouting) {
            Map runResult = getDispatcher().runSync('createProductionRun', [
                    userLogin: userLogin, productId: s.productId, pRQuantity: orderQty,
                    startDate: now, facilityId: s.fgFacility, routingId: 'M2-ROUTING-STL-001',
                    workEffortName: "M2 ${s.label}生产工单", description: 'M2 端到端样例'])
            assert ServiceUtil.isSuccess(runResult): ServiceUtil.getErrorMessage(runResult)
            workEffortId = runResult.productionRunId as String

            List<GenericValue> tasks = from('WorkEffort').where(
                    workEffortParentId: workEffortId).orderBy('priority').queryList()
            assert tasks.size() == 2: "工艺路线应生成 2 个任务，实际 ${tasks.size()}"
            productionTasks.addAll(tasks)

            // 登记实际工时：开平剪切 10min 准备 + 1h 加工，打包 5min + 30min
            List<BigDecimal> setups = [600000G, 300000G]
            List<BigDecimal> durations = [3600000G, 1800000G]
            tasks.eachWithIndex { GenericValue task, int index ->
                task.set('actualSetupMillis', setups[index])
                task.set('actualMilliSeconds', durations[index])
                task.store()
                Map costResult = getDispatcher().runSync('createProductionRunTaskCosts',
                        [userLogin: userLogin, productionRunTaskId: task.workEffortId])
                assert ServiceUtil.isSuccess(costResult): ServiceUtil.getErrorMessage(costResult)
            }

            laborCost = BigDecimal.ZERO
            tasks.each { GenericValue task ->
                from('CostComponent').where(workEffortId: task.workEffortId,
                        costComponentTypeId: 'ACTUAL_LABOR_COST').queryList().each { GenericValue cc ->
                    laborCost += cc.getBigDecimal('cost')
                }
            }
            laborCost = laborCost.setScale(2, BigDecimal.ROUND_HALF_UP)
            assert laborCost > BigDecimal.ZERO: "未生成工时成本"

            BigDecimal scrapQty = totalInputQty - orderQty
            getDelegator().makeValue('CarpaiProcessingYield', [
                    yieldId: "M2-PY-${key}", workEffortId: workEffortId, inputWeight: totalInputQty,
                    outputWeight: orderQty, scrapWeight: scrapQty, weightUomId: s.uomId,
                    yieldRate: orderQty.divide(totalInputQty, 4, BigDecimal.ROUND_HALF_UP),
                    processedDate: now]).create()
        } else {
            Map weResult = getDispatcher().runSync('createWorkEffort', [
                    userLogin: userLogin, workEffortTypeId: 'PROD_ORDER_HEADER',
                    currentStatusId: 'PRUN_CREATED', workEffortName: "M2 ${s.label}生产工单",
                    facilityId: s.fgFacility, quantityToProduce: orderQty,
                    estimatedStartDate: now, description: 'M2 端到端样例'])
            assert ServiceUtil.isSuccess(weResult): ServiceUtil.getErrorMessage(weResult)
            workEffortId = weResult.workEffortId as String
            laborCost = (orderQty * (s.processRate as BigDecimal)).setScale(2, BigDecimal.ROUND_HALF_UP)
        }

        // ------------------------------------------------------------ 4. 库存
        int lotIndex = 0
        requiredByComponent.each { String componentId, BigDecimal requiredQty ->
            BigDecimal unitPrice = s.componentPrices[componentId] as BigDecimal
            lotIndex += 1
            Map receipt = getDispatcher().runSync('receiveInventoryProduct', [
                    userLogin: userLogin, productId: componentId, facilityId: s.rmFacility,
                    inventoryItemTypeId: 'NON_SERIAL_INV_ITEM',
                    quantityAccepted: requiredQty.setScale(3, BigDecimal.ROUND_HALF_UP),
                    quantityRejected: BigDecimal.ZERO, unitCost: unitPrice,
                    currencyUomId: CURRENCY_UOM_ID, lotId: "M2-${key}-RM${lotIndex}",
                    datetimeReceived: now])
            assert ServiceUtil.isSuccess(receipt):
                    "${s.label} 原料 ${componentId} 入库失败: ${ServiceUtil.getErrorMessage(receipt)}"
        }

        BigDecimal netMaterialCost = materialCost - scrapCredit
        BigDecimal totalCost = (netMaterialCost + laborCost).setScale(2, BigDecimal.ROUND_HALF_UP)
        BigDecimal unitCost = totalCost.divide(orderQty, 3, BigDecimal.ROUND_HALF_UP)

        Map fgReceipt = getDispatcher().runSync('receiveInventoryProduct', [
                userLogin: userLogin, productId: s.productId, facilityId: s.fgFacility,
                inventoryItemTypeId: 'NON_SERIAL_INV_ITEM', quantityAccepted: orderQty,
                quantityRejected: BigDecimal.ZERO, unitCost: unitCost,
                currencyUomId: CURRENCY_UOM_ID, lotId: "M2-${key}-FG", datetimeReceived: now])
        assert ServiceUtil.isSuccess(fgReceipt):
                "${s.label} 成品入库失败: ${ServiceUtil.getErrorMessage(fgReceipt)}"

        // ------------------------------------------------------------ 5. 成本
        createCostComponent('EST_STD_MAT_COST', netMaterialCost, s, workEffortId, now)
        if (!s.useRouting) {
            createCostComponent('EST_STD_LABOR_COST', laborCost, s, workEffortId, now)
        }

        // ------------------------------------------------------------ 断言
        GenericValue savedQuote = from('Quote').where(quoteId: quoteId).queryOne()
        assert savedQuote?.partyId == 'DemoCustCompany'
        GenericValue savedOrderItem = from('OrderItem').where(
                orderId: s.orderId, orderItemSeqId: '00001').queryOne()
        assert savedOrderItem.quoteId == quoteId

        GenericValue savedWorkEffort = from('WorkEffort').where(workEffortId: workEffortId).queryOne()
        assert savedWorkEffort.workEffortTypeId == 'PROD_ORDER_HEADER'
        assert savedWorkEffort.quantityToProduce.compareTo(orderQty) == 0

        GenericValue fgItem = from('InventoryItem').where(
                inventoryItemId: fgReceipt.inventoryItemId).queryOne()
        assert fgItem.quantityOnHandTotal.compareTo(orderQty) == 0
        assert fgItem.unitCost.compareTo(unitCost) == 0

        List<GenericValue> avgCosts = from('ProductAverageCost').where(
                productId: s.productId, facilityId: s.fgFacility).orderBy('-fromDate').queryList()
        assert !avgCosts.isEmpty(): "${s.label} 未生成 ProductAverageCost"
        assert avgCosts.get(0).averageCost.compareTo(unitCost) == 0

        // 成本组件：本单材料/工时组件，加上任务上由 OFBiz 生成的 ACTUAL_LABOR_COST
        List<String> costWorkEffortIds = [workEffortId]
        productionTasks.each { GenericValue task -> costWorkEffortIds.add(task.workEffortId as String) }
        List<GenericValue> costComponents = from('CostComponent').where(
                EntityCondition.makeCondition('workEffortId', EntityOperator.IN, costWorkEffortIds)).queryList()
        BigDecimal costSum = costComponents.inject(BigDecimal.ZERO) { sum, GenericValue cc ->
            sum + cc.getBigDecimal('cost')
        }
        assert costSum.compareTo(totalCost) == 0: "${s.label} 成本合计 ${costSum} != ${totalCost}"

        BigDecimal marginRate = (marketPrice - unitCost).divide(marketPrice, 4, BigDecimal.ROUND_HALF_UP)
        assert marginRate > 0G: "${s.label} 报价毛利为负: ${marginRate}"
        if (s.useRouting) {
            assert marginRate > 0.10G: "钢材样例毛利率应高于 10%，实际 ${marginRate}"
        }

        logInfo("""[M2-${key}] 报价=${quoteId}/${quoteItemSeqId} 订单=${s.orderId} 工单=${workEffortId} 原料投入=${totalInputQty}
        材料=${materialCost} 边丝/废料回收=${scrapCredit} 工时=${laborCost} 总成本=${totalCost}
        单位成本=${unitCost} 报价=${marketPrice} 毛利率=${marginRate}""")
    }

    private void createCostComponent(String costComponentTypeId, BigDecimal cost, Map<String, Object> s,
                                     String workEffortId, Timestamp fromDate) {
        getDelegator().makeValue('CostComponent', [
                costComponentId: getDelegator().getNextSeqId('CostComponent'),
                costComponentTypeId: costComponentTypeId, productId: s.productId,
                workEffortId: workEffortId, fromDate: fromDate, cost: cost,
                costUomId: s.uomId]).create()
    }
}
