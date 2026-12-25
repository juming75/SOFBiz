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

import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.sql.Timestamp
import java.text.SimpleDateFormat
import java.util.UUID

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceUtil

/**
 * OFBiz -> Medusa order status push (webhook sender).
 *
 * Enqueue is triggered by the changeOrderStatus service ECA and by
 * carpaiCreateOrder; delivery is performed by carpaiPushOrderStatuses,
 * which can run right after enqueue (async job) and periodically as a
 * safety net via a ServiceJob.
 */

/** Maps OFBiz order statusId onto the 6 contract statuses; null = not pushed. */
String carpaiMapContractStatus(String ofbizStatusId) {
    switch (ofbizStatusId) {
        case 'ORDER_CREATED':
            return 'ORDER_CREATED'
        case 'ORDER_APPROVED':
            return 'ORDER_APPROVED'
        case 'ORDER_APPROVING':
        case 'ORDER_PROCESSING':
        case 'ORDER_PICKED':
        case 'ORDER_PACKED':
        case 'ORDER_BACKORDERED':
            return 'ORDER_IN_PROGRESS'
        case 'ORDER_SHIPPED':
        case 'ORDER_PARTIAL_SHIPPED':
            return 'ORDER_SHIPPED'
        case 'ORDER_COMPLETED':
            return 'ORDER_COMPLETED'
        case 'ORDER_CANCELLED':
        case 'ORDER_REJECTED':
        case 'ORDER_VOID':
            return 'ORDER_CANCELLED'
        default:
            return null
    }
}

/**
 * Enqueue a status push for channel orders (OrderHeader.externalId set).
 * Called from the changeOrderStatus ECA (event=commit) and from
 * carpaiCreateOrder. The payload is serialized once here so retries send
 * byte-identical bodies and signatures.
 */
Map carpaiEnqueueOrderStatusPush() {
    try {
        String orderId = parameters.orderId
        if (!orderId) {
            return ServiceUtil.returnSuccess()
        }
        String contractStatus = carpaiMapContractStatus(parameters.statusId)
        if (!contractStatus) {
            return ServiceUtil.returnSuccess()
        }

        GenericValue orderHeader = EntityQuery.use(delegator).from('OrderHeader')
                .where('orderId', orderId).queryOne()
        String channelOrderId = orderHeader?.getString('externalId')
        if (!channelOrderId) {
            // Not a channel order: nothing to push.
            return ServiceUtil.returnSuccess()
        }

        // Dedup: collapse repeated transitions to the same contract status
        // that have not been delivered yet.
        GenericValue pending = EntityQuery.use(delegator).from('CarpaiStatusPush')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('orderId', orderId),
                        EntityCondition.makeCondition('statusId', contractStatus),
                        EntityCondition.makeCondition('pushStatusId', EntityOperator.IN, ['PENDING', 'FAILED'])
                ]))
                .queryFirst()
        if (pending != null) {
            return [pushQueueId: pending.getString('pushQueueId'), duplicated: true]
        }

        Timestamp occurredAt = (Timestamp) (parameters.statusDatetime ?: UtilDateTime.nowTimestamp())
        String trackingNumber = null
        String carrierPartyId = null
        if (contractStatus == 'ORDER_SHIPPED' || contractStatus == 'ORDER_COMPLETED') {
            GenericValue shipGroup = EntityQuery.use(delegator).from('OrderItemShipGroup')
                    .where('orderId', orderId)
                    .orderBy('-shipGroupSeqId')
                    .queryFirst()
            trackingNumber = shipGroup?.getString('trackingId')
            carrierPartyId = shipGroup?.getString('partyIdFrom')
        }

        String eventId = UUID.randomUUID().toString()
        Map<String, String> eventFields = [
                eventId       : eventId,
                ofbizOrderId  : orderId,
                channelOrderId: channelOrderId,
                status        : contractStatus,
                occurredAt    : rfc3339(occurredAt)
        ]
        if (trackingNumber) {
            eventFields.trackingNumber = trackingNumber
        }
        if (carrierPartyId) {
            eventFields.carrierPartyId = carrierPartyId
        }
        String payload = compactJson(eventFields)

        Timestamp now = UtilDateTime.nowTimestamp()
        String pushQueueId = delegator.getNextSeqId('CarpaiStatusPush')
        delegator.makeValue('CarpaiStatusPush', [
                pushQueueId   : pushQueueId,
                orderId       : orderId,
                channelOrderId: channelOrderId,
                statusId      : contractStatus,
                eventId       : eventId,
                payload       : payload,
                pushStatusId  : 'PENDING',
                attempts      : 0,
                nextRetryDate : now,
                createdDate   : now
        ]).create()

        // Near-real-time attempt; failures fall back to the periodic job.
        try {
            dispatcher.runAsync('carpaiPushOrderStatuses', [:])
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiPushServices')
        }
        return [pushQueueId: pushQueueId]
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPushServices')
        return ServiceUtil.returnError(e.getMessage())
    }
}

/**
 * Deliver queued status events to the Medusa webhook.
 * Retryable: network errors, timeouts, 5xx, 408, 429 -> exponential backoff
 * up to carpai.push.max-attempts. Other 4xx -> FAILED_FINAL immediately.
 */
Map carpaiPushOrderStatuses() {
    Map<String, Object> out = [processed: 0, pushed: 0, retryScheduled: 0, finalFailed: 0]
    try {
        String url = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.url', '').trim()
        String secret = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.secret', '').trim()
        // 支持 __ENV__XXX 占位：密钥只从环境变量注入，不落盘到 properties
        if (secret.startsWith('__ENV__')) {
            secret = System.getenv(secret.substring(7)) ?: ''
        }
        if (!url || !secret) {
            Debug.logWarning('carpai.medusa.webhook.url/secret not configured; push skipped', 'CarpaiPushServices')
            return out
        }
        int batchSize = propertyInt('carpai.push.batch-size', 50)
        int maxAttempts = propertyInt('carpai.push.max-attempts', 8)
        long timeoutMs = propertyInt('carpai.push.timeout-ms', 5000)

        Timestamp now = UtilDateTime.nowTimestamp()
        List<GenericValue> due = EntityQuery.use(delegator).from('CarpaiStatusPush')
                .where(
                        EntityCondition.makeCondition('pushStatusId', EntityOperator.IN, ['PENDING', 'FAILED']),
                        EntityCondition.makeCondition('nextRetryDate', EntityOperator.LESS_EQUAL_TO, now))
                .orderBy('createdDate')
                .queryList()
                .take(batchSize)
        if (due.isEmpty()) {
            return out
        }

        HttpClient client = HttpClient.newBuilder()
                .connectTimeout(java.time.Duration.ofMillis(timeoutMs))
                .build()
        for (GenericValue row : due) {
            out.processed = (Integer) out.processed + 1
            String body = row.getString('payload')
            try {
                HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                        .timeout(java.time.Duration.ofMillis(timeoutMs))
                        .header('Content-Type', 'application/json')
                        .header('Accept', 'application/json')
                        .header('X-SOFBiz-Signature', hmacSha256Hex(secret, body))
                        .header('X-Trace-Id', UUID.randomUUID().toString())
                        .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                        .build()
                HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString())
                int status = response.statusCode()
                if (status >= 200 && status < 300) {
                    row.set('pushStatusId', 'PUSHED')
                    row.set('pushedDate', UtilDateTime.nowTimestamp())
                    row.set('lastError', null)
                    out.pushed = (Integer) out.pushed + 1
                } else if (status == 408 || status == 429 || status >= 500) {
                    scheduleRetry(row, maxAttempts, "HTTP ${status}: ${truncate(response.body())}")
                    out.retryScheduled = (Integer) out.retryScheduled + 1
                } else {
                    row.set('pushStatusId', 'FAILED_FINAL')
                    row.set('lastError', "HTTP ${status}: ${truncate(response.body())}")
                    out.finalFailed = (Integer) out.finalFailed + 1
                }
            } catch (Exception e) {
                scheduleRetry(row, maxAttempts, "${e.getClass().simpleName}: ${truncate(e.message)}")
                out.retryScheduled = (Integer) out.retryScheduled + 1
            }
            row.store()
        }
        return out
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPushServices')
        return ServiceUtil.returnError(e.getMessage())
    }
}

void scheduleRetry(GenericValue row, int maxAttempts, String error) {
    int attempts = (row.get('attempts') ?: 0) as int
    attempts = attempts + 1
    row.set('attempts', attempts)
    row.set('lastError', truncate(error))
    if (attempts >= maxAttempts) {
        row.set('pushStatusId', 'FAILED_FINAL')
    } else {
        row.set('pushStatusId', 'FAILED')
        long backoffMinutes = Math.min(1L << Math.min(attempts, 6), 60L)
        row.set('nextRetryDate', new Timestamp(System.currentTimeMillis() + backoffMinutes * 60_000L))
    }
}

int propertyInt(String key, int defaultValue) {
    String raw = UtilProperties.getPropertyValue('carpai-bridge', key, String.valueOf(defaultValue))
    try {
        return Integer.parseInt(raw.trim())
    } catch (Exception ignored) {
        return defaultValue
    }
}

String truncate(String text) {
    if (text == null) {
        return null
    }
    return text.length() <= 500 ? text : text.substring(0, 500)
}

String rfc3339(Timestamp timestamp) {
    return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX").format(timestamp)
}

/**
 * Serializes the event with a fixed key order (eventId, ofbizOrderId,
 * channelOrderId, status, occurredAt, trackingNumber, carrierPartyId) and
 * JSON.stringify-compatible string escaping, so the HMAC computed over this
 * exact byte string matches Medusa's recomputation over JSON.parse ->
 * JSON.stringify of the received body.
 */
String compactJson(Map<String, String> fields) {
    List<String> order = ['eventId', 'ofbizOrderId', 'channelOrderId', 'status',
                          'occurredAt', 'trackingNumber', 'carrierPartyId']
    List<String> parts = []
    for (String key : order) {
        String value = fields.get(key)
        if (value != null) {
            parts.add(jsonQuote(key) + ':' + jsonQuote(value))
        }
    }
    return '{' + parts.join(',') + '}'
}

String jsonQuote(String text) {
    StringBuilder sb = new StringBuilder('"')
    for (int i = 0; i < text.length(); i++) {
        char c = text.charAt(i)
        switch (c) {
            case '"' as char:  sb.append('\\"'); break
            case '\\' as char: sb.append('\\\\'); break
            case '\b' as char: sb.append('\\b'); break
            case '\f' as char: sb.append('\\f'); break
            case '\n' as char: sb.append('\\n'); break
            case '\r' as char: sb.append('\\r'); break
            case '\t' as char: sb.append('\\t'); break
            default:
                if (c < 0x20 as char) {
                    sb.append(String.format('\\u%04x', (int) c))
                } else {
                    sb.append(c)
                }
        }
    }
    return sb.append('"').toString()
}

String hmacSha256Hex(String secret, String body) {
    Mac mac = Mac.getInstance('HmacSHA256')
    mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
    return mac.doFinal(body.getBytes(StandardCharsets.UTF_8))
            .collect { String.format('%02x', it) }.join()
}
