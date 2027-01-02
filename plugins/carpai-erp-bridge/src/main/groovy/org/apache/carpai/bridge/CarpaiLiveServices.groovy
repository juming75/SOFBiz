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

import java.io.BufferedReader
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.io.Writer
import java.math.RoundingMode
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.net.URL
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest

import javax.net.ssl.SSLContext
import javax.net.ssl.SSLParameters
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory

import groovy.json.JsonOutput
import groovy.json.JsonSlurper

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.base.util.cache.UtilCache
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.datasource.GenericHelperInfo
import org.apache.ofbiz.entity.jdbc.SQLProcessor
import org.apache.ofbiz.entity.transaction.TransactionUtil
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * M14 虚拟直播第二形态服务：直播间 / 场次 / 讲解脚本 / 小黄车 / 互动消息 / 发券 / 机器人配置。
 *
 * 归属约束：直播间跟随 ProductStore，CarpaiLiveRoom.storeId 有数据库唯一索引 CARPAI_LR_STORE_UQ。
 * 创建/换绑店铺时先做服务层预查（友好 409），再用唯一索引 + 异常识别做并发兜底。
 * 订单归因（T8）：carpaiLiveRecordOrderAttribution 向 OrderAttribute 写 liveSessionId/liveRoomId/anchorType
 * 并累加小黄车计数；carpaiLiveReconcileCounts 按归因订单重算计数用于对账/补偿。
 */

// 注意：OFBiz Groovy 服务脚本顶层 final 变量在方法内不可见，常量统一在方法内使用字面量。

// ──────────────────────────────────────────────────────────────────────
// 1. 直播间
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/rooms — 直播间列表，可按 storeId/statusId 过滤 */
Map carpaiLiveListRooms() {
    try {
        Map<String, Object> cond = [:]
        if (parameters.storeId) cond.storeId = parameters.storeId
        if (parameters.statusId) cond.statusId = parameters.statusId

        int total = EntityQuery.use(delegator).from('CarpaiLiveRoom').where(cond).queryCount()
        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        int offset = Math.max((parameters.offset ?: 0) as int, 0)
        List<GenericValue> rooms = EntityQuery.use(delegator).from('CarpaiLiveRoom')
                .where(cond).orderBy('-createdDate').offset(offset).maxRows(limit).queryList()
        return ok([items: rooms.collect { roomMap(it) }, count: rooms.size(), total: total])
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
            return fail(409, 40902, "该店铺已存在直播间（一店一间）: ${existing.getString('liveRoomId')}") +
                    [data: [existingLiveRoomId: existing.getString('liveRoomId')]]
        }

        String liveRoomId = parameters.liveRoomId ?: delegator.getNextSeqId('CarpaiLiveRoom')
        String moderationMode = parameters.moderationMode ?: 'AUTO_VISIBLE'
        if (!(moderationMode in ['AUTO_VISIBLE', 'PRE_MODERATE'])) {
            return fail(400, 40002, "moderationMode 非法（仅支持 AUTO_VISIBLE / PRE_MODERATE）: ${moderationMode}")
        }
        String categoryRiskLevel = parameters.categoryRiskLevel ?: 'NORMAL'
        if (!(categoryRiskLevel in ['NORMAL', 'RESTRICTED'])) {
            return fail(400, 40002, "categoryRiskLevel 非法（仅支持 NORMAL / RESTRICTED）: ${categoryRiskLevel}")
        }
        String qualificationStatusId = parameters.qualificationStatusId ?: 'QUAL_PENDING'
        if (!(qualificationStatusId in ['QUAL_PENDING', 'QUAL_APPROVED', 'QUAL_REJECTED'])) {
            return fail(400, 40002, "qualificationStatusId 非法（仅支持 QUAL_PENDING / QUAL_APPROVED / QUAL_REJECTED）: ${qualificationStatusId}")
        }
        Map<String, Object> fields = [
                liveRoomId           : liveRoomId,
                storeId              : storeId,
                roomName             : parameters.roomName ?: (store.getString('storeName') ?: "${storeId} 直播间"),
                hostType             : parameters.hostType ?: 'ROBOT',
                robotConfigId        : parameters.robotConfigId ?: null,
                coverUrl             : parameters.coverUrl ?: null,
                intro                : parameters.intro ?: null,
                moderationMode       : moderationMode,
                categoryRiskLevel    : categoryRiskLevel,
                qualificationStatusId: qualificationStatusId,
                qualificationRef     : parameters.qualificationRef ?: null,
                statusId             : parameters.statusId ?: 'LR_SETUP',
                scheduledStartDate   : parseTs(parameters.scheduledStartDate),
                createdByUserLogin   : currentUserLoginId(),
                createdDate          : UtilDateTime.nowTimestamp(),
        ]
        try {
            delegator.create('CarpaiLiveRoom', fields)
        } catch (Exception dup) {
            // 并发创建兜底：唯一索引 CARPAI_LR_STORE_UQ 冲突
            if (isUniqueViolation(dup, 'CARPAI_LR_STORE_UQ')) {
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
        if (parameters.containsKey('moderationMode') && parameters.moderationMode != null
                && !(parameters.moderationMode.toString() in ['AUTO_VISIBLE', 'PRE_MODERATE'])) {
            return fail(400, 40002, "moderationMode 非法（仅支持 AUTO_VISIBLE / PRE_MODERATE）: ${parameters.moderationMode}")
        }
        if (parameters.containsKey('categoryRiskLevel') && parameters.categoryRiskLevel != null
                && !(parameters.categoryRiskLevel.toString() in ['NORMAL', 'RESTRICTED'])) {
            return fail(400, 40002, "categoryRiskLevel 非法（仅支持 NORMAL / RESTRICTED）: ${parameters.categoryRiskLevel}")
        }
        if (parameters.containsKey('qualificationStatusId') && parameters.qualificationStatusId != null
                && !(parameters.qualificationStatusId.toString() in ['QUAL_PENDING', 'QUAL_APPROVED', 'QUAL_REJECTED'])) {
            return fail(400, 40002, "qualificationStatusId 非法（仅支持 QUAL_PENDING / QUAL_APPROVED / QUAL_REJECTED）: ${parameters.qualificationStatusId}")
        }
        copyIfPresent(room, parameters, ['roomName', 'hostType', 'robotConfigId', 'coverUrl', 'intro', 'statusId', 'moderationMode', 'categoryRiskLevel', 'qualificationStatusId', 'qualificationRef'])
        setDateIfPresent(room, parameters, 'scheduledStartDate')
        setDateIfPresent(room, parameters, 'actualStartDate')
        setDateIfPresent(room, parameters, 'actualEndDate')

        try {
            room.store()
        } catch (Exception dup) {
            if (isUniqueViolation(dup, 'CARPAI_LR_STORE_UQ')) {
                return fail(409, 40902, "目标店铺已存在直播间（一店一间）")
            }
            throw dup
        }
        invalidateAllLiveStateCache()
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
        int total = EntityQuery.use(delegator).from('CarpaiLiveSession').where(cond).queryCount()
        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        int offset = Math.max((parameters.offset ?: 0) as int, 0)
        List<GenericValue> sessions = EntityQuery.use(delegator).from('CarpaiLiveSession')
                .where(cond).orderBy('scheduledStartDate').offset(offset).maxRows(limit).queryList()
        return ok([items: sessions.collect { sessionMap(it) }, count: sessions.size(), total: total])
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
        long seq = EntityQuery.use(delegator).from('CarpaiLiveSession').where('liveRoomId', liveRoomId).queryCount() + 1L

        boolean hasRecording = parameters.recordingUrl || parameters.replayContentId
        Map<String, Object> fields = [
                liveSessionId       : liveSessionId,
                liveRoomId          : liveRoomId,
                storeId             : room.getString('storeId'),
                sessionSeq          : parameters.sessionSeq ?: seq,
                statusId            : parameters.statusId ?: 'LS_SCHEDULED',
                scheduledStartDate  : parseTs(parameters.scheduledStartDate) ?: UtilDateTime.nowTimestamp(),
                actualStartDate     : parseTs(parameters.actualStartDate),
                actualEndDate       : parseTs(parameters.actualEndDate),
                peakViewerCount     : parameters.peakViewerCount ?: 0L,
                totalViewCount      : parameters.totalViewCount ?: 0L,
                likeCount           : parameters.likeCount ?: 0L,
                recordingUrl        : parameters.recordingUrl ?: null,
                replayContentId     : parameters.replayContentId ?: null,
                recordingStatusId   : parameters.recordingStatusId ?: (hasRecording ? 'REC_READY' : 'REC_NONE'),
                recordingHash       : parameters.recordingHash ?: null,
                recordingUpdatedDate: hasRecording ? UtilDateTime.nowTimestamp() : null,
                createdDate         : UtilDateTime.nowTimestamp(),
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

        // T26 合规拦截：受限类目直播间须资质审核通过（QUAL_APPROVED）才允许开播
        GenericValue room = findRoom(session.getString('liveRoomId'))
        Map qualificationError = checkQualificationGuard(room)
        if (qualificationError != null) return qualificationError

        Timestamp now = UtilDateTime.nowTimestamp()
        if (!'LS_LIVE'.equals(session.getString('statusId'))) {
            session.setString('statusId', 'LS_LIVE')
            if (session.getTimestamp('actualStartDate') == null) session.set('actualStartDate', now)
            // 重开播（ENDED → LIVE）：清空上次关播时间，避免直播价生效窗口被旧 actualEndDate 永久判失效
            session.set('actualEndDate', null)
            session.store()
        }
        if (room != null && !'LR_LIVE'.equals(room.getString('statusId'))) {
            room.setString('statusId', 'LR_LIVE')
            if (room.getTimestamp('actualStartDate') == null) room.set('actualStartDate', now)
            room.set('actualEndDate', null)
            room.store()
        }
        invalidateLiveStateCache(session.getString('liveSessionId'))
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
        invalidateLiveStateCache(session.getString('liveSessionId'))
        return ok(sessionMap(session))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "关播失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/replay — 回放/录制元数据回写（R-05）。
 * body: recordingUrl、replayContentId（至少一个）、recordingHash（可选，64 位 SHA-256）。
 * 仅已结束场次可回写；写入 recordingStatusId=REC_READY 与 recordingUpdatedDate，供回放页与留存审计使用。
 */
Map carpaiLiveAttachReplay() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        String recordingUrl = parameters.recordingUrl?.toString()?.trim() ?: null
        String replayContentId = parameters.replayContentId?.toString()?.trim() ?: null
        if (!recordingUrl && !replayContentId) {
            return fail(400, 40001, "recordingUrl 与 replayContentId 至少提供一个")
        }
        if (recordingUrl && !(recordingUrl ==~ /^(https?:\/\/|\/)[^\s]+$/)) {
            return fail(400, 40002, "recordingUrl 仅支持 http(s):// 或站内绝对路径")
        }
        String hash = parameters.recordingHash?.toString()?.trim() ?: null
        if (hash && !(hash ==~ /^[0-9a-fA-F]{64}$/)) {
            return fail(400, 40002, "recordingHash 必须为 64 位 SHA-256 十六进制")
        }
        if (!'LS_ENDED'.equals(session.getString('statusId'))) {
            return fail(400, 40002, "仅已结束场次可回写回放（当前 ${session.getString('statusId')}）")
        }

        if (parameters.recordingUrl != null) session.set('recordingUrl', recordingUrl)
        if (parameters.replayContentId != null) session.set('replayContentId', replayContentId)
        if (parameters.recordingHash != null) session.set('recordingHash', hash)
        session.setString('recordingStatusId', 'REC_READY')
        session.set('recordingUpdatedDate', UtilDateTime.nowTimestamp())
        session.store()
        invalidateLiveStateCache(liveSessionId)
        return ok(sessionMap(session))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "回写直播回放失败: ${e.message}")
    }
}

/**
 * GET /rest/carpai/live/sessions/{liveSessionId}/stream-health — 流健康监控（R-05）。
 * 运维/店铺运营权限；返回场次/房间状态一致性、最近互动时间、录制回放元数据与降级标记。
 */
Map carpaiLiveStreamHealth() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        GenericValue room = findRoom(session.getString('liveRoomId'))
        String sessionStatusId = session.getString('statusId')
        String roomStatusId = room?.getString('statusId')
        boolean sessionLive = 'LS_LIVE'.equals(sessionStatusId)
        boolean roomLive = 'LR_LIVE'.equals(roomStatusId)
        boolean ended = 'LS_ENDED'.equals(sessionStatusId)

        GenericValue lastMsg = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', liveSessionId).orderBy('-createdDate').maxRows(1).queryOne()
        Timestamp lastMessageAt = lastMsg?.getTimestamp('createdDate')
        Long lastMessageAgeSec = lastMessageAt != null
                ? Math.max(0L, (System.currentTimeMillis() - lastMessageAt.getTime()) / 1000L) : null
        int messageCount = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', liveSessionId).queryCount()

        boolean recordingReady = session.getString('recordingUrl') || session.getString('replayContentId')
        List<String> flags = []
        if (sessionLive != roomLive) flags << 'ROOM_SESSION_STATUS_MISMATCH'
        if (sessionLive && (lastMessageAgeSec == null || lastMessageAgeSec > 120L)) flags << 'NO_RECENT_ACTIVITY'
        if (ended && !recordingReady) flags << 'RECORDING_MISSING'

        String healthStatusId
        if (sessionLive) {
            healthStatusId = flags.isEmpty() ? 'HEALTH_OK' : 'HEALTH_DEGRADED'
        } else if (ended) {
            // 已结束：回放元数据完整且无状态不一致等降级标记才视为 HEALTH_OK
            healthStatusId = (recordingReady && flags.isEmpty()) ? 'HEALTH_OK' : 'HEALTH_DEGRADED'
        } else {
            // 未开播/已取消：存在状态不一致等降级标记时同样标记 DEGRADED
            healthStatusId = flags.isEmpty() ? 'HEALTH_IDLE' : 'HEALTH_DEGRADED'
        }
        return ok([
                liveSessionId       : liveSessionId,
                storeId             : session.getString('storeId'),
                sessionStatusId     : sessionStatusId,
                roomStatusId        : roomStatusId,
                live                : sessionLive,
                healthStatusId      : healthStatusId,
                degradedFlags       : flags,
                lastMessageId       : lastMsg?.getString('liveMessageId'),
                lastMessageAt       : ts(lastMessageAt),
                lastMessageAgeSec   : lastMessageAgeSec,
                messageCount        : messageCount,
                recordingStatusId   : session.getString('recordingStatusId') ?: (recordingReady ? 'REC_READY' : 'REC_NONE'),
                recordingUrlPresent : session.getString('recordingUrl') != null,
                replayContentIdPresent: session.getString('replayContentId') != null,
                recordingHashPresent: session.getString('recordingHash') != null,
                recordingUpdatedDate: ts(session.getTimestamp('recordingUpdatedDate')),
                checkedAt           : ts(UtilDateTime.nowTimestamp()),
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播流健康失败: ${e.message}")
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
        // 公开观众视图不下发机器人内部配置（提示词/MCP 地址/过滤词表），仅店铺运营身份可见完整配置
        boolean canManageRoom = checkStoreWritePermission(session.getString('storeId')) == null

        // O-1：短 TTL（1s）聚合状态缓存，写操作显式失效；观众/运营视图分开缓存
        String cacheKey = "${sessionId}:${canManageRoom ? 'M' : 'P'}"
        def stateCache = liveStateCache()
        Object cached = stateCache.get(cacheKey)
        if (cached instanceof Map) return ok(cached)

        // 首屏聚合按 SQL 级上限保护（与 messages 的 maxRows(100) 同口径），全量管理视图走 /cues、/products 端点
        List<GenericValue> cues = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('liveSessionId', sessionId).orderBy('cueSeq').maxRows(100).queryList()
        List<GenericValue> products = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', sessionId).orderBy('displaySeq').maxRows(100).queryList()
        // P2-1 / O-1：消息按 SQL 级分页（最新 100 条 + 单独计数），不再全量加载
        int messageTotal = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', sessionId, 'auditStatusId', 'MSG_VISIBLE').queryCount()
        List<GenericValue> recentMessages = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', sessionId, 'auditStatusId', 'MSG_VISIBLE')
                .orderBy('-createdDate').maxRows(100).queryList()
        List<GenericValue> messages = new ArrayList<GenericValue>(recentMessages)
        Collections.reverse(messages)

        Map<String, Object> data = [
                session     : sessionMap(session),
                room        : room != null ? roomMap(room) : null,
                robotConfig : robotConfig != null ? (canManageRoom ? robotConfigMap(robotConfig) : publicRobotConfigMap(robotConfig)) : null,
                cues        : cues.collect { cueMap(it) },
                products    : products.collect { liveProductMap(it) },
                messages    : messages.collect { messageMap(it) },
                messageCount: messageTotal,
        ]
        stateCache.put(cacheKey, data)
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
        String liveSessionId = parameters.liveSessionId
        int total = EntityQuery.use(delegator).from('CarpaiLiveScript').where('liveSessionId', liveSessionId).queryCount()
        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        int offset = Math.max((parameters.offset ?: 0) as int, 0)
        List<GenericValue> cues = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('liveSessionId', liveSessionId).orderBy('cueSeq').offset(offset).maxRows(limit).queryList()
        return ok([items: cues.collect { cueMap(it) }, count: cues.size(), total: total])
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
                : (EntityQuery.use(delegator).from('CarpaiLiveScript').where('liveSessionId', liveSessionId).queryCount() + 1L)
        if (parameters.cueSeq != null) {
            GenericValue dupCue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                    .where('liveSessionId', liveSessionId, 'cueSeq', (int) cueSeq).queryOne()
            if (dupCue != null) {
                return fail(409, 40901, "讲解脚本 cueSeq 已存在: ${cueSeq}（场次 ${liveSessionId}）")
            }
        }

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
        try {
            delegator.create('CarpaiLiveScript', fields)
        } catch (Exception dup) {
            if (isUniqueViolation(dup, 'CARPAI_LSC_SES_UQ')) {
                return fail(409, 40901, "讲解脚本 cueSeq 已存在（并发冲突）: ${cueSeq}（场次 ${liveSessionId}）")
            }
            throw dup
        }
        invalidateLiveStateCache(liveSessionId)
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

        if (parameters.containsKey('cueSeq') && parameters.cueSeq != null) {
            long newSeq = Long.parseLong(parameters.cueSeq.toString())
            GenericValue dupCue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                    .where('liveSessionId', cue.getString('liveSessionId'), 'cueSeq', (int) newSeq).queryOne()
            if (dupCue != null && dupCue.getString('scriptCueId') != cue.getString('scriptCueId')) {
                return fail(409, 40901, "讲解脚本 cueSeq 已存在: ${newSeq}（场次 ${cue.getString('liveSessionId')}）")
            }
        }
        copyIfPresent(cue, parameters, ['cueType', 'productId', 'productPromoId', 'cueText', 'actionPayload', 'cueStatusId'])
        String effectiveCueType = parameters.containsKey('cueType') ? (parameters.cueType?.toString() ?: cue.getString('cueType')) : cue.getString('cueType')
        String effectiveProductId = parameters.containsKey('productId') ? (parameters.productId?.toString() ?: null) : cue.getString('productId')
        if ('PRODUCT_CARD'.equals(effectiveCueType) && !effectiveProductId) {
            return fail(400, 40002, 'PRODUCT_CARD 类型 cue 必须指定 productId')
        }
        ['cueSeq', 'triggerOffsetSec', 'durationSec'].each { key ->
            if (parameters.containsKey(key) && parameters[key] != null) cue.set(key, Long.parseLong(parameters[key].toString()))
        }
        try {
            cue.store()
        } catch (Exception dup) {
            if (isUniqueViolation(dup, 'CARPAI_LSC_SES_UQ')) {
                return fail(409, 40901, "讲解脚本 cueSeq 已存在（并发冲突）: ${parameters.cueSeq}（场次 ${cue.getString('liveSessionId')}）")
            }
            throw dup
        }
        invalidateLiveStateCache(cue.getString('liveSessionId'))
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
        String cueSessionId = cue.getString('liveSessionId')
        cue.remove()
        invalidateLiveStateCache(cueSessionId)
        return ok([deleted: parameters.scriptCueId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "删除讲解 cue 失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3.5 讲解 cue 多语译文（阶段 2 契约化，方案 §6.1）
// 审核状态机：TRV_DRAFT/TRV_MT → TRV_REVIEWED → TRV_PUBLISHED；源文变更后 TRV_STALE。
// 工业品参数/价格/认证话术只有 REVIEWED/PUBLISHED（且非 STALE）才允许进公共音轨（carpaiLiveRunCue 校验）。
// ──────────────────────────────────────────────────────────────────────

/* 平台支持语种白名单（storefront 已注册 21 语，方案 §5）；不在表内的 locale 返回 422/42262。
 * 注意：脚本式服务文件顶层不能声明带 private/static 修饰的变量（Groovy 编译器报 invalid modifier），
 * 且引擎经 invokeMethod 直接调用服务方法、不会执行顶层语句，故常量以私有方法内联。 */
private List<String> carpaiLiveLocales() {
    return ['zh-CN', 'en-US', 'fr-FR', 'ru-RU', 'vi-VN', 'th-TH', 'km-KH', 'lo-LA', 'de-DE',
            'my-MM', 'ar', 'sw', 'kk-KZ', 'ky-KG', 'tg-TJ', 'tk-TM', 'uz-UZ', 'az-AZ', 'mn-MN',
            'hy-AM', 'fa-IR']
}

private boolean isValidLocale(String locale) {
    return locale != null && carpaiLiveLocales().contains(locale)
}

/** GET /rest/carpai/live/cues/{scriptCueId}/i18n?locale=xx — 查询 cue 译文（可按 locale 过滤） */
Map carpaiLiveListCueI18n() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        Map<String, Object> cond = [scriptCueId: parameters.scriptCueId]
        String locale = parameters.requestLocale?.toString()?.trim()
        if (locale) {
            if (!isValidLocale(locale)) return fail(422, 42262, "不支持的 locale: ${locale}")
            cond.locale = locale
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
                .where(cond).orderBy('locale').queryList()
        return ok([items: rows.collect { cueI18nMap(it) }, count: rows.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询 cue 译文失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/cues/{scriptCueId}/i18n — 新增译文（upsert 语义按 (scriptCueId, locale) 唯一约束）。
 * body: locale(必填), cueText(必填), translateStatusId(默认 TRV_DRAFT),
 *       ttsProvider, ttsVoice, ttsAssetUrl, durationMs, subtitleUrl
 */
Map carpaiLiveCreateCueI18n() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        GenericValue cueSession = findSession(cue.getString('liveSessionId'))
        if (cueSession == null) return fail(404, 40403, "直播场次不存在: ${cue.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(cueSession.getString('storeId'))
        if (denied != null) return denied

        String locale = parameters.requestLocale?.toString()?.trim()
        if (!locale) return fail(400, 40001, '缺少 locale')
        if (!isValidLocale(locale)) return fail(422, 42262, "不支持的 locale: ${locale}")
        String cueText = parameters.cueText?.toString()?.trim()
        if (!cueText) return fail(400, 40001, '缺少 cueText')
        String translateStatusId = parameters.translateStatusId?.toString()?.trim() ?: 'TRV_DRAFT'
        if (!(translateStatusId in ['TRV_DRAFT', 'TRV_MT', 'TRV_REVIEWED', 'TRV_PUBLISHED'])) {
            return fail(422, 42262, "translateStatusId 非法: ${translateStatusId}（可用 TRV_DRAFT/TRV_MT/TRV_REVIEWED/TRV_PUBLISHED）")
        }

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
                .where('scriptCueId', parameters.scriptCueId, 'locale', locale).queryOne()
        if (existing != null) return fail(409, 40918, "该 cue 已存在 ${locale} 译文，请改用 PATCH 更新: ${parameters.scriptCueId}")

        GenericValue row = delegator.create('CarpaiLiveCueI18n', [
                cueI18nId            : delegator.getNextSeqId('CarpaiLiveCueI18n'),
                scriptCueId          : parameters.scriptCueId,
                locale               : locale,
                cueText              : cueText,
                translateStatusId    : translateStatusId,
                ttsProvider          : parameters.ttsProvider ?: null,
                ttsVoice             : parameters.ttsVoice ?: null,
                ttsAssetUrl          : parameters.ttsAssetUrl ?: null,
                durationMs           : parseLongOrNull(parameters.durationMs),
                subtitleUrl          : parameters.subtitleUrl ?: null,
                sourceHash           : sha256Hex(cue.getString('cueText') ?: ''),
                lastReviewedByUserLogin: 'TRV_REVIEWED'.equals(translateStatusId) || 'TRV_PUBLISHED'.equals(translateStatusId) ? currentUserLoginId() : null,
                lastReviewedDate     : 'TRV_REVIEWED'.equals(translateStatusId) || 'TRV_PUBLISHED'.equals(translateStatusId) ? UtilDateTime.nowTimestamp() : null,
                createdDate          : UtilDateTime.nowTimestamp(),
        ])
        return ok(cueI18nMap(row), 201)
    } catch (Exception e) {
        if (isUniqueViolation(e, 'CARPAI_LCI_CUE_LOCALE_UQ')) {
            return fail(409, 40918, "该 cue 已存在该语种译文（并发冲突）: ${parameters.scriptCueId}")
        }
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "新增 cue 译文失败: ${e.message}")
    }
}

/** PATCH /rest/carpai/live/cues/{scriptCueId}/i18n/{locale} — 更新译文（含审核动作）。 */
Map carpaiLiveUpdateCueI18n() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        GenericValue cueSession = findSession(cue.getString('liveSessionId'))
        if (cueSession == null) return fail(404, 40403, "直播场次不存在: ${cue.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(cueSession.getString('storeId'))
        if (denied != null) return denied

        String locale = parameters.requestLocale?.toString()?.trim()
        if (!locale) return fail(400, 40001, '缺少 locale')
        if (!isValidLocale(locale)) return fail(422, 42262, "不支持的 locale: ${locale}")
        GenericValue row = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
                .where('scriptCueId', parameters.scriptCueId, 'locale', locale).queryOne()
        if (row == null) return fail(404, 40436, "cue 译文不存在: ${parameters.scriptCueId} / ${locale}")

        copyIfPresent(row, parameters, ['cueText', 'ttsProvider', 'ttsVoice', 'ttsAssetUrl', 'subtitleUrl'])
        if (parameters.containsKey('durationMs') && parameters.durationMs != null) {
            row.set('durationMs', parseLongOrNull(parameters.durationMs))
        }
        if (parameters.containsKey('translateStatusId') && parameters.translateStatusId != null) {
            String next = parameters.translateStatusId.toString().trim()
            if (!(next in ['TRV_DRAFT', 'TRV_MT', 'TRV_REVIEWED', 'TRV_PUBLISHED', 'TRV_STALE'])) {
                return fail(422, 42262, "translateStatusId 非法: ${next}")
            }
            row.set('translateStatusId', next)
            // 审核/发布留痕；回到草稿/机翻/过期态时清空审核人
            if (next in ['TRV_REVIEWED', 'TRV_PUBLISHED']) {
                row.set('lastReviewedByUserLogin', currentUserLoginId())
                row.set('lastReviewedDate', UtilDateTime.nowTimestamp())
                // 审核动作同时把 sourceHash 对齐当前源文（此后源文再变更时由比对逻辑标记过期）
                row.set('sourceHash', sha256Hex(cue.getString('cueText')))
            } else {
                row.set('lastReviewedByUserLogin', null)
                row.set('lastReviewedDate', null)
            }
        }
        row.store()
        return ok(cueI18nMap(row))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "更新 cue 译文失败: ${e.message}")
    }
}

/** DELETE /rest/carpai/live/cues/{scriptCueId}/i18n/{locale} — 删除译文。 */
Map carpaiLiveDeleteCueI18n() {
    try {
        GenericValue cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                .where('scriptCueId', parameters.scriptCueId).queryOne()
        if (cue == null) return fail(404, 40404, "讲解 cue 不存在: ${parameters.scriptCueId}")
        GenericValue cueSession = findSession(cue.getString('liveSessionId'))
        if (cueSession == null) return fail(404, 40403, "直播场次不存在: ${cue.getString('liveSessionId')}")
        Map denied = checkStoreWritePermission(cueSession.getString('storeId'))
        if (denied != null) return denied

        String locale = parameters.requestLocale?.toString()?.trim()
        if (!locale) return fail(400, 40001, '缺少 locale')
        GenericValue row = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
                .where('scriptCueId', parameters.scriptCueId, 'locale', locale).queryOne()
        if (row == null) return fail(404, 40436, "cue 译文不存在: ${parameters.scriptCueId} / ${locale}")
        row.remove()
        return ok([deleted: "${parameters.scriptCueId}/${locale}"])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "删除 cue 译文失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3.6 直播多语术语库（方案 §6.3）
// ──────────────────────────────────────────────────────────────────────

/* 直播多语术语库支持的领域（脚本式文件顶层不能声明带修饰符的变量，以私有方法内联，见 carpaiLiveLocales 注释） */
private List<String> carpaiGlossaryDomains() {
    return ['GENERAL', 'PACKAGING', 'CONNECTED_VEHICLE', 'DRONE', 'UGV', 'TEXTILE']
}

/** GET /rest/carpai/live/i18n/glossary — 术语查询，可按 sourceLang/targetLang/domainId/statusId/sourceTerm 过滤 */
Map carpaiLiveListGlossary() {
    try {
        Map<String, Object> cond = [:]
        if (parameters.sourceLang) cond.sourceLang = parameters.sourceLang.toString()
        if (parameters.targetLang) cond.targetLang = parameters.targetLang.toString()
        if (parameters.domainId) cond.domainId = parameters.domainId.toString()
        if (parameters.statusId) cond.statusId = parameters.statusId.toString()
        if (parameters.sourceTerm) cond.sourceTerm = parameters.sourceTerm.toString()
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiI18nGlossary')
                .where(cond).orderBy('-createdDate').queryList()
        return ok([items: rows.collect { glossaryMap(it) }, count: rows.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询术语库失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/i18n/glossary — 新增术语（(sourceLang,targetLang,domainId,sourceTerm) 唯一） */
Map carpaiLiveCreateGlossary() {
    try {
        String sourceLang = parameters.sourceLang?.toString()?.trim()
        String targetLang = parameters.targetLang?.toString()?.trim()
        String sourceTerm = parameters.sourceTerm?.toString()?.trim()
        String targetTerm = parameters.targetTerm?.toString()?.trim()
        if (!sourceLang || !targetLang || !sourceTerm || !targetTerm) {
            return fail(400, 40001, '缺少 sourceLang/targetLang/sourceTerm/targetTerm')
        }
        if (!isValidLocale(sourceLang) || !isValidLocale(targetLang)) return fail(422, 42262, 'locale 不在平台支持语种表内')
        String domainId = parameters.domainId?.toString()?.trim() ?: 'GENERAL'
        if (!(domainId in carpaiGlossaryDomains())) return fail(422, 42262, "domainId 非法: ${domainId}")
        String statusId = parameters.statusId?.toString()?.trim() ?: 'GL_DRAFT'
        if (!(statusId in ['GL_DRAFT', 'GL_REVIEWED', 'GL_RETIRED'])) return fail(422, 42262, "statusId 非法: ${statusId}")

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiI18nGlossary')
                .where('sourceLang', sourceLang, 'targetLang', targetLang, 'domainId', domainId, 'sourceTerm', sourceTerm).queryOne()
        if (existing != null) return fail(409, 40918, "术语已存在: ${sourceLang}→${targetLang}/${domainId}/${sourceTerm}")

        GenericValue row = delegator.create('CarpaiI18nGlossary', [
                glossaryId        : delegator.getNextSeqId('CarpaiI18nGlossary'),
                sourceLang        : sourceLang,
                targetLang        : targetLang,
                domainId          : domainId,
                sourceTerm        : sourceTerm,
                targetTerm        : targetTerm,
                statusId          : statusId,
                note              : parameters.note ?: null,
                createdByUserLogin: currentUserLoginId(),
                createdDate       : UtilDateTime.nowTimestamp(),
        ])
        return ok(glossaryMap(row), 201)
    } catch (Exception e) {
        if (isUniqueViolation(e, 'CARPAI_GL_TERM_UQ')) {
            return fail(409, 40918, "术语已存在（并发冲突）: ${parameters.sourceTerm}")
        }
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "新增术语失败: ${e.message}")
    }
}

/** PATCH /rest/carpai/live/i18n/glossary/{glossaryId} — 更新术语/审核状态 */
Map carpaiLiveUpdateGlossary() {
    try {
        GenericValue row = EntityQuery.use(delegator).from('CarpaiI18nGlossary')
                .where('glossaryId', parameters.glossaryId).queryOne()
        if (row == null) return fail(404, 40437, "术语不存在: ${parameters.glossaryId}")
        copyIfPresent(row, parameters, ['targetTerm', 'note'])
        if (parameters.containsKey('statusId') && parameters.statusId != null) {
            String statusId = parameters.statusId.toString().trim()
            if (!(statusId in ['GL_DRAFT', 'GL_REVIEWED', 'GL_RETIRED'])) return fail(422, 42262, "statusId 非法: ${statusId}")
            row.set('statusId', statusId)
        }
        row.store()
        return ok(glossaryMap(row))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "更新术语失败: ${e.message}")
    }
}

/** DELETE /rest/carpai/live/i18n/glossary/{glossaryId} — 删除术语 */
Map carpaiLiveDeleteGlossary() {
    try {
        GenericValue row = EntityQuery.use(delegator).from('CarpaiI18nGlossary')
                .where('glossaryId', parameters.glossaryId).queryOne()
        if (row == null) return fail(404, 40437, "术语不存在: ${parameters.glossaryId}")
        String glossaryId = parameters.glossaryId
        row.remove()
        return ok([deleted: glossaryId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "删除术语失败: ${e.message}")
    }
}

private Map cueI18nMap(GenericValue r) {
    if (r == null) return null
    return [
            cueI18nId             : r.getString('cueI18nId'),
            scriptCueId           : r.getString('scriptCueId'),
            locale                : r.getString('locale'),
            cueText               : r.getString('cueText'),
            translateStatusId     : r.getString('translateStatusId'),
            ttsProvider           : r.getString('ttsProvider'),
            ttsVoice              : r.getString('ttsVoice'),
            ttsAssetUrl           : r.getString('ttsAssetUrl'),
            durationMs            : r.getLong('durationMs'),
            subtitleUrl           : r.getString('subtitleUrl'),
            sourceHash            : r.getString('sourceHash'),
            lastReviewedByUserLogin: r.getString('lastReviewedByUserLogin'),
            lastReviewedDate      : ts(r.getTimestamp('lastReviewedDate')),
            createdDate           : ts(r.getTimestamp('createdDate')),
    ]
}

private Map glossaryMap(GenericValue r) {
    if (r == null) return null
    return [
            glossaryId        : r.getString('glossaryId'),
            sourceLang        : r.getString('sourceLang'),
            targetLang        : r.getString('targetLang'),
            domainId          : r.getString('domainId'),
            sourceTerm        : r.getString('sourceTerm'),
            targetTerm        : r.getString('targetTerm'),
            statusId          : r.getString('statusId'),
            note              : r.getString('note'),
            createdByUserLogin: r.getString('createdByUserLogin'),
            createdDate       : ts(r.getTimestamp('createdDate')),
    ]
}

private Long parseLongOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) return null
    return Long.parseLong(value.toString().trim())
}

private String sha256Hex(String text) {
    if (text == null) return null
    MessageDigest digest = MessageDigest.getInstance('SHA-256')
    byte[] hash = digest.digest(text.getBytes(StandardCharsets.UTF_8))
    StringBuilder sb = new StringBuilder()
    hash.each { b -> sb.append(String.format('%02x', b)) }
    return sb.toString()
}

// ──────────────────────────────────────────────────────────────────────
// 4. 小黄车商品
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/products */
Map carpaiLiveListProducts() {
    try {
        if (!parameters.liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        String liveSessionId = parameters.liveSessionId
        int total = EntityQuery.use(delegator).from('CarpaiLiveProduct').where('liveSessionId', liveSessionId).queryCount()
        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        int offset = Math.max((parameters.offset ?: 0) as int, 0)
        List<GenericValue> items = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', liveSessionId).orderBy('displaySeq').offset(offset).maxRows(limit).queryList()
        return ok([items: items.collect { liveProductMap(it) }, count: items.size(), total: total])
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
        // T26 合规拦截：受限类目直播间须资质审核通过（QUAL_APPROVED）才允许挂车/加品
        Map qualificationError = checkQualificationGuard(findRoom(session.getString('liveRoomId')))
        if (qualificationError != null) return qualificationError
        GenericValue product = EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()
        if (product == null) return fail(404, 40401, "商品不存在: ${productId}")

        BigDecimal livePrice = parameters.livePrice != null ? new BigDecimal(parameters.livePrice.toString()) : null
        Long stockQuota = parameters.stockQuota != null ? Long.parseLong(parameters.stockQuota.toString()) : null
        Map priceError = checkLivePriceGuard(productId, livePrice, parameters.priceExceptionId?.toString())
        if (priceError != null) return priceError

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
        if (existing != null) {
            if (livePrice != null) existing.set('livePrice', livePrice)
            if (parameters.containsKey('currencyUomId')) existing.setString('currencyUomId', parameters.currencyUomId)
            if (stockQuota != null) existing.set('stockQuota', stockQuota)
            if (parameters.displaySeq != null) existing.set('displaySeq', Integer.parseInt(parameters.displaySeq.toString()))
            existing.setString('lpStatusId', parameters.lpStatusId ?: 'LP_PENDING')
            existing.store()
            invalidateLiveStateCache(liveSessionId)
            return ok(liveProductMap(existing))
        }

        String liveProductId = parameters.liveProductId ?: delegator.getNextSeqId('CarpaiLiveProduct')
        long displaySeq = parameters.displaySeq != null ? Long.parseLong(parameters.displaySeq.toString())
                : (EntityQuery.use(delegator).from('CarpaiLiveProduct').where('liveSessionId', liveSessionId).queryCount() + 1L)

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
        try {
            delegator.create('CarpaiLiveProduct', fields)
        } catch (Exception dup) {
            if (isUniqueViolation(dup, 'CARPAI_LP_SES_PROD_UQ')) {
                return fail(409, 40901, "小黄车商品已存在（并发冲突），请重试: ${productId}")
            }
            throw dup
        }
        invalidateLiveStateCache(liveSessionId)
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

        if (parameters.livePrice != null) {
            BigDecimal livePrice = new BigDecimal(parameters.livePrice.toString())
            Map priceError = checkLivePriceGuard(item.getString('productId'), livePrice, parameters.priceExceptionId?.toString())
            if (priceError != null) return priceError
            item.set('livePrice', livePrice)
        }
        copyIfPresent(item, parameters, ['currencyUomId', 'lpStatusId'])
        if (parameters.displaySeq != null) item.set('displaySeq', Integer.parseInt(parameters.displaySeq.toString()))
        if (parameters.stockQuota != null) item.set('stockQuota', Long.parseLong(parameters.stockQuota.toString()))
        item.store()
        invalidateLiveStateCache(item.getString('liveSessionId'))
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
        String itemSessionId = item.getString('liveSessionId')
        item.remove()
        invalidateLiveStateCache(itemSessionId)
        return ok([deleted: parameters.liveProductId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "移出小黄车失败: ${e.message}")
    }
}

/** POST /rest/carpai/live/products/{liveProductId}/click — 商品卡点击计数 +1 */
Map carpaiLiveProductClick() {
    try {
        // P2-2：公开写接口限流（按 IP+商品 30 次/10 秒，Redis 优先/进程内回退）
        String clientIp = parameters.clientIp?.toString()?.trim() ?: null
        Map limited = checkPublicWriteRateLimit('click', (clientIp ?: 'anonymous') + ':' + parameters.liveProductId, 30, '点击过于频繁，请稍后再试')
        if (limited != null) return limited
        GenericValue item = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveProductId', parameters.liveProductId).queryOne()
        if (item == null) return fail(404, 40405, "小黄车商品不存在: ${parameters.liveProductId}")
        long clicks = (item.getLong('clickCount') ?: 0L) + 1L
        item.set('clickCount', clicks)
        item.store()
        invalidateLiveStateCache(item.getString('liveSessionId'))
        return ok([liveProductId: item.getString('liveProductId'), clickCount: clicks])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "点击计数失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.5 直播价与库存校验（T9）：加购/下单统一校验入口
// ──────────────────────────────────────────────────────────────────────

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/validate — 加购/下单前校验直播价与配额。
 *
 * body: items([{productId, quantity}]) 或 productId + quantity（缺省 1）。
 * 校验项：场次直播中（LS_LIVE 且在直播价生效窗口 actualStartDate..actualEndDate 内）、
 *        商品在小黄车且未 LP_REMOVED、stockQuota-stockSold 余量充足；
 * 通过时返回直播价、原价（ProductPrice DEFAULT_PRICE）与价格依据，供前端/下单链路追溯。
 * 失败码：42211 场次未直播（直播价失效）/ 42212 不在小黄车或已下架 / 42213 配额不足。
 */
Map carpaiLiveValidateCheckout() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        // P2-2：公开写接口限流（按 IP 60 次/10 秒；无 IP 时按场次，Redis 优先/进程内回退）
        String clientIp = parameters.clientIp?.toString()?.trim() ?: null
        Map limited = checkPublicWriteRateLimit('validate', clientIp ?: liveSessionId, 60, '校验请求过于频繁，请稍后再试')
        if (limited != null) return limited
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")

        List<Map> requested = []
        if (parameters.items instanceof Collection && !((Collection) parameters.items).isEmpty()) {
            ((Collection) parameters.items).each { Object raw ->
                if (!(raw instanceof Map)) return
                Map line = (Map) raw
                String productId = line.get('productId')?.toString() ?: line.get('product_id')?.toString()
                if (!productId) return
                BigDecimal qty = line.get('quantity') != null ? new BigDecimal(line.get('quantity').toString()) : BigDecimal.ONE
                requested.add([productId: productId, quantity: qty])
            }
        } else if (parameters.productId) {
            BigDecimal qty = parameters.quantity != null ? new BigDecimal(parameters.quantity.toString()) : BigDecimal.ONE
            requested.add([productId: parameters.productId.toString(), quantity: qty])
        }
        if (requested.isEmpty()) return fail(400, 40001, "缺少 productId 或 items")

        List<Map> items = []
        for (Map req : requested) {
            BigDecimal qty = req.quantity as BigDecimal
            if (qty == null || qty <= BigDecimal.ZERO) {
                return fail(400, 40002, "quantity 必须大于 0: ${req.productId}")
            }
            Map check = checkLiveCheckoutItem(session, req.productId as String, qty)
            if (check.error != null) return check.error
            items.add(check.item)
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        return ok([
                valid          : true,
                liveSessionId  : liveSessionId,
                sessionStatusId: session.getString('statusId'),
                priceWindow    : [
                        start: ts(session.getTimestamp('actualStartDate')),
                        end  : ts(session.getTimestamp('actualEndDate'))
                ],
                checkedAt      : ts(now),
                items          : items
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播价与库存校验失败: ${e.message}")
    }
}

/** 校验单个商品：场次直播窗口 → 小黄车状态 → 配额余量 → 直播价/原价依据 */
private Map checkLiveCheckoutItem(GenericValue session, String productId, BigDecimal qty) {
    String liveSessionId = session.getString('liveSessionId')
    String statusId = session.getString('statusId')
    Timestamp start = session.getTimestamp('actualStartDate')
    Timestamp now = UtilDateTime.nowTimestamp()

    if (!'LS_LIVE'.equals(statusId)) {
        return [error: fail(422, 42211, "直播场次未在直播中（当前 ${statusId}），直播价已失效: ${liveSessionId}")]
    }
    // 生效窗口以 LS_LIVE + actualStartDate 为准（关播即状态非 LS_LIVE；重开播时 actualEndDate 已清空）
    if (start != null && now.before(start)) {
        return [error: fail(422, 42211, "不在直播价生效窗口内: ${liveSessionId}")]
    }

    GenericValue liveProduct = EntityQuery.use(delegator).from('CarpaiLiveProduct')
            .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
    if (liveProduct == null) {
        return [error: fail(422, 42212, "商品不在本场直播小黄车: ${productId}")]
    }
    String lpStatusId = liveProduct.getString('lpStatusId')
    if ('LP_REMOVED'.equals(lpStatusId)) {
        return [error: fail(422, 42212, "小黄车商品已下架: ${productId}")]
    }

    Long stockQuota = liveProduct.getLong('stockQuota')
    long stockSold = liveProduct.getLong('stockSold') ?: 0L
    long independentRemaining = stockQuota != null ? (stockQuota - stockSold) : -1L

    // D4：直播 ATP 软配额。它不是强预留；订单创建仍由 carpaiCreateOrder 同事务硬扣减兜底。
    GenericValue stockPolicy = EntityQuery.use(delegator).from('CarpaiLiveStockPolicy')
            .where('liveProductId', liveProduct.getString('liveProductId')).queryOne()
    String quotaSource = 'INDEPENDENT'
    BigDecimal atpAvailable = null
    long safetyStock = 0L
    String atpFacilityId = null
    boolean quotaDegraded = false
    String quotaReason = null
    Long effectiveRemaining = stockQuota != null ? independentRemaining : null

    if (stockPolicy != null && 'Y'.equalsIgnoreCase(stockPolicy.getString('activeFlag')) &&
            'FACILITY_ATP'.equals(stockPolicy.getString('stockSourceTypeId'))) {
        quotaSource = 'FACILITY_ATP'
        safetyStock = stockPolicy.getLong('safetyStock') ?: 0L
        atpFacilityId = stockPolicy.getString('facilityId')
        if (!atpFacilityId) {
            Map resolved = dispatcher.runSync('carpaiResolveFacilityMapping', [
                    storeId     : session.getString('storeId'),
                    productId   : productId,
                    facilityRole: 'GW',
                    userLogin   : parameters.userLogin
            ])
            if (resolved?.code == 0 && resolved.data instanceof Map) {
                atpFacilityId = resolved.data.facilityId?.toString()
            }
        }
        if (!atpFacilityId) {
            return [error: fail(422, 42258, "直播 ATP 配额未解析到商品仓映射: ${productId}")]
        }
        List<GenericValue> atpRows = EntityQuery.use(delegator).from('InventoryItem')
                .where('productId', productId, 'facilityId', atpFacilityId).queryList()
        atpAvailable = atpRows.collect { GenericValue row ->
            row.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO
        }.inject(BigDecimal.ZERO) { BigDecimal sum, BigDecimal value -> sum.add(value) }
        long atpRemaining = Math.max(0L, atpAvailable.longValue() - safetyStock)
        effectiveRemaining = stockQuota != null ?
                Math.min(independentRemaining, atpRemaining) : atpRemaining
        if (effectiveRemaining < 0L) {
            effectiveRemaining = 0L
        }
    }

    if (effectiveRemaining != null && qty > BigDecimal.valueOf(effectiveRemaining)) {
        String sourceText = quotaSource == 'FACILITY_ATP' ? 'ATP 软配额' : '直播库存配额'
        return [error: fail(422, 42213, "直播${sourceText}不足: ${productId} 剩余 ${effectiveRemaining}，请求 ${qty.stripTrailingZeros().toPlainString()}")]
    }

    BigDecimal livePrice = liveProduct.getBigDecimal('livePrice')
    BigDecimal originalPrice = defaultPriceOf(productId)
    return [item: [
            productId     : productId,
            liveProductId : liveProduct.getString('liveProductId'),
            quantity      : qty,
            livePrice     : livePrice,
            originalPrice : originalPrice,
            effectivePrice: livePrice ?: originalPrice,
            priceSource   : livePrice != null ? 'LIVE_PRICE' : 'DEFAULT_PRICE',
            currencyUomId : liveProduct.getString('currencyUomId') ?: 'CNY',
            stockQuota    : stockQuota,
            stockSold     : stockSold,
            stockRemaining: effectiveRemaining,
            quotaSource   : quotaSource,
            atpFacilityId : atpFacilityId,
            atpAvailable  : atpAvailable,
            safetyStock   : safetyStock,
            quotaDegraded : quotaDegraded,
            quotaReason   : quotaReason,
            hardDeductionAuthority: 'OFBIZ_ORDER_TRANSACTION',
            lpStatusId    : lpStatusId,
            priceWindow   : [start: ts(start), end: ts(session.getTimestamp('actualEndDate'))]
    ]]
}

/**
 * T26 合规拦截：受限类目直播间（categoryRiskLevel=RESTRICTED）必须资质审核通过（QUAL_APPROVED）
 * 才允许开播（carpaiLiveStartSession）与挂车/加品（carpaiLiveAddProduct）；普通类目不受限。
 */
private Map checkQualificationGuard(GenericValue room) {
    if (room == null) return null
    if (!'RESTRICTED'.equals(room.getString('categoryRiskLevel'))) return null
    String qualificationStatusId = room.getString('qualificationStatusId') ?: 'QUAL_PENDING'
    if ('QUAL_APPROVED'.equals(qualificationStatusId)) return null
    return fail(422, 42214, "受限类目直播间未通过资质审核（qualificationStatusId=${qualificationStatusId}），禁止开播/挂车；请在直播间设置登记资质并完成审核")
}

/**
 * 直播价合规：必须 >= 0、不得高于 ProductPrice 原价（禁止虚构原价），
 * 且不得低于/等于进货价（F3 价格守卫；促销/清仓需携带已审批的 priceExceptionId）。
 */
private Map checkLivePriceGuard(String productId, BigDecimal livePrice, String priceExceptionId = null) {
    if (livePrice == null) return null
    if (livePrice < BigDecimal.ZERO) return fail(400, 40002, "livePrice 不能为负数")
    BigDecimal originalPrice = defaultPriceOf(productId)
    if (originalPrice != null && livePrice > originalPrice) {
        return fail(400, 40002, "直播价 ${livePrice.toPlainString()} 不得高于原价 ${originalPrice.toPlainString()}（禁止虚构原价）")
    }
    Map guard
    try {
        guard = dispatcher.runSync('carpaiEvaluatePrice', [
                productId  : productId,
                unitPrice  : livePrice,
                channelType: 'LIVE',
                exceptionId: priceExceptionId,
                userLogin  : parameters.userLogin
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播价成本校验失败: ${e.message}")
    }
    int code = guard.code instanceof Number ? ((Number) guard.code).intValue() : 0
    if (code == 0) {
        return null
    }
    if (code == 40413) {
        // 商品尚未建立产品价基线，无法核算进货价；不阻断挂车，但留痕便于补齐成本模型。
        Debug.logWarning("直播价缺少进货价基线，跳过成本守卫: ${productId}", 'CarpaiLiveServices')
        return null
    }
    int httpStatus = guard.httpResponseStatus instanceof Number ? ((Number) guard.httpResponseStatus).intValue() : 422
    return fail(httpStatus, code, guard.message?.toString() ?: '直播价低于进货价且无有效例外审批')
}

/** 商品当前有效 DEFAULT_PRICE（CNY），用于直播价依据追溯；无价格记录返回 null */
private BigDecimal defaultPriceOf(String productId) {
    if (!productId) return null
    GenericValue price = EntityQuery.use(delegator).from('ProductPrice')
            .where('productId', productId, 'currencyUomId', 'CNY', 'productPriceTypeId', 'DEFAULT_PRICE')
            .filterByDate(UtilDateTime.nowTimestamp(), 'fromDate', 'thruDate')
            .orderBy('-fromDate')
            .queryFirst()
    return price != null ? price.getBigDecimal('price') : null
}

// ──────────────────────────────────────────────────────────────────────
// 5. 互动消息（弹幕 / 机器人回复 / 系统事件）
// ──────────────────────────────────────────────────────────────────────

/**
 * GET /rest/carpai/live/sessions/{liveSessionId}/messages?auditStatusId=MSG_VISIBLE&limit=100
 * 默认只返回 MSG_VISIBLE；auditStatusId=ALL / MSG_PENDING / MSG_BLOCKED 为运营审计视图，需店铺写权限。
 */
Map carpaiLiveListMessages() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, "缺少 liveSessionId")

        String auditStatusId = parameters.auditStatusId ?: 'MSG_VISIBLE'
        if (!'MSG_VISIBLE'.equalsIgnoreCase(auditStatusId)) {
            GenericValue session = findSession(liveSessionId)
            if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
            Map denied = checkStoreWritePermission(session.getString('storeId'))
            if (denied != null) return denied
        }

        Map<String, Object> cond = [liveSessionId: liveSessionId]
        if (!'ALL'.equalsIgnoreCase(auditStatusId)) cond.auditStatusId = auditStatusId
        // P2-15：按 liveMessageId 精确过滤（管理端资源归属校验，避免受 limit/500 条窗口限制）
        if (parameters.liveMessageId) cond.liveMessageId = parameters.liveMessageId.toString()

        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        // P2-1 / O-1：SQL 级分页（最新 limit 条 + 单独计数），不再全量加载
        int total = EntityQuery.use(delegator).from('CarpaiLiveMessage').where(cond).queryCount()
        List<GenericValue> latest = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where(cond).orderBy('-createdDate').maxRows(limit).queryList()
        List<GenericValue> ordered = new ArrayList<GenericValue>(latest)
        Collections.reverse(ordered)
        return ok([items: ordered.collect { messageMap(it) }, count: ordered.size(), total: total])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "查询直播消息失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/messages — 发送消息。
 * body: content(必填，≤500 字), msgType(默认 TEXT), roleTypeId(默认 VIEWER), productId,
 *       partyId(未登录时), guestToken, clientIp(可选，限流维度补充), auditStatusId/filteredFlag(仅非观众角色可显式指定)
 * 观众匿名（guestToken）可发：按 guest/party + 场次维度限流（429/42901），内容超长拒绝（400/40002）；
 * 审核模式取房间 moderationMode：AUTO_VISIBLE 敏感词命中→MSG_BLOCKED，否则 MSG_VISIBLE；
 * PRE_MODERATE 观众消息一律 MSG_PENDING，由 carpaiLiveModerateMessage 审核后可见。
 * 安全约束（T30）：非观众角色（ROBOT/HOST/SYSTEM）需通过店铺写权限校验，防止伪造角色绕过限流/审核；
 * 观众身份以请求体 guestToken/partyId 为准（前台经服务端代理转发，调用方 JWT 不得覆盖观众身份）。
 * 注意：机器人自动应答由 Agent/编排层调用本服务并传 roleTypeId=ROBOT，本服务不内置大模型。
 */
Map carpaiLivePostMessage() {
    try {
        String liveSessionId = parameters.liveSessionId
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")

        String content = parameters.content?.toString()
        if (!content?.trim()) return fail(400, 40001, "缺少 content")
        if (content.length() > 500) {
            return fail(400, 40002, "消息内容过长（最多 500 字，当前 ${content.length()} 字）")
        }

        String roleTypeId = parameters.roleTypeId ?: 'VIEWER'
        if (!(roleTypeId in ['VIEWER', 'ROBOT', 'HOST', 'SYSTEM'])) {
            return fail(400, 40002, "roleTypeId 非法: ${roleTypeId}")
        }
        boolean audience = !(roleTypeId in ['ROBOT', 'HOST', 'SYSTEM'])
        if (!audience) {
            Map deniedRole = checkStoreWritePermission(session.getString('storeId'))
            if (deniedRole != null) return deniedRole
        }
        String partyId
        String guestToken
        if (audience) {
            partyId = parameters.partyId ?: null
            guestToken = partyId == null ? (parameters.guestToken ?: null) : null
        } else {
            partyId = currentUserLoginId() ?: parameters.partyId ?: null
            guestToken = null
        }

        if (audience) {
            String clientIp = parameters.clientIp?.toString()?.trim() ?: null
            String actorKey = guestToken ?: partyId ?: (clientIp ?: (currentUserLoginId() ?: 'anonymous'))
            Map limited = checkMessageRateLimit(liveSessionId, actorKey, clientIp)
            if (limited != null) return limited
        }

        String auditStatusId
        String filteredFlag
        if (audience) {
            GenericValue room = findRoom(session.getString('liveRoomId'))
            String mode = room?.getString('moderationMode') ?: 'AUTO_VISIBLE'
            boolean sensitive = hitsModerationWords(room, content)
            filteredFlag = sensitive ? 'Y' : 'N'
            if ('PRE_MODERATE'.equals(mode)) {
                auditStatusId = 'MSG_PENDING'
            } else {
                auditStatusId = sensitive ? 'MSG_BLOCKED' : 'MSG_VISIBLE'
            }
        } else {
            auditStatusId = parameters.auditStatusId ?: 'MSG_VISIBLE'
            filteredFlag = parameters.filteredFlag ?: 'N'
        }

        String messageId = (!audience && parameters.liveMessageId) ? parameters.liveMessageId.toString() : delegator.getNextSeqId('CarpaiLiveMessage')
        if (!audience && parameters.liveMessageId) {
            GenericValue existingMsg = EntityQuery.use(delegator).from('CarpaiLiveMessage').where('liveMessageId', messageId).queryOne()
            if (existingMsg != null) return fail(409, 40901, "消息 ID 已存在: ${messageId}")
        }
        // R-07：落库前对手机号/身份证等个人敏感信息做掩码（返回与审计导出均不泄露明文）
        String safeContent = maskPersonalInfo(content)
        // R-04：AI 隐式标识；非观众消息允许调用方显式传 provider/model/latency，ROBOT 默认标记为 AI 生成
        String aiGeneratedFlag = audience ? 'N' : (parameters.aiGeneratedFlag?.toString() ?: ('ROBOT'.equals(roleTypeId) ? 'Y' : 'N'))
        String aiProvider = audience ? null : (parameters.aiProvider?.toString() ?: ('ROBOT'.equals(roleTypeId) ? 'robot-message' : null))
        String aiModel = audience ? null : (parameters.aiModel?.toString() ?: null)
        Long aiLatencyMs = null
        if (!audience && parameters.aiLatencyMs != null) {
            try { aiLatencyMs = parameters.aiLatencyMs.toString() as Long } catch (Exception ignored) { }
        }
        // 阶段 2 契约化：弹幕语言检测/回复语言/译文（供运营审核台看外语弹幕译文；locale 须在平台语种白名单内）
        String detectedLocale = parameters.detectedLocale?.toString()?.trim() ?: null
        String replyLocale = parameters.replyLocale?.toString()?.trim() ?: null
        if (detectedLocale && !isValidLocale(detectedLocale)) return fail(422, 42262, "不支持的 detectedLocale: ${detectedLocale}")
        if (replyLocale && !isValidLocale(replyLocale)) return fail(422, 42262, "不支持的 replyLocale: ${replyLocale}")
        Map<String, Object> fields = [
                liveMessageId  : messageId,
                liveSessionId  : liveSessionId,
                liveRoomId     : session.getString('liveRoomId'),
                partyId        : partyId,
                guestToken     : guestToken,
                roleTypeId     : roleTypeId,
                msgType        : parameters.msgType ?: 'TEXT',
                content        : safeContent,
                productId      : parameters.productId ?: null,
                auditStatusId  : auditStatusId,
                filteredFlag   : filteredFlag,
                aiGeneratedFlag: aiGeneratedFlag,
                aiProvider     : aiProvider,
                aiModel        : aiModel,
                aiLatencyMs    : aiLatencyMs,
                detectedLocale : detectedLocale,
                replyLocale    : replyLocale,
                translatedText : parameters.translatedText ?: null,
                createdDate    : UtilDateTime.nowTimestamp(),
        ]
        delegator.create('CarpaiLiveMessage', fields)
        invalidateLiveStateCache(liveSessionId)
        return ok(messageMap(EntityQuery.use(delegator).from('CarpaiLiveMessage').where('liveMessageId', messageId).queryOne()), 201)
    } catch (Exception e) {
        if (isUniqueViolation(e, 'pk_carpai_live_message')) {
            return fail(409, 40901, "消息 ID 已存在")
        }
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "发送直播消息失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/messages/{liveMessageId}/moderate — 弹幕人工审核（通过/拦截）。
 * body: action=APPROVE|BLOCK（或直接传 auditStatusId=MSG_VISIBLE|MSG_BLOCKED）。
 * 写 auditStatusId + auditedByUserLogin + auditedDate；需店铺写权限。
 */
Map carpaiLiveModerateMessage() {
    try {
        String liveMessageId = parameters.liveMessageId
        if (!liveMessageId) return fail(400, 40001, "缺少 liveMessageId")
        GenericValue message = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveMessageId', liveMessageId).queryOne()
        if (message == null) return fail(404, 40407, "直播消息不存在: ${liveMessageId}")

        GenericValue session = findSession(message.getString('liveSessionId'))
        String storeId = session?.getString('storeId')
        if (!storeId) {
            GenericValue room = findRoom(message.getString('liveRoomId'))
            storeId = room?.getString('storeId')
        }
        Map denied = checkStoreWritePermission(storeId)
        if (denied != null) return denied

        String action = parameters.action?.toString()?.toUpperCase()
        String targetStatus = parameters.auditStatusId?.toString()?.toUpperCase()
        if (action) {
            if ('APPROVE'.equals(action)) targetStatus = 'MSG_VISIBLE'
            else if ('BLOCK'.equals(action)) targetStatus = 'MSG_BLOCKED'
            else return fail(400, 40002, "action 非法（仅支持 APPROVE / BLOCK）: ${action}")
        }
        if (!(targetStatus in ['MSG_VISIBLE', 'MSG_BLOCKED'])) {
            return fail(400, 40002, "审核目标状态非法（仅支持 MSG_VISIBLE / MSG_BLOCKED）: ${targetStatus}")
        }

        message.setString('auditStatusId', targetStatus)
        if ('MSG_BLOCKED'.equals(targetStatus)) message.setString('filteredFlag', 'Y')
        message.setString('auditedByUserLogin', currentUserLoginId())
        message.set('auditedDate', UtilDateTime.nowTimestamp())
        message.store()
        invalidateLiveStateCache(message.getString('liveSessionId'))
        return ok(messageMap(EntityQuery.use(delegator).from('CarpaiLiveMessage').where('liveMessageId', liveMessageId).queryOne()))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "审核直播消息失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 6. 直播券发放记录
// ──────────────────────────────────────────────────────────────────────

/** GET /rest/carpai/live/sessions/{liveSessionId}/coupons */
Map carpaiLiveListCouponGrants() {
    try {
        if (!parameters.liveSessionId) return fail(400, 40001, "缺少 liveSessionId")
        String liveSessionId = parameters.liveSessionId
        int total = EntityQuery.use(delegator).from('CarpaiLiveCouponGrant').where('liveSessionId', liveSessionId).queryCount()
        int limit = Math.min(Math.max((parameters.limit ?: 100) as int, 1), 500)
        int offset = Math.max((parameters.offset ?: 0) as int, 0)
        List<GenericValue> grants = EntityQuery.use(delegator).from('CarpaiLiveCouponGrant')
                .where('liveSessionId', liveSessionId).orderBy('-grantedDate').offset(offset).maxRows(limit).queryList()
        return ok([items: grants.collect { couponGrantMap(it) }, count: grants.size(), total: total])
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

/** GET /rest/carpai/live/robot-configs?storeId= — 需店铺写权限（机器人配置含提示词/MCP 地址/过滤词表） */
Map carpaiLiveListRobotConfigs() {
    try {
        String storeId = parameters.storeId
        if (!storeId) return fail(400, 40001, "缺少 storeId（机器人配置按店铺授权查询）")
        Map denied = checkStoreWritePermission(storeId)
        if (denied != null) return denied
        List<GenericValue> configs = EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
                .where('storeId', storeId).orderBy('-createdDate').queryList()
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
        invalidateAllLiveStateCache()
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
 *       同一订单归属到其它场次 → 409/40901；
 * 下单校验（T9）：场次非直播中（42211）、商品不在小黄车/已下架（42212）、配额不足（42213）整单拒绝。
 */
Map carpaiLiveRecordOrderAttribution() {
    boolean began = false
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

        // 下单校验（T9）：场次仍在直播、商品未下架、配额余量充足，任一不满足整单拒绝
        for (Map.Entry<String, BigDecimal> entry : qtyByProduct.entrySet()) {
            Map check = checkLiveCheckoutItem(session, entry.key, entry.value)
            if (check.error != null) return check.error
        }

        // P2-5：所有校验通过后再开启服务内事务，写入与计数同成同败；失败显式回滚，返回正常 fail 信封
        began = TransactionUtil.begin()
        writeOrderAttr(orderId, 'LIVE_SESSION_ID', liveSessionId, 'CarpAI live session attribution')
        writeOrderAttr(orderId, 'LIVE_ROOM_ID', liveRoomId, 'CarpAI live room attribution')
        writeOrderAttr(orderId, 'LIVE_ANCHOR_TYPE', anchorType, 'CarpAI live anchor type')

        List<Map> updatedItems = []
        List<String> warnings = []
        Map quotaError = null
        qtyByProduct.keySet().each { String productId ->
            if (quotaError != null) return
            BigDecimal qty = qtyByProduct[productId] ?: BigDecimal.ZERO
            BigDecimal amount = amountByProduct[productId] ?: BigDecimal.ZERO
            // P2-5：条件 UPDATE 原子累加并在同一行锁内校验配额，避免并发读改写丢计数/超卖
            int updated = incrementLiveProductAtomic(liveSessionId, productId, qty.longValue(), amount)
            GenericValue liveProduct = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                    .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
            if (liveProduct == null) {
                warnings.add("商品 ${productId} 不在本场直播小黄车，已跳过归因计数")
                return
            }
            if (updated == 0) {
                quotaError = fail(422, 42213, "直播库存配额不足: ${productId}")
                return
            }
            updatedItems.add([
                    liveProductId: liveProduct.getString('liveProductId'),
                    productId    : productId,
                    quantity     : qty,
                    amount       : amount,
                    orderCount   : liveProduct.getLong('orderCount') ?: 0L,
                    stockSold    : liveProduct.getLong('stockSold') ?: 0L,
                    gmvAmount    : liveProduct.getBigDecimal('gmvAmount') ?: BigDecimal.ZERO
            ])
        }
        if (quotaError != null) {
            if (began) {
                // 传入非空异常避免 TransactionUtil 将 null 视为意外错误并打印 ERROR 堆栈（P2-27）
                try { TransactionUtil.rollback(true, '直播库存配额不足回滚', new IllegalStateException("直播库存配额不足: ${productId}")) } catch (Exception ignored) {}
                began = false
            }
            return quotaError
        }

        TransactionUtil.commit(began)
        began = false
        invalidateLiveStateCache(liveSessionId)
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
        if (began) {
            try { TransactionUtil.rollback(true, 'carpaiLiveRecordOrderAttribution', e) } catch (Exception ignored) {}
        }
        if (isUniqueViolation(e, 'order_attribute')) {
            return fail(409, 40901, "订单 ${parameters.orderId ?: parameters.channelOrderId} 正在/已被其他请求归因，请重试确认")
        }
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
    boolean began = false
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        // P2-5：先开启事务并锁住本场小黄车行，再读归因订单重算写回，避免与并发归因互相覆盖
        began = TransactionUtil.begin()
        lockLiveSessionProducts(liveSessionId)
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
        TransactionUtil.commit(began)
        began = false
        invalidateLiveStateCache(liveSessionId)
        return ok([
                liveSessionId   : liveSessionId,
                attributedOrders: orderIds.size(),
                items           : resultItems,
                reconciledAt    : ts(UtilDateTime.nowTimestamp())
        ])
    } catch (Exception e) {
        if (began) {
            try { TransactionUtil.rollback(true, 'carpaiLiveReconcileCounts', e) } catch (Exception ignored) {}
        }
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播计数校准失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 9. 直播转化漏斗与复盘统计（T12）
// ──────────────────────────────────────────────────────────────────────

/**
 * GET /rest/carpai/live/sessions/{liveSessionId}/analytics — 单场次转化漏斗与复盘统计。
 * 数据口径：观看/点赞取 CarpaiLiveSession；消息取 CarpaiLiveMessage；点击/订单/GMV 取 CarpaiLiveProduct
 * 累加计数（可由 reconcile 按 OrderAttribute 归因订单重算）；归因订单数取 OrderAttribute(LIVE_SESSION_ID)；
 * 券取 CarpaiLiveCouponGrant。响应带 caliber 口径说明与 calibratedAt 校准时间（本次统计生成时间）。
 */
Map carpaiLiveSessionAnalytics() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        List<GenericValue> messages = EntityQuery.use(delegator).from('CarpaiLiveMessage')
                .where('liveSessionId', liveSessionId).queryList()
        Map<String, Long> msgByRole = [VIEWER: 0L, ROBOT: 0L, HOST: 0L, SYSTEM: 0L]
        Map<String, Long> msgByAudit = [MSG_VISIBLE: 0L, MSG_PENDING: 0L, MSG_BLOCKED: 0L]
        messages.each { GenericValue m ->
            String role = m.getString('roleTypeId') ?: 'VIEWER'
            msgByRole[role] = (msgByRole[role] ?: 0L) + 1L
            String audit = m.getString('auditStatusId') ?: 'MSG_VISIBLE'
            msgByAudit[audit] = (msgByAudit[audit] ?: 0L) + 1L
        }

        List<GenericValue> liveProducts = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveSessionId', liveSessionId).orderBy('displaySeq').queryList()
        long totalClicks = 0L
        long totalOrders = 0L
        BigDecimal totalGmv = BigDecimal.ZERO
        List<Map> productRows = []
        liveProducts.each { GenericValue lp ->
            long clicks = lp.getLong('clickCount') ?: 0L
            long orders = lp.getLong('orderCount') ?: 0L
            BigDecimal gmv = lp.getBigDecimal('gmvAmount') ?: BigDecimal.ZERO
            Long quota = lp.getLong('stockQuota')
            long sold = lp.getLong('stockSold') ?: 0L
            totalClicks += clicks
            totalOrders += orders
            totalGmv = totalGmv.add(gmv)
            productRows.add([
                    liveProductId    : lp.getString('liveProductId'),
                    productId        : lp.getString('productId'),
                    livePrice        : lp.getBigDecimal('livePrice'),
                    lpStatusId       : lp.getString('lpStatusId'),
                    clickCount       : clicks,
                    orderCount       : orders,
                    gmvAmount        : gmv,
                    stockQuota       : quota,
                    stockSold        : sold,
                    stockRemaining   : quota != null ? (quota - sold) : null,
                    clickToOrderRate : clicks > 0 ? round4(BigDecimal.valueOf(orders).divide(BigDecimal.valueOf(clicks), 6, RoundingMode.HALF_UP)) : null
            ])
        }

        long attributedOrders = EntityQuery.use(delegator).from('OrderAttribute')
                .where('attrName', 'LIVE_SESSION_ID', 'attrValue', liveSessionId).queryCount()

        List<GenericValue> grants = EntityQuery.use(delegator).from('CarpaiLiveCouponGrant')
                .where('liveSessionId', liveSessionId).queryList()
        Map<String, Long> couponByStatus = [CG_GRANTED: 0L, CG_CLAIMED: 0L, CG_USED: 0L, CG_EXPIRED: 0L]
        grants.each { GenericValue g ->
            String st = g.getString('grantStatusId') ?: 'CG_GRANTED'
            couponByStatus[st] = (couponByStatus[st] ?: 0L) + 1L
        }
        long couponTotal = grants.size()
        long couponClaimed = (couponByStatus.CG_CLAIMED ?: 0L) + (couponByStatus.CG_USED ?: 0L)
        long couponUsed = couponByStatus.CG_USED ?: 0L

        long totalView = session.getLong('totalViewCount') ?: 0L
        long peakView = session.getLong('peakViewerCount') ?: 0L
        long likeCount = session.getLong('likeCount') ?: 0L
        long messageCount = messages.size() as long

        List<Map> funnel = [
                [stage: 'VIEW', value: totalView, unit: 'PV'],
                [stage: 'MESSAGE', value: messageCount, unit: '条', conversionFromPrev: totalView > 0 ? round4(BigDecimal.valueOf(messageCount).divide(BigDecimal.valueOf(totalView), 6, RoundingMode.HALF_UP)) : null],
                [stage: 'CLICK', value: totalClicks, unit: '次', conversionFromPrev: messageCount > 0 ? round4(BigDecimal.valueOf(totalClicks).divide(BigDecimal.valueOf(messageCount), 6, RoundingMode.HALF_UP)) : null],
                [stage: 'ORDER', value: totalOrders, unit: '单', conversionFromPrev: totalClicks > 0 ? round4(BigDecimal.valueOf(totalOrders).divide(BigDecimal.valueOf(totalClicks), 6, RoundingMode.HALF_UP)) : null],
                [stage: 'GMV', value: totalGmv, unit: 'CNY']
        ]

        return ok([
                liveSessionId   : liveSessionId,
                session         : sessionMap(session),
                generatedAt     : ts(UtilDateTime.nowTimestamp()),
                calibratedAt    : ts(UtilDateTime.nowTimestamp()),
                summary         : [
                        totalViewCount     : totalView,
                        peakViewerCount    : peakView,
                        likeCount          : likeCount,
                        messageCount       : messageCount,
                        clickCount         : totalClicks,
                        orderCount         : totalOrders,
                        gmvAmount          : totalGmv,
                        attributedOrders   : attributedOrders,
                        avgOrderValue      : totalOrders > 0 ? totalGmv.divide(BigDecimal.valueOf(totalOrders), 2, RoundingMode.HALF_UP) : BigDecimal.ZERO,
                        clickToOrderRate   : totalClicks > 0 ? round4(BigDecimal.valueOf(totalOrders).divide(BigDecimal.valueOf(totalClicks), 6, RoundingMode.HALF_UP)) : null,
                        couponGrantCount   : couponTotal,
                        couponClaimedCount : couponClaimed,
                        couponUsedCount    : couponUsed,
                        couponClaimRate    : couponTotal > 0 ? round4(BigDecimal.valueOf(couponClaimed).divide(BigDecimal.valueOf(couponTotal), 6, RoundingMode.HALF_UP)) : null,
                        couponUseRate      : couponClaimed > 0 ? round4(BigDecimal.valueOf(couponUsed).divide(BigDecimal.valueOf(couponClaimed), 6, RoundingMode.HALF_UP)) : null
                ],
                messages        : [
                        total         : messageCount,
                        byRoleType    : msgByRole,
                        byAuditStatus : msgByAudit
                ],
                products        : productRows,
                coupons         : [
                        total   : couponTotal,
                        byStatus: couponByStatus
                ],
                funnel          : funnel,
                caliber         : liveAnalyticsCaliber()
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播场次复盘统计失败: ${e.message}")
    }
}

/**
 * GET /rest/carpai/live/analytics/overview?storeId=&liveRoomId= — 房间/店铺维度汇总列表（管理端看板/直播广场）。
 * 不带过滤时为全量（仅 admin）；带 storeId 或 liveRoomId 时校验该店铺写权限。
 */
Map carpaiLiveOverviewAnalytics() {
    try {
        Map<String, Object> cond = [:]
        if (parameters.storeId) cond.storeId = parameters.storeId
        if (parameters.liveRoomId) cond.liveRoomId = parameters.liveRoomId
        String storeIdForPerm = parameters.storeId
        if (!storeIdForPerm && parameters.liveRoomId) {
            GenericValue room = findRoom(parameters.liveRoomId)
            storeIdForPerm = room?.getString('storeId')
        }
        Map denied = checkStoreWritePermission(storeIdForPerm)
        if (denied != null) return denied

        List<GenericValue> sessions = EntityQuery.use(delegator).from('CarpaiLiveSession')
                .where(cond).orderBy('-scheduledStartDate').queryList()
        List<String> sessionIds = sessions.collect { it.getString('liveSessionId') }.findAll { it }
        List<GenericValue> products = []
        List<GenericValue> messages = []
        List<GenericValue> grants = []
        List<GenericValue> attrs = []
        if (!sessionIds.isEmpty()) {
            EntityCondition sesCond = EntityCondition.makeCondition('liveSessionId', EntityOperator.IN, sessionIds)
            products = EntityQuery.use(delegator).from('CarpaiLiveProduct').where(sesCond).queryList()
            messages = EntityQuery.use(delegator).from('CarpaiLiveMessage').where(sesCond).queryList()
            grants = EntityQuery.use(delegator).from('CarpaiLiveCouponGrant').where(sesCond).queryList()
            attrs = EntityQuery.use(delegator).from('OrderAttribute')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('attrName', 'LIVE_SESSION_ID'),
                            EntityCondition.makeCondition('attrValue', EntityOperator.IN, sessionIds)
                    ], EntityOperator.AND)).queryList()
        }

        Map<String, Map<String, Object>> bySession = [:]
        sessionIds.each { String sid -> bySession[sid] = [messageCount: 0L, clickCount: 0L, orderCount: 0L, gmvAmount: BigDecimal.ZERO, couponGrantCount: 0L, attributedOrders: 0L] }
        products.each { GenericValue lp ->
            Map b = bySession[lp.getString('liveSessionId')]
            if (b != null) {
                b.clickCount = (b.clickCount as long) + (lp.getLong('clickCount') ?: 0L)
                b.orderCount = (b.orderCount as long) + (lp.getLong('orderCount') ?: 0L)
                b.gmvAmount = (b.gmvAmount as BigDecimal).add(lp.getBigDecimal('gmvAmount') ?: BigDecimal.ZERO)
            }
        }
        messages.each { GenericValue m ->
            Map b = bySession[m.getString('liveSessionId')]
            if (b != null) b.messageCount = (b.messageCount as long) + 1L
        }
        grants.each { GenericValue g ->
            Map b = bySession[g.getString('liveSessionId')]
            if (b != null) b.couponGrantCount = (b.couponGrantCount as long) + 1L
        }
        attrs.each { GenericValue a ->
            Map b = bySession[a.getString('attrValue')]
            if (b != null) b.attributedOrders = (b.attributedOrders as long) + 1L
        }

        long sumView = 0L, sumMessages = 0L, sumClicks = 0L, sumOrders = 0L, sumGrants = 0L, sumAttributed = 0L
        BigDecimal sumGmv = BigDecimal.ZERO
        long liveSessions = 0L
        List<Map> rows = []
        sessions.each { GenericValue s ->
            String sid = s.getString('liveSessionId')
            Map b = bySession[sid] ?: [:]
            long views = s.getLong('totalViewCount') ?: 0L
            if ('LS_LIVE'.equals(s.getString('statusId'))) liveSessions += 1L
            sumView += views
            sumMessages += (b.messageCount as long) ?: 0L
            sumClicks += (b.clickCount as long) ?: 0L
            sumOrders += (b.orderCount as long) ?: 0L
            sumGrants += (b.couponGrantCount as long) ?: 0L
            sumAttributed += (b.attributedOrders as long) ?: 0L
            sumGmv = sumGmv.add((b.gmvAmount as BigDecimal) ?: BigDecimal.ZERO)
            rows.add([
                    liveSessionId   : sid,
                    liveRoomId      : s.getString('liveRoomId'),
                    storeId         : s.getString('storeId'),
                    statusId        : s.getString('statusId'),
                    actualStartDate : ts(s.getTimestamp('actualStartDate')),
                    actualEndDate   : ts(s.getTimestamp('actualEndDate')),
                    totalViewCount  : views,
                    peakViewerCount : s.getLong('peakViewerCount') ?: 0L,
                    messageCount    : (b.messageCount as long) ?: 0L,
                    clickCount      : (b.clickCount as long) ?: 0L,
                    orderCount      : (b.orderCount as long) ?: 0L,
                    gmvAmount       : (b.gmvAmount as BigDecimal) ?: BigDecimal.ZERO,
                    couponGrantCount: (b.couponGrantCount as long) ?: 0L,
                    attributedOrders: (b.attributedOrders as long) ?: 0L
            ])
        }

        return ok([
                filters      : [storeId: parameters.storeId ?: null, liveRoomId: parameters.liveRoomId ?: null],
                generatedAt  : ts(UtilDateTime.nowTimestamp()),
                calibratedAt : ts(UtilDateTime.nowTimestamp()),
                totals       : [
                        sessionCount     : sessions.size(),
                        liveSessionCount : liveSessions,
                        totalViewCount   : sumView,
                        messageCount     : sumMessages,
                        clickCount       : sumClicks,
                        orderCount       : sumOrders,
                        gmvAmount        : sumGmv,
                        couponGrantCount : sumGrants,
                        attributedOrders : sumAttributed
                ],
                sessions     : rows,
                caliber      : liveAnalyticsCaliber()
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "直播复盘汇总查询失败: ${e.message}")
    }
}

/** 统计口径说明（写入契约，TR-12.2 运营可解释） */
private Map liveAnalyticsCaliber() {
    return [
            viewers         : 'CarpaiLiveSession.totalViewCount / peakViewerCount / likeCount（观众端上报累计）',
            messages        : 'CarpaiLiveMessage 按场次聚合（含全部审核状态，另给 byAuditStatus 拆分）',
            clicks          : 'CarpaiLiveProduct.clickCount 累加',
            orders          : 'CarpaiLiveProduct.orderCount 累加（归因写入，可按 reconcile 重算）',
            gmv             : 'CarpaiLiveProduct.gmvAmount 累加（订单行 unitPrice × quantity，不含运费/税）',
            attributedOrders: 'OrderAttribute(attrName=LIVE_SESSION_ID) 订单数',
            coupons         : 'CarpaiLiveCouponGrant 按 grantStatusId 聚合（claimed=CG_CLAIMED+CG_USED，used=CG_USED）',
            reconcile       : '调用 POST /live/sessions/{id}/reconcile 可按归因订单重算 orderCount/stockSold/gmvAmount'
    ]
}

private BigDecimal round4(BigDecimal value) {
    if (value == null) return null
    return value.setScale(4, RoundingMode.HALF_UP)
}

// ──────────────────────────────────────────────────────────────────────
// 10. 机器人应答与 cue 主动讲解编排（T10）
// ──────────────────────────────────────────────────────────────────────

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/robot/reply — 机器人应答编排（薄编排层）。
 * body: content(观众问题，必填), guestToken, partyId, provider(auto|local|mcp，默认 auto)
 * 流程：取房间机器人配置 → 装配本场商品/价格/库存/cue/券事实（工具取数快照）→
 *      MCP tools/call（robotConfig.agentEndpoint 或 CARPAI_MCP_ENDPOINT 为 http(s) 时）→
 *      未配置/失败自动降级本地确定性应答 → 敏感词过滤 → 追加 AI 标识 → 落 ROBOT 消息（filteredFlag=Y）。
 */
Map carpaiLiveRobotReply() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map deniedReply = checkStoreWritePermission(session.getString('storeId'))
        if (deniedReply != null) return deniedReply
        String question = parameters.content?.toString()?.trim()
        if (!question) return fail(400, 40001, '缺少 content')
        // 阶段 2 契约化：观众 locale（策略 A 回复语言）。缺省跟随房间机器人配置；显式传入须在平台语种白名单内。
        // 入参键为 requestLocale（servicedef 同步改名）：dispatcher 会向上下文注入 java.util.Locale 类型的 "locale" 键，
        // 声明 String IN 同名入参会在 makeValid 处抛类型异常（CI carpailivesvc 实测）
        String requestLocale = parameters.requestLocale?.toString()?.trim()
        if (requestLocale && !isValidLocale(requestLocale)) {
            return fail(422, 42262, "不支持的 locale: ${requestLocale}")
        }

        GenericValue room = findRoom(session.getString('liveRoomId'))
        GenericValue robotConfig = findRobotConfig(room)
        String aiLabelText = robotConfig?.getString('aiLabelText') ?: '本直播间由 AI 虚拟主播提供讲解'
        String moderationWords = robotConfig?.getString('moderationWords') ?: '最先进,最好,第一,国家级,顶级,绝无仅有,100%'
        String localeId = requestLocale ?: (robotConfig?.getString('localeId') ?: 'zh-CN')

        List<Map> products = buildLiveProductFacts(liveSessionId)
        List<Map> cues = buildLiveCueFacts(liveSessionId)
        // 阶段 2：为上下文中的 cue 装配已发布（REVIEWED/PUBLISHED）的目标语译文，供 MCP/编排层做多语应答
        List<Map> cueI18n = loadPublishedCueI18n(cues.collect { it.scriptCueId?.toString() }.findAll { it }, localeId)
        List<Map> coupons = extractCouponHints(cues)
        Map context = [
                liveSessionId: liveSessionId,
                question     : question,
                locale       : localeId,
                robot        : robotConfig == null ? null : [
                        robotConfigId : robotConfig.getString('robotConfigId'),
                        agentId       : robotConfig.getString('agentId'),
                        modelName     : robotConfig.getString('modelName'),
                        promptTemplate: robotConfig.getString('promptTemplate'),
                        knowledgeScope: robotConfig.getString('knowledgeScope')
                ],
                products     : products,
                cues         : cues,
                cueI18n      : cueI18n
        ]

        String providerPref = (parameters.provider ?: 'auto').toString().toLowerCase()
        String endpoint = liveMcpEndpoint(robotConfig)
        String apiKey = liveReadConfig('carpai.live.mcp.api-key', '')
        String toolName = liveReadConfig('carpai.live.mcp.tool', 'live_guide_reply') ?: 'live_guide_reply'
        long timeoutMs = 5000L
        try { timeoutMs = liveReadConfig('carpai.live.mcp.timeout-ms', '5000') as Long } catch (Exception ignored) { }

        long startedAt = System.currentTimeMillis()
        String provider = 'local'
        boolean fallback = false
        String fallbackReason = null
        String replyText = null
        String replyProductId = null

        if (providerPref != 'local') {
            if (!endpoint) {
                if ('mcp'.equals(providerPref)) {
                    fallback = true
                    fallbackReason = '未配置可用的 MCP endpoint（agentEndpoint 非 http(s) 且 CARPAI_MCP_ENDPOINT 为空）'
                }
            } else {
                try {
                    Map mcp = mcpLiveGuideCall(endpoint, apiKey, toolName, timeoutMs, liveSessionId, question, context)
                    if (mcp?.text) {
                        replyText = mcp.text.toString()
                        replyProductId = mcp.productId?.toString()
                        provider = 'mcp'
                    } else {
                        fallback = true
                        fallbackReason = 'MCP 返回空文本'
                    }
                } catch (Exception ex) {
                    fallback = true
                    fallbackReason = "MCP 调用失败: ${ex.message}"
                    Debug.logWarning("live robot MCP fallback: ${ex.message}", 'CarpaiLiveServices')
                }
            }
        }
        if (!replyText) {
            Map local = localLiveGuideReply(question, products, coupons)
            replyText = local.text.toString()
            if (!replyProductId) replyProductId = local.productId?.toString()
        }

        Map filteredResult = filterLiveModeration(replyText, moderationWords)
        String safeText = maskPersonalInfo(filteredResult.text.toString())
        if (!safeText.contains(aiLabelText)) {
            safeText = safeText.trim() + "（${aiLabelText}）"
        }
        long latencyMs = Math.max(0L, System.currentTimeMillis() - startedAt)
        String aiModel = robotConfig?.getString('modelName') ?: (provider == 'local' ? 'carpai-local-rag' : null)

        String messageId = delegator.getNextSeqId('CarpaiLiveMessage')
        delegator.create('CarpaiLiveMessage', [
                liveMessageId  : messageId,
                liveSessionId  : liveSessionId,
                liveRoomId     : session.getString('liveRoomId'),
                partyId        : currentUserLoginId() ?: parameters.partyId ?: null,
                guestToken     : null,
                roleTypeId     : 'ROBOT',
                msgType        : 'TEXT',
                content        : safeText,
                productId      : replyProductId ?: null,
                auditStatusId  : 'MSG_VISIBLE',
                filteredFlag   : 'Y',
                aiGeneratedFlag: 'Y',
                aiProvider     : provider,
                aiModel        : aiModel,
                aiLatencyMs    : latencyMs,
                replyLocale    : localeId,
                createdDate    : UtilDateTime.nowTimestamp(),
        ])

        return ok([
                liveSessionId : liveSessionId,
                replyMessageId: messageId,
                reply         : safeText,
                locale        : localeId,
                provider      : provider,
                fallback      : fallback,
                fallbackReason: fallbackReason,
                filtered      : filteredResult.filtered,
                aiLabelText   : aiLabelText,
                productId     : replyProductId ?: null,
                robotConfigId : robotConfig?.getString('robotConfigId'),
                toolCalls     : [
                        [tool: 'carpaiLiveProductFacts', args: [liveSessionId: liveSessionId], result: [count: products.size(), products: products]],
                        [tool: 'carpaiLiveCueFacts', args: [liveSessionId: liveSessionId], result: [count: cues.size(), coupons: coupons]],
                        [tool: provider == 'mcp' ? toolName : 'localLiveGuideReply', args: [question: question], result: [provider: provider]]
                ]
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "机器人应答失败: ${e.message}")
    }
}

/**
 * POST /rest/carpai/live/sessions/{liveSessionId}/cues/{scriptCueId}/run — 执行讲解 cue（主动讲解）。
 * body: force(已播放是否重播), partyId(发券对象), content(可选，覆盖话术)
 * 动作：按 cue 生成/取用话术 → 敏感词过滤 + AI 标识 → 落 ROBOT 消息 →
 *      PRODUCT_CARD 置小黄车商品 LP_PINNED 并返回 PUSH_PRODUCT_CARD；COUPON 解析 actionPayload 发券并返回 PUSH_COUPON；
 *      cue 状态置 CUE_PLAYED（幂等：已播放且未 force 返回 alreadyPlayed=true）。
 */
Map carpaiLiveRunCue() {
    try {
        String liveSessionId = parameters.liveSessionId
        if (!liveSessionId) return fail(400, 40001, '缺少 liveSessionId')
        GenericValue session = findSession(liveSessionId)
        if (session == null) return fail(404, 40403, "直播场次不存在: ${liveSessionId}")
        Map denied = checkStoreWritePermission(session.getString('storeId'))
        if (denied != null) return denied

        GenericValue cue = null
        if (parameters.scriptCueId) {
            cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                    .where('scriptCueId', parameters.scriptCueId, 'liveSessionId', liveSessionId).queryOne()
        } else if (parameters.cueSeq != null) {
            cue = EntityQuery.use(delegator).from('CarpaiLiveScript')
                    .where('liveSessionId', liveSessionId, 'cueSeq', parameters.cueSeq as Integer).queryOne()
        } else {
            return fail(400, 40001, '缺少 scriptCueId 或 cueSeq')
        }
        if (cue == null) return fail(404, 40408, "直播讲解 cue 不存在: ${parameters.scriptCueId ?: parameters.cueSeq}")

        boolean force = 'true'.equalsIgnoreCase(parameters.force?.toString()) || 'Y'.equalsIgnoreCase(parameters.force?.toString())
        if ('CUE_PLAYED'.equals(cue.getString('cueStatusId')) && !force) {
            return ok([
                    liveSessionId: liveSessionId,
                    scriptCueId  : cue.getString('scriptCueId'),
                    cueSeq       : cue.getInteger('cueSeq'),
                    cueType      : cue.getString('cueType'),
                    alreadyPlayed: true,
                    actions      : []
            ])
        }

        GenericValue room = findRoom(session.getString('liveRoomId'))
        GenericValue robotConfig = findRobotConfig(room)
        String aiLabelText = robotConfig?.getString('aiLabelText') ?: '本直播间由 AI 虚拟主播提供讲解'
        String moderationWords = robotConfig?.getString('moderationWords') ?: '最先进,最好,第一,国家级,顶级,绝无仅有,100%'
        String cueType = cue.getString('cueType') ?: 'TALK'
        String productId = cue.getString('productId')
        List<Map> facts = buildLiveProductFacts(liveSessionId)
        Map productFact = productId ? facts.find { it.productId == productId } : null

        // 阶段 2 契约化：请求指定 locale 时必须提供该语种已审核（REVIEWED/PUBLISHED）译文，
        // 防止未审核机器初翻进入公共播报链路（方案 §6.5 错误码 42221）。缺省不带 locale 时维持源文行为。
        String runLocale = parameters.requestLocale?.toString()?.trim()
        String i18nText = null
        if (runLocale) {
            if (!isValidLocale(runLocale)) return fail(422, 42262, "不支持的 locale: ${runLocale}")
            GenericValue trv = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
                    .where('scriptCueId', cue.getString('scriptCueId'), 'locale', runLocale).queryOne()
            if (trv == null || !(trv.getString('translateStatusId') in ['TRV_REVIEWED', 'TRV_PUBLISHED'])) {
                return fail(422, 42221, "该 cue 缺少 ${runLocale} 已审核译文，禁止未审核播报: ${cue.getString('scriptCueId')}")
            }
            i18nText = trv.getString('cueText')
        }

        String text = parameters.content?.toString()?.trim() ?: (i18nText ?: cue.getString('cueText'))
        if (!text?.trim()) {
            if ('PRODUCT_CARD'.equals(cueType) && productFact != null) {
                text = buildProductCueText(productFact)
            } else if ('COUPON'.equals(cueType)) {
                Map coupon = parseCouponPayload(cue.getString('actionPayload'), cue.getString('cueText'))
                text = coupon?.couponCode
                        ? "本场福利：领取优惠券 ${coupon.couponCode}${coupon.thresholdAmount ? "，满 ${coupon.thresholdAmount} 减 ${coupon.discountAmount}" : ''}，数量有限，点击券包领取。"
                        : "本场优惠券已开放领取，点击屏幕券包查看。"
            } else {
                text = "下面进入下一讲解环节（${cueType}），请关注小黄车与屏幕提示。"
            }
        }
        String safeText = maskPersonalInfo(filterLiveModeration(text, moderationWords).text.toString())
        if (!safeText.contains(aiLabelText)) safeText = safeText.trim() + "（${aiLabelText}）"

        String msgType = 'PRODUCT_CARD'.equals(cueType) ? 'PRODUCT_CARD' : ('COUPON'.equals(cueType) ? 'COUPON' : 'TEXT')
        String messageId = delegator.getNextSeqId('CarpaiLiveMessage')
        delegator.create('CarpaiLiveMessage', [
                liveMessageId  : messageId,
                liveSessionId  : liveSessionId,
                liveRoomId     : session.getString('liveRoomId'),
                partyId        : currentUserLoginId() ?: parameters.partyId ?: null,
                guestToken     : null,
                roleTypeId     : 'ROBOT',
                msgType        : msgType,
                content        : safeText,
                productId      : productId ?: null,
                auditStatusId  : 'MSG_VISIBLE',
                aiGeneratedFlag: 'Y',
                aiProvider     : 'cue',
                aiModel        : null,
                aiLatencyMs    : null,
                filteredFlag : 'Y',
                replyLocale  : runLocale ?: null,
                createdDate  : UtilDateTime.nowTimestamp(),
        ])

        List<Map> actions = []
        if ('PRODUCT_CARD'.equals(cueType) && productFact != null) {
            GenericValue lp = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                    .where('liveSessionId', liveSessionId, 'productId', productId).queryOne()
            boolean pinned = false
            if (lp != null && !'LP_REMOVED'.equals(lp.getString('lpStatusId'))) {
                lp.setString('lpStatusId', 'LP_PINNED')
                lp.store()
                pinned = true
            }
            actions.add([
                    action        : 'PUSH_PRODUCT_CARD',
                    liveProductId : lp?.getString('liveProductId'),
                    productId     : productId,
                    livePrice     : productFact.livePrice,
                    stockRemaining: productFact.stockRemaining,
                    pinned        : pinned
            ])
        }
        if ('COUPON'.equals(cueType)) {
            Map coupon = parseCouponPayload(cue.getString('actionPayload'), cue.getString('cueText'))
            Map couponAction = [action: 'PUSH_COUPON', productPromoId: cue.getString('productPromoId'), couponCode: coupon?.couponCode]
            if (coupon?.couponCode) {
                String grantId = delegator.getNextSeqId('CarpaiLiveCouponGrant')
                delegator.create('CarpaiLiveCouponGrant', [
                        couponGrantId : grantId,
                        liveSessionId : liveSessionId,
                        liveRoomId    : session.getString('liveRoomId'),
                        productPromoId: cue.getString('productPromoId'),
                        couponCode    : coupon.couponCode,
                        partyId       : parameters.partyId ?: null,
                        liveMessageId : messageId,
                        grantStatusId : 'CG_GRANTED',
                        grantedDate   : UtilDateTime.nowTimestamp(),
                ])
                couponAction.couponGrantId = grantId
                couponAction.granted = true
            } else {
                couponAction.granted = false
            }
            actions.add(couponAction)
        }

        cue.setString('cueStatusId', 'CUE_PLAYED')
        cue.store()
        invalidateLiveStateCache(liveSessionId)
        return ok([
                liveSessionId: liveSessionId,
                scriptCueId  : cue.getString('scriptCueId'),
                cueSeq       : cue.getInteger('cueSeq'),
                cueType      : cueType,
                alreadyPlayed: false,
                message      : messageMap(EntityQuery.use(delegator).from('CarpaiLiveMessage').where('liveMessageId', messageId).queryOne()),
                actions      : actions,
                aiLabelText  : aiLabelText
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveServices')
        return fail(500, 50001, "执行直播 cue 失败: ${e.message}")
    }
}

// ── T10 内部辅助 ──

/** 读 carpai-bridge.properties（支持 __ENV__ 前缀从环境变量注入） */
private String liveReadConfig(String key, String fallback = '') {
    String raw = UtilProperties.getPropertyValue('carpai-bridge', key)
    if (raw && raw.startsWith('__ENV__')) {
        String envVal = System.getenv(raw.substring(7))
        return envVal ?: fallback
    }
    if (raw && !raw.trim().isEmpty()) return raw
    return fallback
}

/** MCP endpoint 解析：优先 robotConfig.agentEndpoint（仅 http/https 可调用），否则读配置 */
private String liveMcpEndpoint(GenericValue robotConfig) {
    String endpoint = robotConfig?.getString('agentEndpoint')
    if (endpoint && (endpoint.startsWith('http://') || endpoint.startsWith('https://'))) return endpoint
    String configured = liveReadConfig('carpai.live.mcp.endpoint', '')
    if (configured && (configured.startsWith('http://') || configured.startsWith('https://'))) return configured
    return ''
}

private GenericValue findRobotConfig(GenericValue room) {
    if (room == null) return null
    String robotConfigId = room.getString('robotConfigId')
    if (robotConfigId) {
        GenericValue cfg = EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
                .where('robotConfigId', robotConfigId).queryOne()
        if (cfg != null) return cfg
    }
    return EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
            .where('storeId', room.getString('storeId')).orderBy('-createdDate').queryFirst()
}

/** 本场商品事实（价格/原价/库存/配额），作为 MCP 与本地应答的唯一数据来源 */
private List<Map> buildLiveProductFacts(String liveSessionId) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLiveProduct')
            .where('liveSessionId', liveSessionId).orderBy('displaySeq').queryList()
    List<Map> facts = []
    rows.each { GenericValue lp ->
        String productId = lp.getString('productId')
        GenericValue product = EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()
        Long quota = lp.getLong('stockQuota')
        long sold = lp.getLong('stockSold') ?: 0L
        facts.add([
                productId     : productId,
                productName   : product?.getString('productName') ?: productId,
                categoryId    : product?.getString('primaryProductCategoryId'),
                displaySeq    : lp.getInteger('displaySeq'),
                livePrice     : lp.getBigDecimal('livePrice'),
                originalPrice : defaultPriceOf(productId),
                currencyUomId : lp.getString('currencyUomId') ?: 'CNY',
                stockQuota    : quota,
                stockSold     : sold,
                stockRemaining: quota != null ? Math.max(0L, quota - sold) : null,
                lpStatusId    : lp.getString('lpStatusId')
        ])
    }
    return facts
}

private List<Map> buildLiveCueFacts(String liveSessionId) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLiveScript')
            .where('liveSessionId', liveSessionId).orderBy('cueSeq').queryList()
    return rows.collect { GenericValue c ->
        [
                scriptCueId : c.getString('scriptCueId'),
                cueSeq      : c.getInteger('cueSeq'),
                cueType     : c.getString('cueType'),
                productId   : c.getString('productId'),
                productPromoId: c.getString('productPromoId'),
                cueText     : c.getString('cueText'),
                actionPayload: c.getString('actionPayload'),
                cueStatusId : c.getString('cueStatusId')
        ]
    }
}

/** 批量加载 cue 的已发布译文（REVIEWED/PUBLISHED 且非 STALE），按 scriptCueId → locale → 译文行 */
private List<Map> loadPublishedCueI18n(List<String> scriptCueIds, String locale) {
    if (!scriptCueIds || !locale) return []
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLiveCueI18n')
            .where(EntityCondition.makeCondition([
                    EntityCondition.makeCondition('scriptCueId', EntityOperator.IN, scriptCueIds),
                    EntityCondition.makeCondition('locale', locale),
                    EntityCondition.makeCondition('translateStatusId', EntityOperator.IN,
                            ['TRV_REVIEWED', 'TRV_PUBLISHED']),
            ], EntityOperator.AND)).queryList()
    return rows.collect { GenericValue r ->
        [
                scriptCueId       : r.getString('scriptCueId'),
                locale            : r.getString('locale'),
                cueText           : r.getString('cueText'),
                translateStatusId : r.getString('translateStatusId'),
                ttsAssetUrl       : r.getString('ttsAssetUrl'),
                subtitleUrl       : r.getString('subtitleUrl'),
                durationMs        : r.getLong('durationMs')
        ]
    }
}

private List<Map> extractCouponHints(List<Map> cues) {
    List<Map> coupons = []
    cues.each { Map cue ->
        if (cue.cueType != 'COUPON') return
        Map parsed = parseCouponPayload(cue.actionPayload?.toString(), cue.cueText?.toString())
        if (parsed != null) coupons.add(parsed)
    }
    return coupons
}

private Map parseCouponPayload(String actionPayload, String cueText) {
    if (actionPayload) {
        try {
            Object parsed = new JsonSlurper().parseText(actionPayload)
            if (parsed instanceof Map) return (Map) parsed
        } catch (Exception ignored) {
            // 非 JSON：退回口播文案
        }
    }
    return cueText ? [text: cueText] : null
}

private String buildProductCueText(Map fact) {
    String priceText = fact.livePrice != null ? "直播价 ${formatLivePrice(fact.livePrice)} 元" : "直播价请查看小黄车"
    String originalText = fact.originalPrice != null ? "，原价 ${formatLivePrice(fact.originalPrice)} 元" : ''
    String stockText = fact.stockRemaining != null ? "，本场剩余 ${fact.stockRemaining} 件" : ''
    return "接下来为大家介绍 ${fact.productName}（${fact.productId}）：${priceText}${originalText}${stockText}，点击小黄车即可下单。"
}

/** R-07：对手机号（11 位）与身份证号（18 位）做掩码，返回脱敏后的文本；非字符串原样返回。 */
private String maskPersonalInfo(String text) {
    if (text == null) return null
    String masked = text
    // 18 位身份证：保留前 4 后 4，中间 10 位掩码
    masked = masked.replaceAll(/(?<!\d)(\d{4})\d{10}(\d{3}[\dXx])(?!\d)/, '$1**********$2')
    // 大陆手机号：保留前 3 后 4，中间 4 位掩码
    masked = masked.replaceAll(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/, '$1****$2')
    return masked
}

/** 敏感词/极限词替换为等长星号；返回 [text, filtered] */
private Map filterLiveModeration(String text, String moderationWords) {
    String safe = text
    boolean filtered = false
    parseModerationWords(moderationWords).each { String w ->
        if (w && safe.contains(w)) {
            safe = safe.replace(w, '*' * w.length())
            filtered = true
        }
    }
    return [text: safe, filtered: filtered]
}

private List<String> parseModerationWords(String words) {
    if (!words?.trim()) return []
    return words.replaceAll('[\\[\\]"]', ' ').split(/[,，\n\r]+/).collect { it.trim() }.findAll { it }.unique()
}

private String formatLivePrice(Object price) {
    if (price == null) return ''
    return new BigDecimal(price.toString()).setScale(2, RoundingMode.HALF_UP).toPlainString()
}

/** 本地确定性应答（MCP 未配置/失败兜底）：只使用本场事实，不编造价格库存 */
private Map localLiveGuideReply(String question, List<Map> products, List<Map> coupons) {
    String q = question.trim()
    String ql = q.toLowerCase()
    Map mentioned = detectLiveProduct(question, products)
    String mentionedId = mentioned?.productId?.toString()

    if (q =~ /(?i)^(你好|您好|hi|hello|在吗|在么|主播好)/) {
        return [text: "您好，我是 CarpAI 虚拟主播小C，可以问我本场商品的价格、库存、起订量、发货时效或直播间优惠券～", productId: null]
    }
    if (q =~ /(优惠券|券|满减|优惠|折扣|福利)/) {
        if (!coupons.isEmpty()) {
            List<String> lines = coupons.collect { Map c ->
                if (c.text) return c.text.toString()
                if (c.couponCode && c.thresholdAmount && c.discountAmount) {
                    return "本场可领 ${c.couponCode} 满 ${c.thresholdAmount} 减 ${c.discountAmount} 券，限本场使用，在屏幕券包点击领取，下单自动抵扣"
                }
                if (c.couponCode) return "本场优惠券 ${c.couponCode} 已在屏幕券包开放领取"
                return "本场有直播间专属优惠券，可点击屏幕券包领取"
            }
            return [text: lines.join('；') + '。', productId: mentionedId]
        }
        return [text: "本场优惠券以屏幕下方券包展示为准，领取后下单自动抵扣；也可以告诉我您关注的商品，我帮您确认当前活动。", productId: mentionedId]
    }
    if (q =~ /(多少钱|价格|价钱|怎么卖|报价|价)/) {
        if (mentioned != null) {
            return [text: "${mentioned.productId} 当前直播间专享价为 ${formatLivePrice(mentioned.livePrice)} 元，具体成交价以下单结算页与阶梯报价为准；需要批量锁价可在商品页提交询价或联系客服。", productId: mentionedId]
        }
        if (!products.isEmpty()) {
            List<String> lines = products.take(3).collect { productFactLine(it) }
            return [text: "本场主推商品价格：${lines.join('；')}。点击小黄车对应链接可查看规格与最新价格。", productId: null]
        }
    }
    if (q =~ /(库存|现货|有货|发货|多久到|物流|出库)/) {
        if (mentioned != null) {
            String stockText = mentioned.stockRemaining == null ? '库存以小黄车与客服确认为准' : "直播间配额剩余约 ${mentioned.stockRemaining}（具体单位以商品规格为准）"
            return [text: "${mentioned.productId} ${stockText}；常规规格现货订单一般在确认后 48 小时内安排出库，定制/批量订单的物流时效以工单与客服确认为准。", productId: mentionedId]
        }
        return [text: "本场挂车商品在直播间配额内均有现货或可排产，常规规格现货订单一般在确认后 48 小时内安排出库；具体库存与物流时效请告知商品编号（如 CTN-001），我为您核对，批量订单支持锁价与排期。", productId: null]
    }
    if (q =~ /(?i)(起订|最小起订|moq|多少个起|起批量|批量)/) {
        if (mentioned != null && 'CTN-001'.equals(mentionedId)) {
            return [text: "CTN-001 单个即可下单，批量 1000 个起可享直播间专享价；定制楞型、印刷与更大批量可在下单备注或联系客服获取阶梯报价。", productId: mentionedId]
        }
        if (mentioned != null) {
            return [text: "${mentioned.productId} 的起订量与阶梯价按规格不同，小黄车可直接下单标准规格；工业批量与定制参数请在商品页提交询价，客服会给出 MOQ 与交期。", productId: mentionedId]
        }
        return [text: "标准挂车商品支持单件/小批量直接下单，工业品批量采购与定制规格（楞型、厚度、米数等）支持阶梯报价，请告诉我具体商品编号与采购数量。", productId: null]
    }
    if (mentioned != null) {
        return [text: "${productFactLine(mentioned)}。您可以继续问我它的价格、库存、起订量或发货时效，也可以点开小黄车查看详情。", productId: mentionedId]
    }
    return [text: "收到您的问题，小C已记录～ 我可以解答本场商品（如 CTN-001 纸箱、STL-001 钢板、CBL-001 电缆）的价格、库存、起订量、发货时效和直播间优惠券；涉及定制参数、售后与工单，客服会在直播结束后跟进。", productId: null]
}

private String productFactLine(Map p) {
    String price = p.livePrice != null ? "直播间价 ${formatLivePrice(p.livePrice)} 元" : "直播间专享价请查看小黄车"
    String stockText = p.stockRemaining == null ? "库存请咨询客服" : "直播间配额剩余约 ${p.stockRemaining} 件/米/公斤（以规格单位为准）"
    return "${p.productId} ${price}，${stockText}"
}

private Map detectLiveProduct(String question, List<Map> products) {
    String ql = question.toLowerCase()
    for (Map p : products) {
        String pid = p.productId?.toString()
        if (pid && ql.contains(pid.toLowerCase())) return p
    }
    Map<String, List<String>> categoryKeywords = [
            'CTN-001': ['纸箱', '瓦楞', '包装箱', '纸盒', 'ctn'],
            'STL-001': ['钢板', '钢材', '热轧', '钢卷', 'stl'],
            'CBL-001': ['电缆', '线缆', '电线', '铜芯', 'cbl']
    ]
    for (Map p : products) {
        String pid = p.productId?.toString()
        List<String> kws = categoryKeywords[pid] ?: []
        if (kws.any { ql.contains(it) }) return p
        String name = p.productName?.toString()
        if (name && ql.contains(name.toLowerCase())) return p
    }
    return null
}

/** MCP Streamable HTTP 调用：initialize → notifications/initialized → tools/call */
private Map mcpLiveGuideCall(String endpoint, String apiKey, String toolName, long timeoutMs,
                             String liveSessionId, String question, Map context) {
    def slurper = new JsonSlurper()
    String initBody = JsonOutput.toJson([
            jsonrpc: '2.0', id: 1, method: 'initialize',
            params : [protocolVersion: '2025-03-26', capabilities: [:],
                      clientInfo     : [name: 'sofbiz-ofbiz-live', version: '0.1.0']]
    ])
    Map initResp = mcpPostJson(endpoint, apiKey, null, timeoutMs, initBody, slurper)
    String mcpSessionId = initResp.sessionId?.toString()
    try {
        mcpPostJson(endpoint, apiKey, mcpSessionId, timeoutMs,
                JsonOutput.toJson([jsonrpc: '2.0', method: 'notifications/initialized', params: [:]]), slurper)
    } catch (Exception ignored) {
        // 无握手能力的轻量 JSON-RPC 端点允许跳过 initialized 通知
    }
    String callBody = JsonOutput.toJson([
            jsonrpc: '2.0', id: 2, method: 'tools/call',
            params : [name: toolName, arguments: [sessionId: liveSessionId, question: question, context: context]]
    ])
    Map callResp = mcpPostJson(endpoint, apiKey, mcpSessionId, timeoutMs, callBody, slurper)
    Map rpc = callResp.rpc as Map
    if (rpc == null) throw new IllegalStateException('MCP 响应为空')
    if (rpc.error != null) throw new IllegalStateException("MCP JSON-RPC 错误 ${rpc.error.code}: ${rpc.error.message}")
    Map result = rpc.result instanceof Map ? (Map) rpc.result : null
    if (result == null) throw new IllegalStateException('MCP tools/call 无 result')
    String text = null
    if (result.content instanceof Collection) {
        for (Object c : (Collection) result.content) {
            if (c instanceof Map && 'text'.equals(((Map) c).get('type')) && ((Map) c).get('text')) {
                text = ((Map) c).get('text').toString()
                break
            }
        }
    }
    if (!text && result.text) text = result.text.toString()
    return [text: text, productId: result.productId]
}

private Map mcpPostJson(String endpoint, String apiKey, String mcpSessionId, long timeoutMs, String body, def slurper) {
    HttpURLConnection conn = null
    try {
        conn = (HttpURLConnection) new URL(endpoint).openConnection()
        int timeout = (int) Math.min(timeoutMs > 0 ? timeoutMs : 5000L, 15000L)
        conn.connectTimeout = timeout
        conn.readTimeout = timeout
        conn.requestMethod = 'POST'
        conn.doOutput = true
        conn.setRequestProperty('Content-Type', 'application/json')
        conn.setRequestProperty('Accept', 'application/json, text/event-stream')
        conn.setRequestProperty('User-Agent', 'SOFBiz-CarpAI-Bridge/1.0')
        if (apiKey) conn.setRequestProperty('Authorization', "Bearer ${apiKey}")
        if (mcpSessionId) conn.setRequestProperty('mcp-session-id', mcpSessionId)
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8)
        conn.setFixedLengthStreamingMode(bytes.length)
        conn.outputStream.withStream { it.write(bytes) }
        int status = conn.responseCode
        String respSessionId = conn.getHeaderField('mcp-session-id')
        if (status < 200 || status >= 300) {
            String err = conn.errorStream?.getText('UTF-8') ?: ''
            throw new IllegalStateException("MCP HTTP ${status}: ${err.take(200)}")
        }
        if (status == 202 || status == 204) return [rpc: null, sessionId: respSessionId]
        String contentType = conn.contentType ?: ''
        String raw = conn.inputStream.getText('UTF-8')
        Map rpc = null
        if (contentType.contains('text/event-stream')) {
            List<String> dataLines = raw.readLines().findAll { it.startsWith('data:') }.collect { it.substring(5).trim() }.findAll { it }
            for (String chunk : dataLines) {
                try {
                    Map parsed = (Map) slurper.parseText(chunk)
                    if (parsed.id != null) { rpc = parsed; break }
                    if (rpc == null) rpc = parsed
                } catch (Exception ignored) { }
            }
        } else if (raw?.trim()) {
            rpc = (Map) slurper.parseText(raw)
        }
        return [rpc: rpc, sessionId: respSessionId]
    } finally {
        if (conn != null) {
            try { conn.disconnect() } catch (Exception ignored) { }
        }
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

/**
 * 观众弹幕限流（T11 / O-2 / P2-3）：
 * 1) 优先使用 Redis 共享固定窗口（carpai.live.ratelimit.redis-uri，Lua INCR+EXPIRE 原子计数），多实例一致；
 * 2) Redis 未配置或不可用时回退进程内滑动窗口（UtilCache，单实例）；
 * 维度：guest/party/clientIp 级 5 条/10 秒；场次级 100 条/10 秒；clientIp 级 20 条/10 秒（防 guestToken 轮换绕过）。
 * 超限返回 429/42901。
 */
private Map checkMessageRateLimit(String liveSessionId, String actorKey, String clientIp) {
    Map redisResult = checkRedisMessageRateLimit(liveSessionId, actorKey, clientIp)
    if (redisResult != null) return redisResult.denied as Map
    try {
        def cache = UtilCache.getOrCreateUtilCache('carpai.live.msg.rate', 5000, 5000, 0L, false)
        long now = System.currentTimeMillis()
        synchronized (cache) {
            String actorSlot = "A:${liveSessionId}:${actorKey}"
            String sessionSlot = "S:${liveSessionId}"
            String ipSlot = clientIp ? "I:${liveSessionId}:${clientIp}" : null
            List<Long> actorHits = recentRateHits(cache, actorSlot, now, 10000L)
            if (actorHits.size() >= 5) {
                return fail(429, 42901, "消息发送过于频繁，请稍后再试（每 10 秒最多 5 条）")
            }
            List<Long> sessionHits = recentRateHits(cache, sessionSlot, now, 10000L)
            if (sessionHits.size() >= 100) {
                return fail(429, 42901, "当前直播间弹幕过于频繁，请稍后再试")
            }
            List<Long> ipHits = null
            if (ipSlot) {
                ipHits = recentRateHits(cache, ipSlot, now, 10000L)
                if (ipHits.size() >= 20) {
                    return fail(429, 42901, "当前网络发送弹幕过于频繁，请稍后再试")
                }
            }
            actorHits.add(now)
            sessionHits.add(now)
            cache.put(actorSlot, actorHits, 10000L)
            cache.put(sessionSlot, sessionHits, 10000L)
            if (ipSlot) {
                ipHits.add(now)
                cache.put(ipSlot, ipHits, 10000L)
            }
        }
        return null
    } catch (Exception e) {
        Debug.logWarning(e, 'CarpaiLiveServices')
        return null // 限流组件异常不阻断正常弹幕
    }
}

/** Redis 限流：返回 [denied: map|null]；未配置或连接异常返回 null（调用方回退进程内限流） */
private Map checkRedisMessageRateLimit(String liveSessionId, String actorKey, String clientIp) {
    List<Map> buckets = [
            [key: "carpai:live:rl:${liveSessionId}:actor:${shortHash(actorKey)}".toString(), limit: 5, msg: '消息发送过于频繁，请稍后再试（每 10 秒最多 5 条）'],
            [key: "carpai:live:rl:${liveSessionId}:session".toString(), limit: 100, msg: '当前直播间弹幕过于频繁，请稍后再试'],
    ]
    if (clientIp) {
        buckets.add([key: "carpai:live:rl:${liveSessionId}:ip:${shortHash(clientIp)}".toString(), limit: 20, msg: '当前网络发送弹幕过于频繁，请稍后再试'])
    }
    return checkRedisRateLimitBuckets(buckets)
}

/**
 * Redis 固定窗口计数（Lua INCR+EXPIRE 原子）；返回 [denied: map|null]；未配置/异常返回 null。
 * P2-18：支持 redis:// 与 rediss://（TLS）、user:pass@ ACL AUTH、连接复用（UtilCache 单连接 + 同步），
 * 连续失败 30s 熔断直接回退进程内限流，避免每请求短连接超时放大延迟。
 */
private Map checkRedisRateLimitBuckets(List<Map> buckets) {
    String redisUri = liveReadConfig('carpai.live.ratelimit.redis-uri', '')
    if (!redisUri || !(redisUri.startsWith('redis://') || redisUri.startsWith('rediss://'))) return null
    try {
        def circuit = UtilCache.getOrCreateUtilCache('carpai.live.redis.circuit', 10, 10, 0L, false)
        Object openUntil = circuit.get('openUntil')
        long now = System.currentTimeMillis()
        if (openUntil instanceof Number && now < ((Number) openUntil).longValue()) return null
    } catch (Exception ignored) {
    }
    try {
        String lua = "local c = redis.call('INCR', KEYS[1]); if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return c"
        def connCache = UtilCache.getOrCreateUtilCache('carpai.live.redis.conn', 2, 2, 0L, false)
        Map denied = null
        synchronized (connCache) {
            Map conn = redisEnsureConnection(connCache, redisUri)
            for (Map bucket : buckets) {
                String reply
                try {
                    reply = redisCommand(conn.writer as Writer, conn.reader as BufferedReader, ['EVAL', lua, '1', bucket.key.toString(), '10'])
                } catch (Exception first) {
                    // 复用连接可能被服务端空闲关闭：仅重试当前桶，避免已计数桶被整桶重放多计（P2-24）
                    redisCloseConnection(connCache, conn)
                    conn = redisEnsureConnection(connCache, redisUri)
                    reply = redisCommand(conn.writer as Writer, conn.reader as BufferedReader, ['EVAL', lua, '1', bucket.key.toString(), '10'])
                }
                long count = Long.parseLong(reply)
                if (count > (bucket.limit as long)) {
                    denied = [denied: fail(429, 42901, bucket.msg.toString())]
                    break
                }
            }
        }
        try {
            UtilCache.getOrCreateUtilCache('carpai.live.redis.circuit', 10, 10, 0L, false).remove('openUntil')
        } catch (Exception ignored) {
        }
        return denied != null ? denied : [denied: null]
    } catch (Exception e) {
        try {
            UtilCache.getOrCreateUtilCache('carpai.live.redis.circuit', 10, 10, 0L, false)
                    .put('openUntil', System.currentTimeMillis() + 30000L, 30000L)
        } catch (Exception ignored) {
        }
        Debug.logWarning("Redis 限流不可用，熔断 30s 并回退进程内限流: ${e.message}", 'CarpaiLiveServices')
        return null
    }
}

/** 建立/复用 Redis 连接（支持 rediss:// TLS 与 user:pass@ ACL AUTH） */
private Map redisEnsureConnection(def connCache, String redisUri) {
    Map cached = connCache.get('main') as Map
    if (cached != null && redisUri == cached.uri) return cached
    if (cached != null) redisCloseConnection(connCache, cached)
    URI uri = new URI(redisUri)
    String host = uri.host ?: '127.0.0.1'
    int port = uri.port > 0 ? uri.port : 6379
    Socket raw = new Socket()
    Socket socket = raw
    try {
        raw.connect(new InetSocketAddress(host, port), 500)
        raw.setSoTimeout(1000)
        if ('rediss'.equalsIgnoreCase(uri.scheme)) {
            SSLSocketFactory factory = SSLSocketFactory.getDefault()
            String truststorePath = liveReadConfig('carpai.live.ratelimit.redis-truststore', '')
            if (truststorePath) {
                KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType())
                String truststorePass = liveReadConfig('carpai.live.ratelimit.redis-truststore-password', '')
                FileInputStream fis = new FileInputStream(truststorePath)
                try {
                    ks.load(fis, truststorePass ? truststorePass.toCharArray() : null)
                } finally {
                    try { fis.close() } catch (Exception ignored) {}
                }
                TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
                tmf.init(ks)
                SSLContext ctx = SSLContext.getInstance('TLS')
                ctx.init(null, tmf.getTrustManagers(), null)
                factory = ctx.getSocketFactory()
            }
            // 传 host/port 以发送 SNI；开启 HTTPS 主机名校验（P2-24）
            SSLSocket ssl = (SSLSocket) factory.createSocket(raw, host, port, true)
            SSLParameters params = ssl.getSSLParameters()
            params.setEndpointIdentificationAlgorithm('HTTPS')
            ssl.setSSLParameters(params)
            ssl.startHandshake()
            socket = ssl
        }
        BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))
        Writer writer = new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8)
        String userInfo = uri.userInfo
        if (userInfo) {
            // RFC3986 userinfo 中 '+' 是字面量，先转义避免 URLDecoder 解成空格（P2-24）
            String decoded = URLDecoder.decode(userInfo.replace('+', '%2B'), 'UTF-8')
            if (decoded.contains(':')) {
                String user = decoded.substring(0, decoded.indexOf(':'))
                String pass = decoded.substring(decoded.indexOf(':') + 1)
                if (user) redisCommand(writer, reader, ['AUTH', user, pass])
                else if (pass) redisCommand(writer, reader, ['AUTH', pass])
            } else if (decoded) {
                redisCommand(writer, reader, ['AUTH', decoded])
            }
        }
        Map conn = [uri: redisUri, socket: socket, reader: reader, writer: writer]
        connCache.put('main', conn)
        return conn
    } catch (Exception e) {
        try { socket.close() } catch (Exception ignored) {}
        try { raw.close() } catch (Exception ignored) {}
        throw e
    }
}

private void redisCloseConnection(def connCache, Map conn) {
    try { connCache.remove('main') } catch (Exception ignored) {}
    if (conn?.socket != null) {
        try { conn.socket.close() } catch (Exception ignored) {}
    }
}

/** 公开写接口通用限流（P2-2：click / validate），Redis 优先 + 进程内回退；返回 null 表示放行 */
private Map checkPublicWriteRateLimit(String action, String bucketKey, int limit, String message) {
    List<Map> buckets = [[key: "carpai:live:rl:${action}:${shortHash(bucketKey)}".toString(), limit: limit, msg: message]]
    Map redisResult = checkRedisRateLimitBuckets(buckets)
    if (redisResult != null) return redisResult.denied as Map
    try {
        def cache = UtilCache.getOrCreateUtilCache('carpai.live.pub.rate', 5000, 5000, 0L, false)
        long now = System.currentTimeMillis()
        synchronized (cache) {
            String slot = "${action}:${bucketKey}"
            List<Long> hits = recentRateHits(cache, slot, now, 10000L)
            if (hits.size() >= limit) return fail(429, 42901, message)
            hits.add(now)
            cache.put(slot, hits, 10000L)
        }
        return null
    } catch (Exception e) {
        Debug.logWarning(e, 'CarpaiLiveServices')
        return null
    }
}

private String shortHash(String text) {
    byte[] digest = MessageDigest.getInstance('SHA-256').digest((text ?: '').getBytes(StandardCharsets.UTF_8))
    StringBuilder sb = new StringBuilder()
    for (int i = 0; i < 8; i++) sb.append(String.format('%02x', digest[i]))
    return sb.toString()
}

/** 极简 RESP 客户端（仅用于 Redis 限流：AUTH / EVAL，返回简单字符串或整数） */
private String redisCommand(Writer writer, BufferedReader reader, List<String> args) {
    StringBuilder sb = new StringBuilder()
    sb.append("*${args.size()}\r\n")
    args.each { String a ->
        String s = a ?: ''
        sb.append("\$${s.getBytes(StandardCharsets.UTF_8).length}\r\n").append(s).append("\r\n")
    }
    writer.write(sb.toString())
    writer.flush()
    String line = reader.readLine()
    if (line == null) throw new IOException('Redis EOF')
    char type = line.charAt(0)
    String rest = line.substring(1)
    if (type == (char) '-') throw new IOException("Redis error: ${rest}")
    if (type == (char) '+') return rest
    if (type == (char) ':') return rest
    if (type == (char) '$') {
        int len = Integer.parseInt(rest.trim())
        if (len < 0) return null
        char[] buf = new char[len]
        int off = 0
        while (off < len) {
            int n = reader.read(buf, off, len - off)
            if (n < 0) throw new IOException('Redis bulk EOF')
            off += n
        }
        reader.readLine()
        return new String(buf)
    }
    return rest
}

/** O-1：/state 聚合状态短 TTL 缓存（1s），写操作显式失效 */
private def liveStateCache() {
    return UtilCache.getOrCreateUtilCache('carpai.live.state', 2000, 2000, 1000L, false)
}

private void invalidateLiveStateCache(String liveSessionId) {
    try {
        if (!liveSessionId) return
        def cache = liveStateCache()
        // 注意：UtilCache 以 String 为键，必须显式 toString()，避免 Groovy GString 键不匹配
        cache.remove(liveSessionId.toString() + ':M')
        cache.remove(liveSessionId.toString() + ':P')
    } catch (Exception ignored) {
        // 缓存失效失败不影响主流程
    }
}

private void invalidateAllLiveStateCache() {
    try {
        liveStateCache().clear()
    } catch (Exception ignored) {
    }
}

/** 读取窗口内的命中时间戳（不写缓存），由调用方在通过后统一记录 */
private List<Long> recentRateHits(def cache, String slot, long now, long windowMs) {
    List<Long> recent = new ArrayList<Long>()
    Object cached = cache.get(slot)
    if (cached instanceof Collection) {
        for (Object h : (Collection) cached) {
            if (h != null && now - ((Number) h).longValue() < windowMs) {
                recent.add(((Number) h).longValue())
            }
        }
    }
    return recent
}

/** 敏感词/极限词检测：词表取房间绑定机器人配置的 moderationWords（逗号/换行/JSON 数组分隔） */
private boolean hitsModerationWords(GenericValue room, String content) {
    if (room == null || !content) return false
    String robotConfigId = room.getString('robotConfigId')
    if (!robotConfigId) return false
    GenericValue config = EntityQuery.use(delegator).from('CarpaiLiveRobotConfig')
            .where('robotConfigId', robotConfigId).queryOne()
    String words = config?.getString('moderationWords')
    if (!words?.trim()) return false
    List<String> tokens = words.replaceAll('[\\[\\]"]', ' ').split(/[,，\n\r]+/).collect { it.trim() }.findAll { it }
    return tokens.any { content.contains(it) }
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

/**
 * P2-5：小黄车计数原子累加（条件 UPDATE 在行锁内同时校验配额，避免并发读改写丢失更新/超卖）。
 * 返回影响行数：1=成功；0=不存在或配额不足（由调用方区分）。
 */
private int incrementLiveProductAtomic(String liveSessionId, String productId, long qty, BigDecimal amount) {
    GenericHelperInfo helperInfo = delegator.getGroupHelperInfo(delegator.getEntityGroupName('CarpaiLiveProduct'))
    SQLProcessor sqlP = new SQLProcessor(delegator, helperInfo)
    try {
        sqlP.prepareStatement("UPDATE carpai_live_product SET order_count = COALESCE(order_count, 0) + 1, stock_sold = COALESCE(stock_sold, 0) + ?, gmv_amount = COALESCE(gmv_amount, 0) + ? WHERE live_session_id = ? AND product_id = ? AND (stock_quota IS NULL OR COALESCE(stock_sold, 0) + ? <= stock_quota)")
        sqlP.setValue(qty)
        sqlP.setValue(amount)
        sqlP.setValue(liveSessionId)
        sqlP.setValue(productId)
        sqlP.setValue(qty)
        return sqlP.executeUpdate()
    } finally {
        try { sqlP.close() } catch (Exception ignored) {}
    }
}

/** P2-5：对账前锁住本场全部小黄车行（SELECT ... FOR UPDATE），与并发归因的原子累加串行化 */
private void lockLiveSessionProducts(String liveSessionId) {
    GenericHelperInfo helperInfo = delegator.getGroupHelperInfo(delegator.getEntityGroupName('CarpaiLiveProduct'))
    SQLProcessor sqlP = new SQLProcessor(delegator, helperInfo)
    try {
        sqlP.prepareStatement("SELECT live_product_id FROM carpai_live_product WHERE live_session_id = ? FOR UPDATE")
        sqlP.setValue(liveSessionId)
        def rs = sqlP.executeQuery()
        while (rs.next()) {
            // 仅为触发行锁
        }
    } finally {
        try { sqlP.close() } catch (Exception ignored) {}
    }
}

/** 遍历异常链识别唯一约束/重复键冲突（PostgreSQL 23505 / MySQL 1062 / H2 等） */
private boolean isUniqueViolation(Throwable throwable, String indexName) {
    Throwable cursor = throwable
    while (cursor != null) {
        if (cursor instanceof java.sql.SQLException) {
            String state = ((java.sql.SQLException) cursor).getSQLState()
            // P2-21：仅唯一约束冲突（PostgreSQL 23505）视为重复，避免误纳 NOT NULL/FK/CHECK 等 23xxx
            if (state != null && state == '23505') return true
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
            moderationMode       : r.getString('moderationMode') ?: 'AUTO_VISIBLE',
            categoryRiskLevel    : r.getString('categoryRiskLevel') ?: 'NORMAL',
            qualificationStatusId: r.getString('qualificationStatusId') ?: 'QUAL_PENDING',
            qualificationRef     : r.getString('qualificationRef'),
            statusId             : r.getString('statusId'),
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
            recordingUrl        : s.getString('recordingUrl'),
            replayContentId     : s.getString('replayContentId'),
            recordingStatusId   : s.getString('recordingStatusId') ?: (s.getString('recordingUrl') || s.getString('replayContentId') ? 'REC_READY' : 'REC_NONE'),
            recordingHash       : s.getString('recordingHash'),
            recordingUpdatedDate: ts(s.getTimestamp('recordingUpdatedDate')),
            createdDate         : ts(s.getTimestamp('createdDate')),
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
            content      : maskPersonalInfo(m.getString('content')),
            productId    : m.getString('productId'),
            auditStatusId: m.getString('auditStatusId'),
            filteredFlag : m.getString('filteredFlag'),
            aiGeneratedFlag: m.getString('aiGeneratedFlag') ?: ('ROBOT'.equals(m.getString('roleTypeId')) ? 'Y' : 'N'),
            aiProvider   : m.getString('aiProvider'),
            aiModel      : m.getString('aiModel'),
            aiLatencyMs  : m.getLong('aiLatencyMs'),
            auditedByUserLogin: m.getString('auditedByUserLogin'),
            auditedDate  : ts(m.getTimestamp('auditedDate')),
            detectedLocale: m.getString('detectedLocale'),
            replyLocale  : m.getString('replyLocale'),
            translatedText: m.getString('translatedText'),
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

/** 观众可见的机器人配置子集（不含提示词/MCP 地址/过滤词表等内部字段） */
private Map publicRobotConfigMap(GenericValue c) {
    if (c == null) return null
    return [
            robotConfigId: c.getString('robotConfigId'),
            configName   : c.getString('configName'),
            voiceId      : c.getString('voiceId'),
            avatarUrl    : c.getString('avatarUrl'),
            localeId     : c.getString('localeId'),
            aiLabelText  : c.getString('aiLabelText'),
            enabled      : c.getString('enabled'),
    ]
}
