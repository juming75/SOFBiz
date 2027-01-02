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

import java.lang.management.ManagementFactory
import java.text.SimpleDateFormat

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * OFBiz 实例级健康探针（可观测性 P3）。
 *
 * 供负载均衡器 / 编排系统无鉴权探活：GET /rest/carpai/health/instance
 *   - 200 健康：JVM 存活且主库可达（db=UP）
 *   - 503 不健康：主库不可达（db=DOWN），LB 应把该实例移出轮转
 *
 * 只探 JVM + 主库两个关键信号，不探业务（直播场次等），保持探针轻量、无副作用：
 *   - use-transaction="false"：探针不持事务连接
 *   - DB 存活用最小读 UserLogin（LIMIT 1），抛异常即判库不可用
 * 注：JVM 堆 / GC / 连接池等指标导出与 APM 接入属部署关注点（见 runbook 可观测性章节）。
 */

Map carpaiInstanceHealth() {
    Runtime rt = Runtime.getRuntime()
    Map health = [
            service: 'ofbiz',
            status: 'UP',
            db: 'UP',
            uptimeMs: ManagementFactory.getRuntimeMXBean().uptime(),
            jvmUsedMemoryMb: ((rt.totalMemory() - rt.freeMemory()) / (1024L * 1024L)),
            jvmMaxMemoryMb: (rt.maxMemory() / (1024L * 1024L)),
            checkedAt: new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).format(UtilDateTime.nowTimestamp())
    ]
    try {
        long t0 = System.nanoTime()
        GenericValue probe = EntityQuery.use(delegator).from('UserLogin').maxRows(1).queryFirst()
        health.dbLatencyMs = ((System.nanoTime() - t0) / 1000000L)
        if (probe == null) {
            // 库可达但 UserLogin 空（不应发生）：降为 DEGRADED 但视为可用
            health.db = 'DEGRADED'
        }
        return [code: 0, message: 'ok', httpResponseStatus: 200, data: health]
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiHealthServices')
        health.status = 'DOWN'
        health.db = 'DOWN'
        health.dbError = e.class.simpleName
        return [code: 50301, message: "OFBiz 实例不健康：主库不可用（${e.class.simpleName}）",
                httpResponseStatus: 503, data: health]
    }
}
