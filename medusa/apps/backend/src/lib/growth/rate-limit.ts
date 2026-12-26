/**
 * 增长域写接口限流。
 *
 * - 生产路径：Redis 滑动窗口（ZSET + Lua 原子脚本），多实例共享计数；
 * - 降级路径：Redis 未配置（REDIS_URL 为空）/连接异常/单测注入失败时回落进程内滑动窗口，
 *   保证限流不会因为缓存故障而失效（同时只在单实例内生效，生产必须配置 REDIS_URL）；
 * - key 不直接写客户端 IP：`prefix + sha256(limitKey)` 前 24 位，降低 Redis 中 PII 暴露面。
 */

import { createHash, randomUUID } from "crypto"
import Redis from "ioredis"

export interface RateLimitRule {
  windowMs: number
  max: number
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterMs: number
}

export interface RateLimiter {
  check(key: string, now?: number): RateLimitResult
  reset(): void
  size(): number
}

export interface AsyncRateLimiter {
  check(key: string, now?: number): Promise<RateLimitResult>
  reset(): Promise<void>
  size(): Promise<number>
}

/** Redis 依赖的最小接口（便于单测注入假实现） */
export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>
  del(...keys: string[]): Promise<unknown>
  keys(pattern: string): Promise<string[]>
}

const MAX_KEYS = 10000

export function createRateLimiter(rule: RateLimitRule): RateLimiter {
  const buckets = new Map<string, number[]>()

  const prune = (now: number) => {
    for (const [key, hits] of buckets) {
      const fresh = hits.filter((ts) => now - ts < rule.windowMs)
      if (fresh.length) buckets.set(key, fresh)
      else buckets.delete(key)
    }
  }

  return {
    check(key: string, now: number = Date.now()): RateLimitResult {
      if (buckets.size > MAX_KEYS) prune(now)
      const hits = (buckets.get(key) ?? []).filter((ts) => now - ts < rule.windowMs)
      if (hits.length >= rule.max) {
        const oldest = hits[0] ?? now
        buckets.set(key, hits)
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs: Math.max(0, rule.windowMs - (now - oldest)),
        }
      }
      hits.push(now)
      buckets.set(key, hits)
      return {
        allowed: true,
        remaining: rule.max - hits.length,
        retryAfterMs: 0,
      }
    },
    reset() {
      buckets.clear()
    },
    size() {
      return buckets.size
    },
  }
}

/** 滑动窗口原子脚本：清理过期成员 → 判断是否超限 → 未超限则写入并续期 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry = window
  if oldest[2] then
    retry = window - (now - tonumber(oldest[2]))
  end
  if retry < 0 then retry = 0 end
  return {0, 0, retry}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, max - count - 1, 0}
`

function parseLuaResult(raw: unknown): RateLimitResult | null {
  if (!Array.isArray(raw) || raw.length < 3) return null
  const allowed = Number(raw[0]) === 1
  const remaining = Number(raw[1])
  const retryAfterMs = Number(raw[2])
  if (!Number.isFinite(remaining) || !Number.isFinite(retryAfterMs)) return null
  return { allowed, remaining: Math.max(0, remaining), retryAfterMs: Math.max(0, retryAfterMs) }
}

/** Redis 中不保存原始 IP/visitorId：仅存 sha256 摘要前缀 */
export function redisRateLimitKey(prefix: string, key: string): string {
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 24)
  return `${prefix}:${digest}`
}

let sharedClient: Redis | null = null
let sharedClientUrl = ""

function getSharedRedis(): RedisEvalClient | null {
  const url = process.env.REDIS_URL?.trim()
  if (!url) return null
  if (!sharedClient || sharedClientUrl !== url) {
    if (sharedClient) {
      try {
        sharedClient.disconnect()
      } catch {
        // 忽略旧连接关闭异常
      }
    }
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      retryStrategy: (times: number) => (times > 5 ? null : Math.min(times * 200, 2000)),
    })
    // 避免连接失败时的未处理 error 事件导致进程退出；错误在 check() 内降级处理
    client.on("error", () => undefined)
    sharedClient = client
    sharedClientUrl = url
  }
  return sharedClient
}

export interface RedisRateLimiterOptions {
  /** 限流规则名（用于 Redis key 前缀，如 growth:rl:rfq） */
  name: string
  /** 单测注入假客户端；不传则使用 REDIS_URL 的共享连接 */
  client?: RedisEvalClient | null
  /** 连接失败/结果异常时是否降级到进程内限流（默认 true） */
  fallbackOnError?: boolean
}

export function createRedisRateLimiter(
  rule: RateLimitRule,
  options: RedisRateLimiterOptions
): AsyncRateLimiter {
  const fallback = createRateLimiter(rule)
  const prefix = `growth:rl:${options.name}`
  const fallbackOnError = options.fallbackOnError !== false

  const clientOrNull = (): RedisEvalClient | null =>
    options.client !== undefined ? options.client : getSharedRedis()

  return {
    async check(key: string, now: number = Date.now()): Promise<RateLimitResult> {
      const client = clientOrNull()
      if (!client) return fallback.check(key, now)
      try {
        const raw = await client.eval(
          SLIDING_WINDOW_LUA,
          1,
          redisRateLimitKey(prefix, key),
          now,
          rule.windowMs,
          rule.max,
          `${now}-${randomUUID()}`
        )
        const parsed = parseLuaResult(raw)
        if (parsed) return parsed
        if (!fallbackOnError) return { allowed: false, remaining: 0, retryAfterMs: rule.windowMs }
      } catch {
        if (!fallbackOnError) return { allowed: false, remaining: 0, retryAfterMs: rule.windowMs }
      }
      return fallback.check(key, now)
    },
    async reset() {
      fallback.reset()
      const client = clientOrNull()
      if (!client) return
      try {
        const keys = await client.keys(`${prefix}:*`)
        if (keys.length) await client.del(...keys)
      } catch {
        // 清理失败不阻断（key 会按 TTL 自然过期）
      }
    },
    async size() {
      const client = clientOrNull()
      if (!client) return fallback.size()
      try {
        const keys = await client.keys(`${prefix}:*`)
        return keys.length
      } catch {
        return fallback.size()
      }
    },
  }
}

/** 各写接口限流规则（与 contracts/mappings/growth.md §3 一致） */
export const GROWTH_RATE_RULES = {
  rfq: { windowMs: 60_000, max: 10 },
  events: { windowMs: 60_000, max: 60 },
  assistant: { windowMs: 60_000, max: 20 },
} as const

export const rfqRateLimiter = createRedisRateLimiter(GROWTH_RATE_RULES.rfq, { name: "rfq" })
export const eventsRateLimiter = createRedisRateLimiter(GROWTH_RATE_RULES.events, { name: "events" })
export const assistantRateLimiter = createRedisRateLimiter(GROWTH_RATE_RULES.assistant, {
  name: "assistant",
})
