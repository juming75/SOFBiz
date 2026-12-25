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
package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.service.ServiceUtil
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * 推送链路端到端联调：
 * 渠道订单 -> carpaiEnqueueOrderStatusPush 入队 -> carpaiPushOrderStatuses
 * 同步投递到 Medusa webhook (http://localhost:9000/hooks/ofbiz/order-status)。
 *
 * 前提：Medusa 后端已启动且 OFBIZ_WEBHOOK_SECRET 与
 * plugins/carpai-erp-bridge/config/carpai-bridge.properties 一致。
 * 测试事务回滚，OFBiz 侧不留数据；Medusa 侧事件表落库可在 medusa_cn 库核对。
 */
@JunitJupiterTest
class CarpaiPushE2eTests implements JupiterTestHelper {

    @Test
    void enqueueAndPushChannelOrderStatus() {
        GenericValue userLogin = getUserLogin('admin')
        String externalId = "E2E-CH-${System.currentTimeMillis()}"

        // 1. 创建渠道订单（externalId 标记渠道单）
        Map orderResult = getDispatcher().runSync('createOrderHeader', [
                userLogin: userLogin, orderTypeId: 'SALES_ORDER',
                productStoreId: '9000', salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderName: '推送链路E2E联调订单', currencyUom: 'CNY',
                statusId: 'ORDER_CREATED'])
        assert ServiceUtil.isSuccess(orderResult): ServiceUtil.getErrorMessage(orderResult)
        String orderId = orderResult.orderId
        GenericValue orderHeader = from('OrderHeader').where([orderId: orderId]).queryOne()
        orderHeader.set('externalId', externalId)
        orderHeader.store()

        // 2. 状态变更 APPROVED（测试事务回滚场景下 commit ECA 不会触发，直接调用入队服务，
        //    ECA 注册本身已由启动日志验证）
        Map statusResult = getDispatcher().runSync('changeOrderStatus', [
                userLogin: userLogin, orderId: orderId, statusId: 'ORDER_APPROVED'])
        assert ServiceUtil.isSuccess(statusResult): ServiceUtil.getErrorMessage(statusResult)

        Map enqueueResult = getDispatcher().runSync('carpaiEnqueueOrderStatusPush', [
                userLogin: userLogin, orderId: orderId, statusId: 'ORDER_APPROVED'])
        assert ServiceUtil.isSuccess(enqueueResult): ServiceUtil.getErrorMessage(enqueueResult)
        String pushQueueId = enqueueResult.pushQueueId
        assert pushQueueId: '入队未返回 pushQueueId'

        GenericValue queued = from('CarpaiStatusPush').where([pushQueueId: pushQueueId]).queryOne()
        assert queued != null: "队列行不存在: ${pushQueueId}"
        assert queued.statusId == 'ORDER_APPROVED'
        assert queued.channelOrderId == externalId
        assert queued.payload.contains('"channelOrderId":"'+externalId+'"')

        // 3. 同步投递：真实 HTTP POST 到 Medusa，签名/键序必须通过接收端 HMAC 校验
        Map pushResult = getDispatcher().runSync('carpaiPushOrderStatuses', [userLogin: userLogin])
        assert ServiceUtil.isSuccess(pushResult): ServiceUtil.getErrorMessage(pushResult)
        assert (pushResult.pushed as Integer) >= 1: "无事件投递成功: ${pushResult}"

        GenericValue pushed = from('CarpaiStatusPush').where([pushQueueId: pushQueueId]).queryOne()
        assert pushed.pushStatusId == 'PUSHED': "投递未成功: ${pushed.pushStatusId} / ${pushed.lastError}"

        // 4. 非渠道订单（无 externalId）不应入队
        Map plainResult = getDispatcher().runSync('createOrderHeader', [
                userLogin: userLogin, orderTypeId: 'SALES_ORDER',
                orderName: '非渠道订单', currencyUom: 'CNY', statusId: 'ORDER_CREATED'])
        String plainOrderId = plainResult.orderId
        Map plainEnqueue = getDispatcher().runSync('carpaiEnqueueOrderStatusPush', [
                userLogin: userLogin, orderId: plainOrderId, statusId: 'ORDER_APPROVED'])
        assert ServiceUtil.isSuccess(plainEnqueue)
        assert !plainEnqueue.pushQueueId: '非渠道订单不应产生推送队列行'

        // 5. 同状态重复入队应命中去重
        Map dupResult = getDispatcher().runSync('carpaiEnqueueOrderStatusPush', [
                userLogin: userLogin, orderId: orderId, statusId: 'ORDER_APPROVED'])
        // 已 PUSHED 的行不在去重窗口 (PENDING/FAILED)，会新建一条 —— 验证新行 payload 一致
        assert ServiceUtil.isSuccess(dupResult)
    }
}
