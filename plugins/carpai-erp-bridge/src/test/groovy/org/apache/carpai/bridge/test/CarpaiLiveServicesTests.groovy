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
 * 直播服务关键路径回归（依赖 ext reader 中的演示数据 LIVE-ROOM-9000 / LIVE-SES-9001）。
 * 测试事务回滚，不污染演示数据；覆盖：
 * 一店一间冲突（409/40902）、小黄车幂等 upsert、开播/关播幂等、归因幂等/冲突（409/40901）与计数对账。
 */
@JunitJupiterTest
class CarpaiLiveServicesTests implements JupiterTestHelper {

    @Test
    void duplicateStoreRoomRejectedWith40902() {
        GenericValue userLogin = getUserLogin('admin')
        Map result = getDispatcher().runSync('carpaiLiveCreateRoom', [
                userLogin: userLogin, storeId: '9000'])
        assert result.code == 40902: "期望 40902，实际 ${result}"
        assert result.httpResponseStatus == 409: "期望 HTTP 409，实际 ${result}"
    }

    @Test
    void nonAdminCannotWriteStore() {
        // dispatcher 的 auth=true 校验要求 UserLogin 存在于库中（测试事务回滚，不落库）
        GenericValue nonAdmin = getDelegator().create('UserLogin', [
                userLoginId: 'ut_live_non_admin', partyId: 'DemoCustCompany', enabled: 'Y', isSystem: 'N'])
        Map result = getDispatcher().runSync('carpaiLiveCreateRoom', [
                userLogin: nonAdmin, storeId: '9000'])
        assert result.code == 40301: "非店铺主体用户应被拒绝 40301，实际 ${result}"
        assert result.httpResponseStatus == 403: "期望 HTTP 403，实际 ${result}"
    }

    @Test
    void addProductIsIdempotentUpsert() {
        GenericValue userLogin = getUserLogin('admin')
        Map result = getDispatcher().runSync('carpaiLiveAddProduct', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                productId: 'STL-001',
                livePrice: 3.50G,
                stockQuota: 10L])
        assert result.code == 0: ServiceUtil.getErrorMessage(result)
        assert result.data.liveProductId == 'LIVE-LP-9002': "已存在商品应更新原行，实际 ${result.data}"
        long count = from('CarpaiLiveProduct')
                .where('liveSessionId', 'LIVE-SES-9001', 'productId', 'STL-001').queryCount()
        assert count == 1L: "小黄车不应重复插入，实际行数 ${count}"
    }

    @Test
    void startAndEndSessionAreIdempotent() {
        GenericValue userLogin = getUserLogin('admin')
        Map start1 = getDispatcher().runSync('carpaiLiveStartSession', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001'])
        assert start1.code == 0: ServiceUtil.getErrorMessage(start1)
        assert start1.data.statusId == 'LS_LIVE'
        Map start2 = getDispatcher().runSync('carpaiLiveStartSession', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001'])
        assert start2.code == 0: ServiceUtil.getErrorMessage(start2)
        assert start2.data.statusId == 'LS_LIVE'
        GenericValue liveRoom = from('CarpaiLiveRoom').where([liveRoomId: 'LIVE-ROOM-9000']).queryOne()
        assert liveRoom.statusId == 'LR_LIVE'

        Map end1 = getDispatcher().runSync('carpaiLiveEndSession', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001'])
        assert end1.code == 0: ServiceUtil.getErrorMessage(end1)
        assert end1.data.statusId == 'LS_ENDED'
        Map end2 = getDispatcher().runSync('carpaiLiveEndSession', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001'])
        assert end2.code == 0: ServiceUtil.getErrorMessage(end2)
        assert end2.data.statusId == 'LS_ENDED'
        liveRoom = from('CarpaiLiveRoom').where([liveRoomId: 'LIVE-ROOM-9000']).queryOne()
        assert liveRoom.statusId == 'LR_READY'
    }

    @Test
    void attributionIsIdempotentConflictsAcrossSessionsAndReconciles() {
        GenericValue userLogin = getUserLogin('admin')
        // OrderHeader.externalId 列宽 20，测试单号必须 <=20 字符
        String externalId = 'ATTR' + System.currentTimeMillis().toString().substring(4)
        Map orderResult = getDispatcher().runSync('createOrderHeader', [
                userLogin: userLogin,
                orderTypeId: 'SALES_ORDER',
                productStoreId: '9000',
                salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderName: '直播归因回归订单',
                currencyUom: 'CNY',
                statusId: 'ORDER_CREATED'])
        assert ServiceUtil.isSuccess(orderResult): ServiceUtil.getErrorMessage(orderResult)
        String orderId = orderResult.orderId
        GenericValue orderHeader = from('OrderHeader').where([orderId: orderId]).queryOne()
        orderHeader.set('externalId', externalId)
        orderHeader.store()

        GenericValue before = from('CarpaiLiveProduct')
                .where('liveSessionId', 'LIVE-SES-9001', 'productId', 'CTN-001').queryOne()
        assert before != null: '演示小黄车应存在 LIVE-SES-9001/CTN-001'
        long orderCountBefore = before.getLong('orderCount') ?: 0L

        Map first = getDispatcher().runSync('carpaiLiveRecordOrderAttribution', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                channelOrderId: externalId,
                anchorType: 'ROBOT',
                items: [[productId: 'CTN-001', quantity: 2, amount: 7.00]]])
        assert first.code == 0: ServiceUtil.getErrorMessage(first)
        assert first.data.alreadyRecorded == false
        assert first.data.items.size() == 1

        Map replay = getDispatcher().runSync('carpaiLiveRecordOrderAttribution', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                channelOrderId: externalId,
                anchorType: 'ROBOT',
                items: [[productId: 'CTN-001', quantity: 2, amount: 7.00]]])
        assert replay.code == 0: ServiceUtil.getErrorMessage(replay)
        assert replay.data.alreadyRecorded == true
        GenericValue after = from('CarpaiLiveProduct')
                .where('liveSessionId', 'LIVE-SES-9001', 'productId', 'CTN-001').queryOne()
        assert after != null: '归因后应仍能查到小黄车行'
        assert ((after.getLong('orderCount') ?: 0L) == orderCountBefore + 1L): '幂等重放不得重复累加计数'

        Map newSession = getDispatcher().runSync('carpaiLiveCreateSession', [
                userLogin: userLogin, liveRoomId: 'LIVE-ROOM-9000'])
        assert newSession.code == 0: ServiceUtil.getErrorMessage(newSession)
        String otherSessionId = newSession.data.liveSessionId
        Map conflict = getDispatcher().runSync('carpaiLiveRecordOrderAttribution', [
                userLogin: userLogin,
                liveSessionId: otherSessionId,
                channelOrderId: externalId,
                anchorType: 'ROBOT'])
        assert conflict.code == 40901: "同单不同场次应为 40901，实际 ${conflict}"
        assert conflict.httpResponseStatus == 409

        Map reconciled = getDispatcher().runSync('carpaiLiveReconcileCounts', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001'])
        assert reconciled.code == 0: ServiceUtil.getErrorMessage(reconciled)
        assert (reconciled.data.attributedOrders as Integer) >= 1
        assert reconciled.data.items.any { it.productId == 'CTN-001' && (it.after.orderCount as Long) >= 1L }
    }

}
