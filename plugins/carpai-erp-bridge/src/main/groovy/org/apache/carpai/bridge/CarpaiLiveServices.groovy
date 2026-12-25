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
package org.apache.carpai.bridge

import java.sql.Timestamp
import java.text.SimpleDateFormat

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * M14 虚拟直播第二形态服务：直播间 / 场次 / 讲解脚本 / 小黄车 / 互动消息 / 发券 / 机器人配置。
 *
 * 归属约束：直播间跟随 ProductStore，CarpaiLiveRoom.storeId 有数据库唯一索引 CARPAI_LR_STORE_UQ。
 * 创建/换绑店铺时先做服务层预查（友好 409），再用唯一索引 + 异常识别做并发兜底。
 * 订单归因（T8）：carpaiLiveRecordOrderAttribution 向 OrderAttribute 写 liveSessionId/liveRoomId/anchorType
 * 并累加小黄车计数；carpaiLiveReconcileCounts 按归因订单重算计数用于对账/补偿。
 */

final String ROOM_UNIQUE_INDEX = 'CARPAI_LR_STORE_UQ'

// ──────────────────────────────────────────────────────────────────────
// 1. 直播间
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/rooms — 直播间列表，可按 storeId/statusId 过滤 */
Map carpaiLiveListRooms() {
    try {
        Map<String, Object> cond = [:]
        if (parameters.storeId) cond.storeId = parameters.storeId
        if (parameters.statusId) cond.statusId = parameters.statusId

        List<GenericValue> rooms = EntityQuery.use(delegator).from('CarpaiLiveRoom')
                .where(cond).orderBy('-createdDate').queryList()
        return ok([items: rooms.collect { roomMap(it) }, count: rooms.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播间列表失败: ${e.message}")
    }
}

/** GET /rest/carpai/live/rooms/{liveRoomId} — 直播间详情 */
Map carpaiLiveGetRoom() {
    try {
        GenericValue room = findRoom(parameters.liveRoomId)
        if (room == null) return fail(404, 40402, "直播间不存在: ${parameters.liveRoomId}")
        return ok(roomMap(room))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播间失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/rooms — 创建直播间（一店一间）。
 * body: storeId(必填), roomName, hostType, robotConfigId, coverUrl, intro,
 *       statusId, scheduledStartDate(yyyy-MM-dd HH:mm:ss 或 ISO)
 */
Map carpaiLiveCreateRoom() {
    try {
        String storeId = parameters.storeId?.toString()?.trim()
        if (!storeId) return fail(400, 40001, "缺少 storeId")
        Map denied = checkStoreWritePermission(storeId)
        if (denied != null) return denied

        GenericValue store = EntityQuery.use(delegator).from('ProductStore').where('productStoreId', storeId).queryOne()
        if (store == null) return fail(404, 40406, "店铺不存在: ${storeId}")

        // 服务层幂等预检：同店已有房间时直接 409，并带回已有房间 ID
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiLiveRoom')
                .where('storeId', storeId).queryOne()
        if (existing != null) {
            return fail(409, 40902, "该店铺已存在直播间（一店一间）: ${existing.getString('liveRoomId')}")
        }

        String liveRoomId = parameters.liveRoomId ?: delegator.getNextSeqId('CarpaiLiveRoom')
        Map<String, Object> fields = [
                liveRoomId        : liveRoomId,
                storeId           : storeId,
                roomName          : parameters.roomName ?: (store.getString('storeName') ?: "${storeId} 直播间"),
                hostType          : parameters.hostType ?: 'ROBOT',
                robotConfigId     : parameters.robotConfigId ?: null,
                coverUrl          : parameters.coverUrl ?: null,
                intro             : parameters.intro ?: null,
                statusId          : parameters.statusId ?: 'LR_SETUP',
                scheduledStartDate: parseTs(parameters.scheduledStartDate),
                createdByUserLogin: currentUserLoginId(),
                createdDate       : UtilDateTime.nowTimestamp(),
        ]
        try {
            delegator.create('CarpaiLiveRoom', fields)
        } catch (Exception dup) {
            // 并发创建兜底：唯一索引 CARPAI_LR_STORE_UQ 冲突
            if (isUniqueViolation(dup, ROOM_UNIQUE_INDEX)) {
                GenericValue winner = EntityQuery.use(delegator).from('CarpaiLiveRoom')
                        .where('storeId', storeId).queryOne()
                Map payload = [existingLiveRoomId: winner?.getString('liveRoomId')]
                return fail(409, 40902, "该店铺已存在直播间（一店一间）") + [data: payload]
            }
            throw dup
        }

        Debug.logInfo("创建直播间 ${liveRoomId} store=${storeId}", 'CarpaiLiveServices')
        return ok(roomMap(EntityQuery.use(delegator).from('CarpaiLiveRoom').where('liveRoomId', liveRoomId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "创建直播间失败: ${e.message}")
    }
}

/** PATCH /rest/carpai/live/rooms/{liveRoomId} — 更新直播间；允许换绑 storeId，但仍受唯一约束 */
Map carpaiLiveUpdateRoom() {
    try {
        GenericValue room = findRoom(parameters.liveRoomId)
        if (room == null) return fail(404, 40402, "直播间不存在: ${parameters.liveRoomId}")
        Map denied = checkStoreWritePermission(room.getString('storeId'))
        if (denied != null) return denied

        String newStoreId = parameters.storeId?.toString()?.trim()
        if (newStoreId && newStoreId != room.getString('storeId')) {
            Map deniedTarget = checkStoreWritePermission(newStoreId)
            if (deniedTarget != null) return deniedTarget
            GenericValue another = EntityQuery.use(delegator).from('CarpaiLiveRoom')
                    .where('storeId', newStoreId).queryOne()
            if (another != null) {
                return fail(409, 40902, "目标店铺已存在直播间: ${another.getString('liveRoomId')}")
            }
            room.setString('storeId', newStoreId)
        }
        copyIfPresent(room, parameters, ['roomName', 'hostType', 'robotConfigId', 'coverUrl', 'intro', 'statusId'])
        setDateIfPresent(room, parameters, 'scheduledStartDate')
        setDateIfPresent(room, parameters, 'actualStartDate')
        setDateIfPresent(room, parameters, 'actualEndDate')

        try {
            room.store()
        } catch (Exception dup) {
            if (isUniqueViolation(dup, ROOM_UNIQUE_INDEX)) {
                return fail(409, 40902, "目标店铺已存在直播间（一店一间）")
            }
            throw dup
        }
        return ok(roomMap(room))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "更新直播间失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 2. 直播场次与开播/关播
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/rooms/{liveRoomId}/sessions */
Map carpaiLiveListSessions() {
    try {
        if (!parameters.liveRoomId) return fail(400, 40001, "缺少 liveRoomId")
        Map<String, Object> cond = [liveRoomId: parameters.liveRoomId]
        if (parameters.statusId) cond.statusId = parameters.statusId
        List<GenericValue> sessions = EntityQuery.use(delegator).from('CarpaiLiveSession')
                .where(cond).orderBy('scheduledStartDate').queryList()
        return ok([items: sessions.collect { sessionMap(it) }, count: sessions.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播场次失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/sessions — 为直播间创建场次 */
Map carpaiLiveCreateSession() {
    try {
        String liveRoomId = parameters.liveRoomId
        GenericValue room = findRoom(liveRoomId)
        if (room == null) return fail(404, 40402, "直播间不存在: ${liveRoomId}")
        Map denied = checkStoreWritePermission(room.getString('storeId'))
        if (denied != null) return denied

        String liveSessionId = parameters.liveSessionId ?: delegator.getNextSeqId('CarpaiLiveSession')
        long seq = EntityQuery.use(delegator).from('CarpaiLiveSession').where('liveRoomId', liveRoomId).count() + 1L

        Map<String, Object> fields = [
                liveSessionId     : liveSessionId,
                liveRoomId        : liveRoomId,
                storeId           : room.getString('storeId'),
                sessionSeq        : parameters.sessionSeq ?: seq,
                statusId          : parameters.statusId ?: 'LS_SCHEDULED',
                scheduledStartDate: parseTs(parameters.scheduledStartDate) ?: UtilDateTime.nowTimestamp(),
                actualStartDate   : parseTs(parameters.actualStartDate),
                actualEndDate     : parseTs(parameters.actualEndDate),
                peakViewerCount   : parameters.peakViewerCount ?: 0L,
                totalViewCount    : parameters.totalViewCount ?: 0L,
                likeCount         : parameters.likeCount ?: 0L,
                recordingUrl      : parameters.recordingUrl ?: null,
                replayContentId   : parameters.replayContentId ?: null,
                createdDate       : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveSession', fields)
        return ok(sessionMap(EntityQuery.use(delegator).from('CarpaiLiveSession').where('liveSessionId', liveSessionId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "创建直播场次失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/sessions/{liveSessionId}/start — 开播：场次与房间同时进入 LIVE */
Map carpaiLiveStartSession() {
    try {
        GenericValue session = findSession(parameters.liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${parameters.liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        Timestamp now = UtilDateTime.nowTimestamp()
        if (!'LS_LIVE'.equals(session.getString('statusId'))) {
            session.setString('statusId', 'LS_LIVE')
            if (session.getTimestamp('actualStartDate') == null) session.set('actualStartDate', now)
            session.store()
        }
        GenericValue room = findRoom(session.getString('liveRoomId'))
        if (room != null && !'LR_LIVE'.equals(room.getString('statusId'))) {
            room.setString('statusId', 'LR_LIVE')
            if (room.getTimestamp('actualStartDate') == null) room.set('actualStartDate', now)
            room.store()
        }
        return ok(sessionMap(session))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "开播失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/sessions/{liveSessionId}/end — 关播：场次 ENDED，房间回到 READY */
Map carpaiLiveEndSession() {
    try {
        GenericValue session = findSession(parameters.liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${parameters.liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        Timestamp now = UtilDateTime.nowTimestamp()
        session.setString('statusId', 'LS_ENDED')
        if (session.getTimestamp('actualEndDate') == null) session.set('actualEndDate', now)
        session.store()

        GenericValue room = findRoom(session.getString('liveRoomId'))
        if (room != null) {
            room.setString('statusId', 'LR_READY')
            if (room.getTimestamp('actualEndDate') == null) room.set('actualEndDate', now)
            room.store()
        }
        return ok(sessionMap(session))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "关播失败: ${e.message}")
    }
}

/** GET /rest/carpai/live/sessions/{liveSessionId}/state — 直播间聚合状态（首屏一次拉齐） */
Map carpaiLiveSessionState() {
    try {
        GenericValue session = findSession(parameters.liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${parameters.liveSessionId}")

        String sessionId = session.getString('liveSessionId')
        GenericValue room = findRoom(session.getString('liveRoomId'))
        GenericValue robotConfig = null
        if (room?.getString('robotConfigId')) {
            robotConfig = EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
                    .where('robotConfigId', room.getString('robotConfigId')).queryOne()
        }

        List<GenericValue> cues = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('liveSessionId', sessionId).orderBy('cueSeq').queryList()
        List<GenericValue> products = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', sessionId).orderBy('displaySeq').queryList()
        List<GenericValue> messages = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', sessionId, 'auditStatusId', 'MSG_VISIBLE')
                .orderBy('createdDate').queryList()

        Map<String, Object> data = [
                session     : sessionMap(session),
                room        : room != null ? roomMap(room) : null,
                robotConfig : robotConfig != null ? robotConfigMap(robotConfig) : null,
                cues        : cues.collect { cueMap(it) },
                products    : products.collect { liveProductMap(it) },
                messages    : messages.take(100).collect { messageMap(it) },
                messageCount: messages.size(),
        ]
        return ok(data)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播状态失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3. 讲解脚本 cue
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/cues */
Map carpaiLiveListCues() {
    try {
        if (!parameters.liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        List<GenericValue> cues = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('liveSessionId', parameters.liveSessionId).orderBy('cueSeq').queryList()
        return ok([items: cues.collect { cueMap(it) }, count: cues.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询讲解脚本失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/sessions/{liveSessionId}/cues — 新增 cue；cueSeq 缺省追加到末尾 */
Map carpaiLiveCreateCue() {
    try {
        String liveSessionId = parameters.liveSessionId
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        String cueType = parameters.cueType
        if (!cueType) return fail(400, 40001, "缺少 cueType")
        if ('PRODUCT_CARD'.equals(cueType) && !parameters.productId) {
            return fail(400, 40002, "PRODUCT_CARD 类型 cue 必须提供 productId")
        }

        String scriptCueId = parameters.scriptCueId ?: delegator.getNextSeqId('CarpaiLiveScript')
        long cueSeq = parameters.cueSeq != null ? Long.parseLong(parameters.cueSeq.toString())
                : (EntityQuery.use(delegator).from('CarpaiLiveScript').where('liveSessionId', liveSessionId).count() + 1L)

        Map<String, Object> fields = [
                scriptCueId     : scriptCueId,
                liveSessionId   : liveSessionId,
                cueSeq          : cueSeq,
                cueType         : cueType,
                productId       : parameters.productId ?: null,
                productPromoId  : parameters.productPromoId ?: null,
                cueText         : parameters.cueText ?: null,
                actionPayload   : parameters.actionPayload ?: null,
                triggerOffsetSec: parseIntOrNull(parameters.triggerOffsetSec),
                durationSec     : parseIntOrNull(parameters.durationSec),
                cueStatusId     : parameters.cueStatusId ?: 'CUE_DRAFT',
                createdDate     : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveScript', fields)
        return ok(cueMap(EntityQuery.use(delegator).from('CarpaiLiveScript').where('scriptCueId', scriptCueId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "新增讲解 cue 失败: ${e.message}")
    }
}

/** PATCH /rest/carpai/live/cues/{scriptCueId} */
Map carpaiLiveUpdateCue() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        GenericValue cueSession = findSession(cue.getString('liveSessionId'))
        if (cueSession == null) return fail(404, 40403, "直播场次不存在: ${cue.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(cueSession.getString('storeId'))
        if (denied != null) return denied

        copyIfPresent(cue, parameters, ['cueType', 'productId', 'productPromoId', 'cueText', 'actionPayload', 'cueStatusId'])
        ['cueSeq', 'triggerOffsetSec', 'durationSec'].each { key ->
            if (parameters.containsKey(key) && parameters[key] != null) cue.set(key, Long.parseLong(parameters[key].toString()))
        }
        cue.store()
        return ok(cueMap(cue))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "更新讲解 cue 失败: ${e.message}")
    }
}

/** DELETE /rest/carpai/live/cues/{scriptCueId} */
Map carpaiLiveDeleteCue() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        GenericValue cueSession = findSession(cue.getString('liveSessionId'))
        if (cueSession == null) return fail(404, 40403, "直播场次不存在: ${cue.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(cueSession.getString('storeId'))
        if (denied != null) return denied
        cue.remove()
        return ok([deleted: parameters.scriptCueId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "删除讲解 cue 失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4. 小黄车商品
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/products */
Map carpaiLiveListProducts() {
    try {
        if (!parameters.liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        List<GenericValue> items = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', parameters.liveSessionId).orderBy('displaySeq').queryList()
        return ok([items: items.collect { liveProductMap(it) }, count: items.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询小黄车失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/products — 加入小黄车（幂等）。
 * (liveSessionId, productId) 唯一：已存在则更新讲解价/顺序并重新上架，不重复插入。
 */
Map carpaiLiveAddProduct() {
    try {
        String liveSessionId = parameters.liveSessionId
        String productId = parameters.productId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        if (!productId) return fail(400, 40001, "缺少 productId")

        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied
        GenericValue product = EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()
        if (product == null) return fail(404, 40401, "商品不存在: ${productId}")

        BigDecimal livePrice = parameters.livePrice != null ? new BigDecimal(parameters.livePrice.toString()) : null
        Long stockQuota = parameters.stockQuota != null ? Long.parseLong(parameters.stockQuota.toString()) : null

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
        if (existing != null) {
            if (livePrice != null) existing.set('livePrice', livePrice)
            if (parameters.containsKey('currencyUomId')) existing.setString('currencyUomId', parameters.currencyUomId)
            if (stockQuota != null) existing.set('stockQuota', stockQuota)
            if (parameters.displaySeq != null) existing.set('displaySeq', Integer.parseInt(parameters.displaySeq.toString()))
            existing.setString('lpStatusId', parameters.lpStatusId ?: 'LP_PENDING')
            existing.store()
            return ok(liveProductMap(existing))
        }

        String liveProductId = parameters.liveProductId ?: delegator.getNextSeqId('CarpaiLiveProduct')
        long displaySeq = parameters.displaySeq != null ? Long.parseLong(parameters.displaySeq.toString())
                : (EntityQuery.use(delegator).from('CarpaiLiveProduct').where('liveSessionId', liveSessionId).count() + 1L)

        Map<String, Object> fields = [
                liveProductId: liveProductId,
                liveSessionId: liveSessionId,
                productId    : productId,
                displaySeq   : (int) displaySeq,
                livePrice    : livePrice,
                currencyUomId: parameters.currencyUomId ?: 'CNY',
                stockQuota   : stockQuota,
                stockSold    : 0L,
                clickCount   : 0L,
                orderCount   : 0L,
                gmvAmount    : BigDecimal.ZERO,
                lpStatusId   : parameters.lpStatusId ?: 'LP_PENDING',
                createdDate  : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveProduct', fields)
        return ok(liveProductMap(EntityQuery.use(delegator).from('CarpaiLiveProduct').where('liveProductId', liveProductId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "加入小黄车失败: ${e.message}")
    }
}

/** PATCH /rest/carpai/live/products/{liveProductId} — 更新讲解价/排序/状态/配额 */
Map carpaiLiveUpdateProduct() {
    try {
        GenericValue item = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveProductId', parameters.liveProductId).queryOne()
        if (item == null) return fail(404, 40405, "小黄车商品不存在: ${parameters.liveProductId}")
        GenericValue itemSession = findSession(item.getString('liveSessionId'))
        if (itemSession == null) return fail(404, 40403, "直播场次不存在: ${item.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(itemSession.getString('storeId'))
        if (denied != null) return denied

        copyIfPresent(item, parameters, ['currencyUomId', 'lpStatusId'])
        if (parameters.livePrice != null) item.set('livePrice', new BigDecimal(parameters.livePrice.toString()))
        if (parameters.displaySeq != null) item.set('displaySeq', Integer.parseInt(parameters.displaySeq.toString()))
        if (parameters.stockQuota != null) item.set('stockQuota', Long.parseLong(parameters.stockQuota.toString()))
        item.store()
        return ok(liveProductMap(item))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "更新小黄车商品失败: ${e.message}")
    }
}

/** DELETE /rest/carpai/live/products/{liveProductId} — 移出小黄车（订单归因保留在 OrderAttribute） */
Map carpaiLiveRemoveProduct() {
    try {
        GenericValue item = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveProductId', parameters.liveProductId).queryOne()
        if (item == null) return fail(404, 40405, "小黄车商品不存在: ${parameters.liveProductId}")
        GenericValue itemSession = findSession(item.getString('liveSessionId'))
        if (itemSession == null) return fail(404, 40403, "直播场次不存在: ${item.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(itemSession.getString('storeId'))
        if (denied != null) return denied
        item.remove()
        return ok([deleted: parameters.liveProductId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "移出小黄车失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/products/{liveProductId}/click — 商品卡点击计数 +1 */
Map carpaiLiveProductClick() {
    try {
        GenericValue item = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveProductId', parameters.liveProductId).queryOne()
        if (item == null) return fail(404, 40405, "小黄车商品不存在: ${parameters.liveProductId}")
        long clicks = (item.getLong('clickCount') ?: 0L) + 1L
        item.set('clickCount', clicks)
        item.store()
        return ok([liveProductId: item.getString('liveProductId'), clickCount: clicks])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "点击计数失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 5. 互动消息（弹幕 / 机器人回复 / 系统事件）
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/messages?auditStatusId=MSG_VISIBLE&limit=100 */
Map carpaiLiveListMessages() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")

        String auditStatusId = parameters.auditStatusId ?: 'MSG_VISIBLE'
        Map<String, Object> cond = [liveSessionId: liveSessionId]
        if (!'ALL'.equalsIgnoreCase(auditStatusId)) cond.auditStatusId = auditStatusId

        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        List<GenericValue> messages = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where(cond).orderBy('createdDate').queryList()
        return ok([items: messages.takeRight(limit).collect { messageMap(it) }, count: Math.min(messages.size(), limit)])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播消息失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/messages — 发送消息。
 * body: content(必填), msgType(默认 TEXT), roleTypeId(默认 VIEWER), productId,
 *       partyId(未登录时), guestToken, auditStatusId(默认 MSG_VISIBLE)
 * 注意：机器人自动应答由 Agent/编排层调用本服务并传 roleTypeId=ROBOT，本服务不内置大模型。
 */
Map carpaiLivePostMessage() {
    try {
        String liveSessionId = parameters.liveSessionId
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")

        String content = parameters.content?.toString()
        if (!content?.trim()) return fail(400, 40001, "缺少 content")

        String messageId = parameters.liveMessageId ?: delegator.getNextSeqId('CarpaiLiveMessage')
        String partyId = currentUserLoginId() ?: parameters.partyId ?: null
        Map<String, Object> fields = [
                liveMessageId: messageId,
                liveSessionId: liveSessionId,
                liveRoomId   : session.getString('liveRoomId'),
                partyId      : partyId,
                guestToken   : (partyId == null ? (parameters.guestToken ?: null) : null),
                roleTypeId   : parameters.roleTypeId ?: 'VIEWER',
                msgType      : parameters.msgType ?: 'TEXT',
                content      : content,
                productId    : parameters.productId ?: null,
                auditStatusId: parameters.auditStatusId ?: 'MSG_VISIBLE',
                filteredFlag : parameters.filteredFlag ?: 'N',
                createdDate  : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveMessage', fields)
        return ok(messageMap(EntityQuery.use(delegator).from('CarpaiLiveMessage').where('liveMessageId', messageId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "发送直播消息失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 6. 直播券发放记录
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/coupons */
Map carpaiLiveListCouponGrants() {
    try {
        if (!parameters.liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        List<GenericValue> grants = EntityQuery.use(delegator).from('CarpaiLiveCouponGrant')
                .where('liveSessionId', parameters.liveSessionId).orderBy('-grantedDate').queryList()
        return ok([items: grants.collect { couponGrantMap(it) }, count: grants.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播券失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/sessions/{liveSessionId}/coupons — 发券留痕 */
Map carpaiLiveGrantCoupon() {
    try {
        String liveSessionId = parameters.liveSessionId
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied
        if (!parameters.productPromoId && !parameters.couponCode) {
            return fail(400, 40001, "productPromoId 与 couponCode 至少提供一个")
        }

        String couponGrantId = parameters.couponGrantId ?: delegator.getNextSeqId('CarpaiLiveCouponGrant')
        Map<String, Object> fields = [
                couponGrantId: couponGrantId,
                liveSessionId: liveSessionId,
                liveRoomId   : session.getString('liveRoomId'),
                productPromoId: parameters.productPromoId ?: null,
                couponCode   : parameters.couponCode ?: null,
                partyId      : parameters.partyId ?: null,
                liveMessageId: parameters.liveMessageId ?: null,
                grantStatusId: 'CG_GRANTED',
                grantedDate  : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveCouponGrant', fields)
        return ok(couponGrantMap(EntityQuery.use(delegator).from('CarpaiLiveCouponGrant').where('couponGrantId', couponGrantId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播发券失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 7. 虚拟机器人配置
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/robot-configs?storeId= */
Map carpaiLiveListRobotConfigs() {
    try {
        Map<String, Object> cond = [:]
        if (parameters.storeId) cond.storeId = parameters.storeId
        List<GenericValue> configs = EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
                .where(cond).orderBy('-createdDate').queryList()
        return ok([items: configs.collect { robotConfigMap(it) }, count: configs.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询机器人配置失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/robot-configs — 新增机器人/数字人配置（一店可多版） */
Map carpaiLiveCreateRobotConfig() {
    try {
        String storeId = parameters.storeId
        if (!storeId) return fail(400, 40001, "缺少 storeId")
        Map denied = checkStoreWritePermission(storeId)
        if (denied != null) return denied
        if (!parameters.configName) return fail(400, 40001, "缺少 configName")

        String robotConfigId = parameters.robotConfigId ?: delegator.getNextSeqId('CarpaiLiveRobotConfig')
        Map<String, Object> fields = [
                robotConfigId : robotConfigId,
                storeId       : storeId,
                configName    : parameters.configName,
                agentId       : parameters.agentId ?: null,
                agentEndpoint : parameters.agentEndpoint ?: null,
                modelName     : parameters.modelName ?: null,
                promptTemplate: parameters.promptTemplate ?: null,
                knowledgeScope: parameters.knowledgeScope ?: null,
                voiceId       : parameters.voiceId ?: null,
                avatarUrl     : parameters.avatarUrl ?: null,
                localeId      : parameters.localeId ?: 'zh-CN',
                moderationWords: parameters.moderationWords ?: null,
                aiLabelText   : parameters.aiLabelText ?: '本直播间由 AI 虚拟主播提供讲解',
                enabled       : parameters.enabled ?: 'Y',
                createdDate   : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveRobotConfig', fields)
        return ok(robotConfigMap(EntityQuery.use(delegator).from('CarpaiLiveRobotConfig').where('robotConfigId', robotConfigId).queryOne()), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "创建机器人配置失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 8. 订单归因与计数校准（T8）
// ──────────────────────────────────────────────────────────────────────

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/attribution — 记录直播订单归因并累加小黄车计数。
 *
 * 入参：orderId（OFBiz 订单号）或 channelOrderId（渠道订单号，按 OrderHeader.externalId 解析）二选一，
 *       liveRoomId（缺省取场次所属房间）、anchorType（ROBOT/HUMAN/HYBRID，默认 ROBOT）、
 *       items（[{productId, quantity, amount}]，缺省取订单实际 OrderItem 行）。
 * 归因落 OrderAttribute：LIVE_SESSION_ID / LIVE_ROOM_ID / LIVE_ANCHOR_TYPE。
 * 幂等：订单已有 LIVE_SESSION_ID 且与本次一致 → alreadyRecorded=true，不重复累加计数；
 *       同一订单归属到其它场次 → 409/40901；商品不在本场小黄车 → 记 warning 并跳过计数（不阻断）。
 */
Map carpaiLiveRecordOrderAttribution() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        String orderIdParam = parameters.orderId
        String channelOrderId = parameters.channelOrderId
        if (!orderIdParam && !channelOrderId) return fail(400, 40001, '缺少 orderId 或 channelOrderId')

        GenericValue order = orderIdParam
                ? EntityQuery.use(delegator).from('OrderHeader').where('orderId', orderIdParam).queryOne()
                : EntityQuery.use(delegator).from('OrderHeader').where('externalId', channelOrderId).queryFirst()
        if (order == null) return fail(404, 40401, "订单不存在: ${orderIdParam ?: channelOrderId}")
        String orderId = order.getString('orderId')

        String anchorType = (parameters.anchorType ?: 'ROBOT').toString().toUpperCase()
        if (!(anchorType in ['ROBOT', 'HUMAN', 'HYBRID'])) {
            return fail(400, 40002, "anchorType 非法: ${anchorType}")
        }
        String liveRoomId = parameters.liveRoomId ?: session.getString('liveRoomId')

        GenericValue existingAttr = EntityQuery.use(delegator).from('OrderAttribute')
                .where('orderId', orderId, 'attrName', 'LIVE_SESSION_ID').queryOne()
        if (existingAttr != null) {
            String existingSessionId = existingAttr.getString('attrValue')
            if (liveSessionId != existingSessionId) {
                return fail(409, 40901, "订单 ${orderId} 已归属直播场次 ${existingSessionId}，不能重复归属到 ${liveSessionId}")
            }
            return ok([
                    orderId        : orderId,
                    channelOrderId : order.getString('externalId'),
                    liveSessionId  : liveSessionId,
                    liveRoomId     : liveAttrValue(orderId, 'LIVE_ROOM_ID') ?: liveRoomId,
                    anchorType     : liveAttrValue(orderId, 'LIVE_ANCHOR_TYPE') ?: anchorType,
                    alreadyRecorded: true,
                    items          : [],
                    warnings       : []
            ])
        }

        writeOrderAttr(orderId, 'LIVE_SESSION_ID', liveSessionId, 'CarpAI live session attribution')
        writeOrderAttr(orderId, 'LIVE_ROOM_ID', liveRoomId, 'CarpAI live room attribution')
        writeOrderAttr(orderId, 'LIVE_ANCHOR_TYPE', anchorType, 'CarpAI live anchor type')

        // 归因明细：优先取调用方传入（渠道侧快照），否则按订单实际商品行汇总
        Map<String, BigDecimal> qtyByProduct = [:]
        Map<String, BigDecimal> amountByProduct = [:]
        if (parameters.items instanceof Collection) {
            ((Collection) parameters.items).each { Object raw ->
                if (!(raw instanceof Map)) return
                Map line = (Map) raw
                String productId = line.get('productId')?.toString()
                if (!productId) return
                BigDecimal qty = line.get('quantity') != null ? new BigDecimal(line.get('quantity').toString()) : BigDecimal.ONE
                BigDecimal amount = line.get('amount') != null ? new BigDecimal(line.get('amount').toString()) : BigDecimal.ZERO
                qtyByProduct[productId] = (qtyByProduct[productId] ?: BigDecimal.ZERO).add(qty)
                amountByProduct[productId] = (amountByProduct[productId] ?: BigDecimal.ZERO).add(amount)
            }
        } else {
            List<GenericValue> orderItems = EntityQuery.use(delegator).from('OrderItem')
                    .where('orderId', orderId).orderBy('orderItemSeqId').queryList()
            orderItems.each { GenericValue item ->
                String productId = item.getString('productId')
                if (!productId) return // 运费/税等非商品行
                BigDecimal qty = item.getBigDecimal('quantity') ?: BigDecimal.ONE
                BigDecimal price = item.getBigDecimal('unitPrice') ?: BigDecimal.ZERO
                qtyByProduct[productId] = (qtyByProduct[productId] ?: BigDecimal.ZERO).add(qty)
                amountByProduct[productId] = (amountByProduct[productId] ?: BigDecimal.ZERO).add(price.multiply(qty))
            }
        }

        List<Map> updatedItems = []
        List<String> warnings = []
        qtyByProduct.keySet().each { String productId ->
            GenericValue liveProduct = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                    .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
            if (liveProduct == null) {
                warnings.add("商品 ${productId} 不在本场直播小黄车，已跳过归因计数")
                return
            }
            BigDecimal qty = qtyByProduct[productId] ?: BigDecimal.ZERO
            BigDecimal amount = amountByProduct[productId] ?: BigDecimal.ZERO
            long orderCount = (liveProduct.getLong('orderCount') ?: 0L) + 1L
            long stockSold = (liveProduct.getLong('stockSold') ?: 0L) + qty.longValue()
            BigDecimal gmv = (liveProduct.getBigDecimal('gmvAmount') ?: BigDecimal.ZERO).add(amount)
            liveProduct.set('orderCount', orderCount)
            liveProduct.set('stockSold', stockSold)
            liveProduct.set('gmvAmount', gmv)
            liveProduct.store()
            updatedItems.add([
                    liveProductId: liveProduct.getString('liveProductId'),
                    productId    : productId,
                    quantity     : qty,
                    amount       : amount,
                    orderCount   : orderCount,
                    stockSold    : stockSold,
                    gmvAmount    : gmv
            ])
        }

        return ok([
                orderId        : orderId,
                channelOrderId : order.getString('externalId'),
                liveSessionId  : liveSessionId,
                liveRoomId     : liveRoomId,
                anchorType     : anchorType,
                alreadyRecorded: false,
                items          : updatedItems,
                warnings       : warnings
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "记录直播订单归因失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/reconcile — 按归因订单重算小黄车计数（对账/补偿）。
 *
 * 口径：仅统计带 LIVE_SESSION_ID 归因的订单的实际商品行；
 *       orderCount = 含该商品的归因订单数（一单多行只计 1）；
 *       stockSold  = 商品数量合计；gmvAmount = quantity × unitPrice 合计。
 */
Map carpaiLiveReconcileCounts() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        List<GenericValue> attrs = EntityQuery.use(delegator).from('OrderAttribute')
                .where('attrName', 'LIVE_SESSION_ID', 'attrValue', liveSessionId).queryList()
        Set<String> orderIds = new LinkedHashSet<String>()
        attrs.each { orderIds.add(it.getString('orderId')) }

        Map<String, Map<String, Object>> agg = [:]
        orderIds.each { String orderId ->
            Set<String> productsInOrder = new LinkedHashSet<String>()
            List<GenericValue> items = EntityQuery.use(delegator).from('OrderItem')
                    .where('orderId', orderId).queryList()
            items.each { GenericValue item ->
                String productId = item.getString('productId')
                if (!productId) return
                BigDecimal qty = item.getBigDecimal('quantity') ?: BigDecimal.ONE
                BigDecimal price = item.getBigDecimal('unitPrice') ?: BigDecimal.ZERO
                Map<String, Object> bucket = agg.get(productId)
                if (bucket == null) {
                    bucket = [orderCount: 0L, stockSold: 0L, gmvAmount: BigDecimal.ZERO]
                    agg.put(productId, bucket)
                }
                bucket.stockSold = (bucket.stockSold as long) + qty.longValue()
                bucket.gmvAmount = (bucket.gmvAmount as BigDecimal).add(price.multiply(qty))
                productsInOrder.add(productId)
            }
            productsInOrder.each { String productId ->
                Map<String, Object> bucket = agg.get(productId)
                bucket.orderCount = (bucket.orderCount as long) + 1L
            }
        }

        List<Map> resultItems = []
        List<GenericValue> liveProducts = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', liveSessionId).orderBy('displaySeq').queryList()
        liveProducts.each { GenericValue lp ->
            String productId = lp.getString('productId')
            Map<String, Object> bucket = agg.get(productId)
            long newOrderCount = bucket != null ? (bucket.orderCount as long) : 0L
            long newStockSold = bucket != null ? (bucket.stockSold as long) : 0L
            BigDecimal newGmv = bucket != null ? (bucket.gmvAmount as BigDecimal) : BigDecimal.ZERO
            Map before = [
                    orderCount: lp.getLong('orderCount') ?: 0L,
                    stockSold : lp.getLong('stockSold') ?: 0L,
                    gmvAmount : lp.getBigDecimal('gmvAmount') ?: BigDecimal.ZERO
            ]
            lp.set('orderCount', newOrderCount)
            lp.set('stockSold', newStockSold)
            lp.set('gmvAmount', newGmv)
            lp.store()
            resultItems.add([
                    liveProductId: lp.getString('liveProductId'),
                    productId    : productId,
                    before       : before,
                    after        : [orderCount: newOrderCount, stockSold: newStockSold, gmvAmount: newGmv]
            ])
        }
        return ok([
                liveSessionId   : liveSessionId,
                attributedOrders: orderIds.size(),
                items           : resultItems,
                reconciledAt    : ts(UtilDateTime.nowTimestamp())
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播计数校准失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 内部辅助
// ──────────────────────────────────────────────────────────────────────

private void writeOrderAttr(String orderId, String attrName, String attrValue, String description) {
    delegator.makeValue('OrderAttribute', [
            orderId        : orderId,
            attrName       : attrName,
            attrValue      : attrValue,
            attrDescription: description
    ]).create()
}

private String liveAttrValue(String orderId, String attrName) {
    GenericValue attr = EntityQuery.use(delegator).from('OrderAttribute')
            .where('orderId', orderId, 'attrName', attrName).queryOne()
    return attr != null ? attr.getString('attrValue') : null
}

private GenericValue findRoom(String liveRoomId) {
    if (!liveRoomId) return null
    return EntityQuery.use(delegator).from('CarpaiLiveRoom').where('liveRoomId', liveRoomId).queryOne()
}

private GenericValue findSession(String liveSessionId) {
    if (!liveSessionId) return null
    return EntityQuery.use(delegator).from('CarpaiLiveSession').where('liveSessionId', liveSessionId).queryOne()
}

private String currentUserLoginId() {
    try {
        if (binding.hasVariable('userLogin')) {
            Object ul = binding.getVariable('userLogin')
            if (ul instanceof GenericValue) return ul.getString('userLoginId')
        }
    } catch (Exception ignored) {
        // 未登录上下文按匿名处理
    }
    return null
}

/**
 * NFR-2 写操作权限校验点：admin 或与 ProductStore.payToPartyId 同主体的登录用户才可写入。
 * 返回 null 表示通过；否则返回统一失败 Map（401/403）。
 */
private Map checkStoreWritePermission(String storeId) {
    try {
        if (binding.hasVariable('userLogin') && binding.getVariable('userLogin') != null) {
            Object ul = binding.getVariable('userLogin')
            if (ul instanceof GenericValue) {
                if ('admin'.equals(ul.getString('userLoginId'))) return null
                String partyId = ul.getString('partyId')
                if (partyId) {
                    GenericValue store = EntityQuery.use(delegator).from('ProductStore')
                            .where('productStoreId', storeId).queryOne()
                    if (store != null && partyId == store.getString('payToPartyId')) return null
                }
            }
        }
    } catch (Exception ignored) {
        // 权限查询异常按拒绝处理
    }
    if (!binding.hasVariable('userLogin') || binding.getVariable('userLogin') == null) {
        return fail(401, 40104, '未登录，禁止直播写操作')
    }
    return fail(403, 40301, "无权操作该店铺直播间: ${storeId}")
}

/** 仅复制调用方显式传入的允许字段（区分“未传”和“传空”，支持清空） */
private void copyIfPresent(GenericValue target, Map source, List<String> allowed) {
    allowed.each { key ->
        if (source.containsKey(key)) target.setString(key, source[key] == null ? null : source[key].toString())
    }
}

private void setDateIfPresent(GenericValue target, Map source, String key) {
    if (source.containsKey(key)) target.set(key, parseTs(source[key]))
}

private Integer parseIntOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) return null
    return Integer.parseInt(value.toString().trim())
}

/** 兼容 "2026-01-15 10:00:00"、ISO-8601 与时间戳毫秒 */
private Timestamp parseTs(Object value) {
    if (value == null) return null
    if (value instanceof Timestamp) return (Timestamp) value
    String text = value.toString().trim()
    if (!text) return null
    if (text.isLong()) return new Timestamp(Long.parseLong(text))
    try {
        return new SimpleDateFormat('yyyy-MM-dd HH:mm:ss').parse(text)
    } catch (Exception ignored) {
        try {
            return Timestamp.from(java.time.OffsetDateTime.parse(text).toInstant())
        } catch (Exception ignored2) {
            try {
                return Timestamp.valueOf(text.replace('T', ' ').length() > 19
                        ? text.replace('T', ' ').substring(0, 19) : text.replace('T', ' '))
            } catch (Exception ignored3) {
                Debug.logWarning("无法解析时间参数: ${text}", 'CarpaiLiveServices')
                return null
            }
        }
    }
}

/** 遍历异常链识别唯一约束/重复键冲突（PostgreSQL 23505 / MySQL 1062 / H2 等） */
private boolean isUniqueViolation(Throwable throwable, String indexName) {
    Throwable cursor = throwable
    while (cursor != null) {
        if (cursor instanceof java.sql.SQLException) {
            String state = ((java.sql.SQLException) cursor).getSQLState()
            if (state != null && state.startsWith('23')) return true
            int code = ((java.sql.SQLException) cursor).getErrorCode()
            if (code == 1062 || code == 23505 || code == 30000) return true
        }
        String msg = cursor.getMessage() ?: ''
        if (msg.contains('duplicate key') || msg.contains('Duplicate entry')
                || msg.contains('unique constraint') || msg.contains('Unique index or primary key violation')
                || (indexName && msg.contains(indexName))) {
            return true
        }
        cursor = cursor.getCause()
    }
    return false
}

private static String ts(Timestamp t) {
    return t != null ? new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX").format(t) : null
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

private Map roomMap(GenericValue r) {
    if (r == null) return null
    return [
            liveRoomId        : r.getString('liveRoomId'),
            storeId           : r.getString('storeId'),
            roomName          : r.getString('roomName'),
            hostType          : r.getString('hostType'),
            robotConfigId     : r.getString('robotConfigId'),
            coverUrl          : r.getString('coverUrl'),
            intro             : r.getString('intro'),
            statusId          : r.getString('statusId'),
            scheduledStartDate: ts(r.getTimestamp('scheduledStartDate')),
            actualStartDate   : ts(r.getTimestamp('actualStartDate')),
            actualEndDate     : ts(r.getTimestamp('actualEndDate')),
            createdByUserLogin: r.getString('createdByUserLogin'),
            createdDate       : ts(r.getTimestamp('createdDate')),
    ]
}

private Map sessionMap(GenericValue s) {
    if (s == null) return null
    return [
            liveSessionId     : s.getString('liveSessionId'),
            liveRoomId        : s.getString('liveRoomId'),
            storeId           : s.getString('storeId'),
            sessionSeq        : s.getLong('sessionSeq'),
            statusId          : s.getString('statusId'),
            scheduledStartDate: ts(s.getTimestamp('scheduledStartDate')),
            actualStartDate   : ts(s.getTimestamp('actualStartDate')),
            actualEndDate     : ts(s.getTimestamp('actualEndDate')),
            peakViewerCount   : s.getLong('peakViewerCount'),
            totalViewCount    : s.getLong('totalViewCount'),
            likeCount         : s.getLong('likeCount'),
            recordingUrl      : s.getString('recordingUrl'),
            replayContentId   : s.getString('replayContentId'),
            createdDate       : ts(s.getTimestamp('createdDate')),
    ]
}

private Map cueMap(GenericValue c) {
    if (c == null) return null
    return [
            scriptCueId     : c.getString('scriptCueId'),
            liveSessionId   : c.getString('liveSessionId'),
            cueSeq          : c.getInteger('cueSeq'),
            cueType         : c.getString('cueType'),
            productId       : c.getString('productId'),
            productPromoId  : c.getString('productPromoId'),
            cueText         : c.getString('cueText'),
            actionPayload   : c.getString('actionPayload'),
            triggerOffsetSec: c.getInteger('triggerOffsetSec'),
            durationSec     : c.getInteger('durationSec'),
            cueStatusId     : c.getString('cueStatusId'),
    ]
}

private Map liveProductMap(GenericValue p) {
    if (p == null) return null
    return [
            liveProductId: p.getString('liveProductId'),
            liveSessionId: p.getString('liveSessionId'),
            productId    : p.getString('productId'),
            displaySeq   : p.getInteger('displaySeq'),
            livePrice    : p.getBigDecimal('livePrice'),
            currencyUomId: p.getString('currencyUomId'),
            stockQuota   : p.getLong('stockQuota'),
            stockSold    : p.getLong('stockSold'),
            clickCount   : p.getLong('clickCount'),
            orderCount   : p.getLong('orderCount'),
            gmvAmount    : p.getBigDecimal('gmvAmount'),
            lpStatusId   : p.getString('lpStatusId'),
    ]
}

private Map messageMap(GenericValue m) {
    if (m == null) return null
    return [
            liveMessageId: m.getString('liveMessageId'),
            liveSessionId: m.getString('liveSessionId'),
            liveRoomId   : m.getString('liveRoomId'),
            partyId      : m.getString('partyId'),
            guestToken   : m.getString('guestToken'),
            roleTypeId   : m.getString('roleTypeId'),
            msgType      : m.getString('msgType'),
            content      : m.getString('content'),
            productId    : m.getString('productId'),
            auditStatusId: m.getString('auditStatusId'),
            filteredFlag : m.getString('filteredFlag'),
            createdDate  : ts(m.getTimestamp('createdDate')),
    ]
}

private Map couponGrantMap(GenericValue g) {
    if (g == null) return null
    return [
            couponGrantId : g.getString('couponGrantId'),
            liveSessionId : g.getString('liveSessionId'),
            liveRoomId    : g.getString('liveRoomId'),
            productPromoId: g.getString('productPromoId'),
            couponCode    : g.getString('couponCode'),
            partyId       : g.getString('partyId'),
            liveMessageId : g.getString('liveMessageId'),
            grantStatusId : g.getString('grantStatusId'),
            grantedDate   : ts(g.getTimestamp('grantedDate')),
            claimedDate   : ts(g.getTimestamp('claimedDate')),
            usedDate      : ts(g.getTimestamp('usedDate')),
            orderId       : g.getString('orderId'),
    ]
}

private Map robotConfigMap(GenericValue c) {
    if (c == null) return null
    return [
            robotConfigId : c.getString('robotConfigId'),
            storeId       : c.getString('storeId'),
            configName    : c.getString('configName'),
            agentId       : c.getString('agentId'),
            agentEndpoint : c.getString('agentEndpoint'),
            modelName     : c.getString('modelName'),
            promptTemplate: c.getString('promptTemplate'),
            knowledgeScope: c.getString('knowledgeScope'),
            voiceId       : c.getString('voiceId'),
            avatarUrl     : c.getString('avatarUrl'),
            localeId      : c.getString('localeId'),
            moderationWords: c.getString('moderationWords'),
            aiLabelText   : c.getString('aiLabelText'),
            enabled       : c.getString('enabled'),
            createdDate   : ts(c.getTimestamp('createdDate')),
    ]
}
