/**
 * 增长域写接口限流（P0：进程内滑动窗口）。
 * 单实例部署有效；多实例生产需迁移 Redis（与直播限流改造一并规划，见 runbook）。
 */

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

/** 各写接口限流规则（与 contracts/mappings/growth.md §3 一致） */
export const GROWTH_RATE_RULES = {
  rfq: { windowMs: 60_000, max: 10 },
  events: { windowMs: 60_000, max: 60 },
  assistant: { windowMs: 60_000, max: 20 },
} as const

export const rfqRateLimiter = createRateLimiter(GROWTH_RATE_RULES.rfq)
export const eventsRateLimiter = createRateLimiter(GROWTH_RATE_RULES.events)
export const assistantRateLimiter = createRateLimiter(GROWTH_RATE_RULES.assistant)
