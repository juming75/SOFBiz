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
        // 不传 livePrice：STL-001 产品价 4.2 即当前进货价基线，任意改价都会触发价格守卫（<=进货价 42236 或 >原价 40002）
        Map result = getDispatcher().runSync('carpaiLiveAddProduct', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                productId: 'STL-001',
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
        // reconcile 口径按归因订单的实际 OrderItem 重算，测试订单需带商品行（干净库下不能依赖历史冒烟订单）
        getDelegator().create('OrderItem', [
                orderId: orderId,
                orderItemSeqId: '00001',
                productId: 'CTN-001',
                itemDescription: '直播归因回归商品行',
                quantity: 2.0G,
                unitPrice: 3.50G])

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

    @Test
    void robotReplyWritesAiImplicitMetadata() {
        GenericValue userLogin = getUserLogin('admin')
        Map reply = getDispatcher().runSync('carpaiLiveRobotReply', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                content: 'CTN-001 多少钱',
                provider: 'local'])
        assert reply.code == 0: ServiceUtil.getErrorMessage(reply)
        String messageId = reply.data.replyMessageId
        GenericValue message = from('CarpaiLiveMessage').where([liveMessageId: messageId]).queryOne()
        assert message != null: '机器人回复应落库'
        assert message.getString('aiGeneratedFlag') == 'Y': "AI 隐式标识应为 Y，实际 ${message.getString('aiGeneratedFlag')}"
        assert message.getString('aiProvider') == 'local': "aiProvider 应为 local，实际 ${message.getString('aiProvider')}"
        assert message.getString('aiModel') != null: 'aiModel 应记录机器人配置模型标识或本地兜底模型'
        assert message.getLong('aiLatencyMs') != null && message.getLong('aiLatencyMs') >= 0L

        Map listed = getDispatcher().runSync('carpaiLiveListMessages', [
                userLogin: userLogin, liveSessionId: 'LIVE-SES-9001', liveMessageId: messageId, auditStatusId: 'ALL', limit: 1])
        assert listed.code == 0: ServiceUtil.getErrorMessage(listed)
        assert listed.data.items.size() == 1
        Map item = listed.data.items[0]
        assert item.aiGeneratedFlag == 'Y'
        assert item.aiProvider == 'local'
        assert item.aiModel == message.getString('aiModel')
        assert item.aiLatencyMs != null
    }

    @Test
    void messageContentMasksPersonalInfo() {
        GenericValue userLogin = getUserLogin('admin')
        String raw = '请联系 13812345678，身份证 110101199001011234'
        Map posted = getDispatcher().runSync('carpaiLivePostMessage', [
                userLogin: userLogin,
                liveSessionId: 'LIVE-SES-9001',
                roleTypeId: 'VIEWER',
                guestToken: 'ut_mask_guest_' + System.nanoTime(),
                content: raw])
        assert posted.code == 0: ServiceUtil.getErrorMessage(posted)
        String masked = posted.data.content
        assert masked.contains('138****5678'): "手机号应掩码，实际 ${masked}"
        assert masked.contains('1101**********1234'): "身份证应掩码，实际 ${masked}"
        assert !masked.contains('13812345678')
        assert !masked.contains('110101199001011234')
        GenericValue stored = from('CarpaiLiveMessage').where([liveMessageId: posted.data.liveMessageId]).queryOne()
        assert stored.getString('content') == masked: '落库内容应为掩码后的文本'
    }

    @Test
    void attachReplayAndStreamHealth() {
        GenericValue userLogin = getUserLogin('admin')
        Map created = getDispatcher().runSync('carpaiLiveCreateSession', [
                userLogin: userLogin, liveRoomId: 'LIVE-ROOM-9000'])
        assert created.code == 0: ServiceUtil.getErrorMessage(created)
        String sessionId = created.data.liveSessionId

        Map notEnded = getDispatcher().runSync('carpaiLiveAttachReplay', [
                userLogin: userLogin, liveSessionId: sessionId, recordingUrl: 'https://cdn.example.com/replay/test.mp4'])
        assert notEnded.code == 40002: "未结束场次回写应拒绝 40002，实际 ${notEnded}"

        Map ended = getDispatcher().runSync('carpaiLiveEndSession', [
                userLogin: userLogin, liveSessionId: sessionId])
        assert ended.code == 0: ServiceUtil.getErrorMessage(ended)

        String hash = 'a' * 64
        Map replay = getDispatcher().runSync('carpaiLiveAttachReplay', [
                userLogin: userLogin,
                liveSessionId: sessionId,
                recordingUrl: 'https://cdn.example.com/replay/test.mp4',
                replayContentId: 'CONTENT-UT-REPLAY',
                recordingHash: hash])
        assert replay.code == 0: ServiceUtil.getErrorMessage(replay)
        assert replay.data.recordingUrl == 'https://cdn.example.com/replay/test.mp4'
        assert replay.data.replayContentId == 'CONTENT-UT-REPLAY'
        assert replay.data.recordingStatusId == 'REC_READY'
        assert replay.data.recordingHash == hash
        assert replay.data.recordingUpdatedDate != null

        Map health = getDispatcher().runSync('carpaiLiveStreamHealth', [
                userLogin: userLogin, liveSessionId: sessionId])
        assert health.code == 0: ServiceUtil.getErrorMessage(health)
        assert health.data.healthStatusId == 'HEALTH_OK': "实际 ${health.data}"
        assert health.data.recordingStatusId == 'REC_READY'
        assert health.data.recordingUrlPresent == true
        assert health.data.replayContentIdPresent == true
        assert health.data.recordingHashPresent == true
        assert health.data.degradedFlags == []

        // 未开播场次默认 HEALTH_IDLE；若房间状态不一致（LR_LIVE）则必须 DEGRADED 并带降级标记
        Map scheduled = getDispatcher().runSync('carpaiLiveCreateSession', [
                userLogin: userLogin, liveRoomId: 'LIVE-ROOM-9000'])
        assert scheduled.code == 0: ServiceUtil.getErrorMessage(scheduled)
        String scheduledId = scheduled.data.liveSessionId
        Map idleHealth = getDispatcher().runSync('carpaiLiveStreamHealth', [
                userLogin: userLogin, liveSessionId: scheduledId])
        assert idleHealth.code == 0: ServiceUtil.getErrorMessage(idleHealth)
        assert idleHealth.data.healthStatusId == 'HEALTH_IDLE': "实际 ${idleHealth.data}"
        GenericValue room = from('CarpaiLiveRoom').where([liveRoomId: 'LIVE-ROOM-9000']).queryOne()
        room.setString('statusId', 'LR_LIVE')
        room.store()
        Map mismatchHealth = getDispatcher().runSync('carpaiLiveStreamHealth', [
                userLogin: userLogin, liveSessionId: scheduledId])
        assert mismatchHealth.code == 0: ServiceUtil.getErrorMessage(mismatchHealth)
        assert mismatchHealth.data.degradedFlags.contains('ROOM_SESSION_STATUS_MISMATCH')
        assert mismatchHealth.data.healthStatusId == 'HEALTH_DEGRADED': "实际 ${mismatchHealth.data}"
    }

}
