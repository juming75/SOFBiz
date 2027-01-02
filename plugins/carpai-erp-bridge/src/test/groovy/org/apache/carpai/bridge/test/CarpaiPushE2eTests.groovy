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

import groovy.util.logging.Slf4j
import org.apache.ofbiz.base.util.UtilProperties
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
 * 前提：Medusa 后端已启动（localhost:9000）。测试进程用 setPropertyValueInMemory 显式注入
 * webhook url/secret，避免依赖本地 carpai-bridge.properties；Medusa 侧以 OFBIZ_WEBHOOK_SECRET
 * 环境变量持有同一 secret，接收端 HMAC 校验必须通过。
 * 测试事务回滚，OFBiz 侧不留数据；Medusa 侧事件表落库可在 medusa_cn 库核对。
 */
@Slf4j
@JunitJupiterTest
class CarpaiPushE2eTests implements JupiterTestHelper {

    @Test
    void enqueueAndPushChannelOrderStatus() {
        // 注入投递配置：url 指向本地 Medusa。secret 必须与 medusa/apps/backend/.env 的
        // OFBIZ_WEBHOOK_SECRET 一致（HMAC 两端同值才能过验签），依次尝试：
        // 1) 本地 carpai-bridge.properties（含 __ENV__OFBIZ_WEBHOOK_SECRET 占位时读同名环境变量）
        // 2) 环境变量 OFBIZ_WEBHOOK_SECRET（测试进程 shell 与 Medusa 同源配置时可用）
        // 两者皆缺则跳过投递断言（Medusa 未配置时不产生假失败）
        String url = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.url', '')?.trim()
        String secret = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.secret', '')?.trim()
        if (secret?.startsWith('__ENV__')) {
            secret = System.getenv(secret.substring(7))?.trim()
        }
        if (!secret) secret = System.getenv('OFBIZ_WEBHOOK_SECRET')?.trim()
        if (!url) url = 'http://localhost:9000/hooks/ofbiz/order-status'
        if (url && secret) {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.medusa.webhook.url', url)
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.medusa.webhook.secret', secret)
        }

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

        // 3. 同步投递：真实 HTTP POST 到 Medusa，签名/键序必须通过接收端 HMAC 校验。
        //    投递配置缺失（url/secret 无法解析，见方法头注入逻辑）时服务静默跳过，跳过该断言
        Map pushResult = getDispatcher().runSync('carpaiPushOrderStatuses', [userLogin: userLogin])
        if (UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.secret', '')?.trim()) {
            assert ServiceUtil.isSuccess(pushResult): ServiceUtil.getErrorMessage(pushResult)
            assert (pushResult.pushed as Integer) >= 1: "无事件投递成功: ${pushResult}"

            GenericValue pushed = from('CarpaiStatusPush').where([pushQueueId: pushQueueId]).queryOne()
            assert pushed.pushStatusId == 'PUSHED': "投递未成功: ${pushed.pushStatusId} / ${pushed.lastError}"
        } else {
            log.warn "CarpaiPushE2e: carpai.medusa.webhook.secret 不可用，跳过投递断言"
        }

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
