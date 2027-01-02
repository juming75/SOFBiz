import { randomInt } from "crypto"
import Redis from "ioredis"

/**
 * 手机验证码存储（可观测性/高可用 P5）。
 *
 * 多实例部署必须把验证码放到共享存储，否则「实例 A 发码、实例 B 校验」会拿不到码。
 * 因此这里以 Redis（`REDIS_URL`）为共享存储：OTP 码、重试计数、发送限速窗口都落 Redis，
 * 带 TTL 自动过期，与同目录 rate-limit.ts 的 ioredis + Redis 限流同款。
 *
 * 未配置 `REDIS_URL`（或 Redis 不可用）时**回退进程内存**，保持单实例/本地开发行为不变。
 * 该回退是刻意的安全网：Redis 抖动时登录降级为「单机内存码」，而不是直接登录失败。
 *
 * 键（前缀 otp:，与 growth:rl:* / sess:* 隔离）：
 *   - otp:code:{phone}   = "{6位码}:{尝试次数}"   TTL 5min   发码时 SET，校验成功/超限 DEL
 *   - otp:win:{phone}    = "整型：本小时已发次数"  TTL 60min  首次 SETEX，后续 INCR（固定窗口）
 *   - otp:last:{phone}   = "发送时刻"             TTL 60s     用于「60s 内别重发」
 */

const OTP_TTL_MS = 5 * 60 * 1000
const RESEND_INTERVAL_MS = 60 * 1000
const SEND_WINDOW_MS = 60 * 60 * 1000
const MAX_SENDS_PER_WINDOW = 5
const MAX_ATTEMPTS = 5

const OTP_TTL_SEC = Math.floor(OTP_TTL_MS / 1000)
const RESEND_TTL_SEC = Math.floor(RESEND_INTERVAL_MS / 1000)
const WIN_TTL_SEC = Math.floor(SEND_WINDOW_MS / 1000)

const CODE_PREFIX = "otp:code:"
const WIN_PREFIX = "otp:win:"
const LAST_PREFIX = "otp:last:"

// ── 进程内存回退（未配置 Redis 时使用，行为与历史一致）────────────────
type OtpEntry = {
  code: string
  expiresAt: number
  attempts: number
}

type SendWindow = {
  windowStart: number
  count: number
  lastSentAt: number
}

const memOtps = new Map<string, OtpEntry>()
const memSendWindows = new Map<string, SendWindow>()

function memCanSend(phone: string): { ok: boolean; message?: string } {
  const now = Date.now()
  const window = memSendWindows.get(phone)
  if (!window) {
    return { ok: true }
  }
  if (now - window.lastSentAt < RESEND_INTERVAL_MS) {
    const seconds = Math.ceil(
      (RESEND_INTERVAL_MS - (now - window.lastSentAt)) / 1000
    )
    return { ok: false, message: `请 ${seconds} 秒后再获取验证码` }
  }
  if (
    now - window.windowStart < SEND_WINDOW_MS &&
    window.count >= MAX_SENDS_PER_WINDOW
  ) {
    return { ok: false, message: "该手机号获取验证码过于频繁，请稍后再试" }
  }
  return { ok: true }
}

function memIssueOtp(phone: string, code: string): void {
  const now = Date.now()
  memOtps.set(phone, { code, expiresAt: now + OTP_TTL_MS, attempts: 0 })
  const window = memSendWindows.get(phone)
  if (!window || now - window.windowStart >= SEND_WINDOW_MS) {
    memSendWindows.set(phone, { windowStart: now, count: 1, lastSentAt: now })
  } else {
    window.count += 1
    window.lastSentAt = now
  }
}

function memVerifyOtp(
  phone: string,
  code: string
): { ok: boolean; message?: string } {
  const entry = memOtps.get(phone)
  if (!entry || Date.now() > entry.expiresAt) {
    memOtps.delete(phone)
    return { ok: false, message: "验证码已过期，请重新获取" }
  }
  if (entry.attempts >= MAX_ATTEMPTS) {
    memOtps.delete(phone)
    return { ok: false, message: "验证码错误次数过多，请重新获取" }
  }
  if (entry.code !== code.trim()) {
    entry.attempts += 1
    return { ok: false, message: "验证码不正确" }
  }
  memOtps.delete(phone)
  return { ok: true }
}

// ── 共享 Redis 客户端（懒加载 + 按 URL 缓存，同 rate-limit.ts 口径）──
let sharedClient: Redis | null = null
let sharedUrl: string | null = null
let connectPromise: Promise<void> | null = null

/**
 * 确保共享 Redis 客户端已连接并返回；未配置 REDIS_URL 或连接失败返回 null（调用方回退内存）。
 *
 * 关键：lazyConnect + connect-before-first-command。若用 ioredis 自动建连 + enableOfflineQueue:false，
 * 进程启动后**第一个** OTP 请求会在建连完成前发命令被拒 → 回退内存落码，而后续请求走 Redis 校验，
 * 导致「首码发在内存、校验查 Redis」拿不到码（误报已过期）。故这里显式先 connect，连接就绪才走 Redis。
 * 并发首调共享同一 connect promise；URL 变化时重建客户端。
 */
async function getReadyOtpRedis(): Promise<Redis | null> {
  const url = process.env.REDIS_URL
  if (!url) return null
  // 已就绪且 URL 未变：直接返回
  if (sharedClient && sharedUrl === url && sharedClient.status === "ready") {
    return sharedClient
  }
  // URL 变化（或首次，或上一客户端已断开/连接失败 end）：重建并重新连接，使 Redis 重启后 OTP 自愈
  if (!sharedClient || sharedUrl !== url || sharedClient.status === "end") {
    sharedClient = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      retryStrategy: () => null,
    })
    sharedClient.on("error", () => undefined)
    sharedUrl = url
    connectPromise = sharedClient.connect().catch(() => {
      connectPromise = null
    })
  }
  try {
    await connectPromise
    return sharedClient && sharedClient.status === "ready" ? sharedClient : null
  } catch {
    return null
  }
}

// ── Lua：发码时原子「限速窗口计数 + 落码」，避免多实例并发下绕过 5 次/小时上限 ──
const ISSUE_OTP_LUA = `
local codeKey = KEYS[1]
local winKey  = KEYS[2]
local lastKey = KEYS[3]
local code    = ARGV[1]
local now     = ARGV[2]
local codeTtl = ARGV[3]
local winTtl  = ARGV[4]
local lastTtl = ARGV[5]
local maxSends = tonumber(ARGV[6])

local count = redis.call('INCR', winKey)
if count == 1 then
  redis.call('EXPIRE', winKey, winTtl)
end
if count > maxSends then
  redis.call('DECR', winKey)
  return 0
end

redis.call('SET', codeKey, code .. ':0', 'EX', codeTtl)
redis.call('SET', lastKey, now, 'EX', lastTtl)
return 1
`

// ── Lua：校验时原子「读码 + 比对 + 计数/删除」，避免并发绕过 5 次尝试上限 ──
// 返回：0=正确，1=不存在/过期，2=尝试次数超限，3=码不符
const VERIFY_OTP_LUA = `
local codeKey = KEYS[1]
local maxAttempts = tonumber(ARGV[1])
local submitted = ARGV[2]

local v = redis.call('GET', codeKey)
if not v then
  return 1
end

local colon = string.find(v, ':', 1, true)
local code = v:sub(1, colon - 1)
local attempts = tonumber(v:sub(colon + 1)) or 0

if attempts >= maxAttempts then
  redis.call('DEL', codeKey)
  return 2
end

if code == submitted then
  redis.call('DEL', codeKey)
  return 0
end

redis.call('SET', codeKey, code .. ':' .. (attempts + 1), 'KEEPTTL')
return 3
`

/** 归一化为 86 + 11 位手机号；仅支持中国大陆号码。 */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") {
    return null
  }
  const digits = input.replace(/[^\d]/g, "")
  if (/^1[3-9]\d{9}$/.test(digits)) {
    return `86${digits}`
  }
  if (/^861[3-9]\d{9}$/.test(digits)) {
    return digits
  }
  return null
}

/** 展示用号码：138****0000 */
export function maskPhone(phone: string) {
  const local = phone.startsWith("86") ? phone.slice(2) : phone
  return local.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2")
}

/**
 * 是否允许（重新）发送。
 * - 60s 内重发 → 拒绝并给剩余秒数
 * - 本小时已发满 5 次 → 拒绝
 * Redis 未配置/不可用时回退进程内存判定。
 */
export async function canSend(
  phone: string
): Promise<{ ok: boolean; message?: string }> {
  const redis = await getReadyOtpRedis()
  if (!redis) {
    return memCanSend(phone)
  }
  try {
    const lastTtl = await redis.pttl(`${LAST_PREFIX}${phone}`)
    if (lastTtl > 0) {
      return {
        ok: false,
        message: `请 ${Math.ceil(lastTtl / 1000)} 秒后再获取验证码`,
      }
    }
    const countRaw = await redis.get(`${WIN_PREFIX}${phone}`)
    if (countRaw && Number(countRaw) >= MAX_SENDS_PER_WINDOW) {
      return { ok: false, message: "该手机号获取验证码过于频繁，请稍后再试" }
    }
    return { ok: true }
  } catch {
    // Redis 抖动：回退内存判定，避免登录链路被拖死
    return memCanSend(phone)
  }
}

/**
 * 生成并持久化一个验证码，返回 6 位码（由调用方走短信/日志下发）。
 * 限速窗口超限时仍返回码但不落库（与旧行为一致：旧实现 canSend 已前置拦截，这里防御性兜底）。
 */
export async function issueOtp(phone: string): Promise<string> {
  const code = String(randomInt(0, 1000000)).padStart(6, "0")
  const redis = await getReadyOtpRedis()
  if (!redis) {
    memIssueOtp(phone, code)
    return code
  }
  try {
    const res = (await redis.eval(
      ISSUE_OTP_LUA,
      3,
      `${CODE_PREFIX}${phone}`,
      `${WIN_PREFIX}${phone}`,
      `${LAST_PREFIX}${phone}`,
      code,
      String(Date.now()),
      String(OTP_TTL_SEC),
      String(WIN_TTL_SEC),
      String(RESEND_TTL_SEC),
      String(MAX_SENDS_PER_WINDOW)
    )) as number
    if (res === 0) {
      // 本小时窗口已满：不落码（前置 canSend 已拦截，这里是并发兜底）
      return code
    }
    return code
  } catch {
    // Redis 抖动：回退内存，保证登录链路可用
    memIssueOtp(phone, code)
    return code
  }
}

/**
 * 校验验证码。成功（消费）/ 码不符（累计尝试）/ 过期 / 超限，语义与旧实现一致。
 */
export async function verifyOtp(
  phone: string,
  code: string
): Promise<{ ok: boolean; message?: string }> {
  const redis = await getReadyOtpRedis()
  if (!redis) {
    return memVerifyOtp(phone, code)
  }
  try {
    const res = (await redis.eval(
      VERIFY_OTP_LUA,
      1,
      `${CODE_PREFIX}${phone}`,
      String(MAX_ATTEMPTS),
      code.trim()
    )) as number
    switch (res) {
      case 0:
        return { ok: true }
      case 1:
        return { ok: false, message: "验证码已过期，请重新获取" }
      case 2:
        return { ok: false, message: "验证码错误次数过多，请重新获取" }
      default:
        return { ok: false, message: "验证码不正确" }
    }
  } catch {
    return memVerifyOtp(phone, code)
  }
}
