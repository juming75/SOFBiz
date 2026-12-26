/**
 * LIVE 实时通道服务端 Hub（T27）：
 * - Redis pub/sub 广播弹幕/在线人数（跨实例：A 实例发布 → B 实例订阅者即时收到）；
 * - 每场次一个状态轮询器（2s）对比 OFBiz /state 指纹，把 cue 切换/商品置顶/发券/审核处置等
 *   非消息类变更以 `state` 事件推给所有 SSE 连接（OFBiz 侧暂未接入 Redis 发布，用轮询兜底）；
 * - 在线人数：Redis 有序集合（score=最近心跳时间，45s 过期）+ 本机连接数降级；
 * - Redis 不可用时自动降级为进程内广播（单实例仍可用，跨实例依赖状态轮询兜底）。
 *
 * 仅可在 Route Handler / Server Action 中 import（依赖 Node 运行时与 ioredis）。
 */
import Redis from "ioredis"
import { getLiveSessionState } from "./client"
import { toPublicLiveState } from "./public-state"
import type { LiveRtcSignal } from "./rtc-signal"
import type { LiveMessage, LiveSessionState } from "./types"

export type LiveRealtimeEvent =
  | { type: "message"; sessionId: string; message: LiveMessage; catchUp?: boolean }
  | { type: "state"; sessionId: string; state: LiveSessionState; fingerprint: string }
  | { type: "online"; sessionId: string; onlineCount: number }
  | { type: "rtc"; sessionId: string; signal: LiveRtcSignal }

type Listener = (event: LiveRealtimeEvent) => void

interface SessionHub {
  listeners: Set<Listener>
  pollTimer: ReturnType<typeof setInterval> | null
  polling: boolean
  lastFingerprint: string | null
  localConnections: number
}

interface RealtimeHub {
  sub: Redis | null
  pub: Redis | null
  redisStarted: boolean
  channels: Set<string>
  sessions: Map<string, SessionHub>
}

const CHANNEL_PREFIX = "carpai:live:events:"
const ONLINE_KEY_PREFIX = "carpai:live:online:"
const ONLINE_TTL_MS = 45_000
const POLL_INTERVAL_MS = 2000
const GLOBAL_KEY = "__sofbizLiveRealtimeHub__"

function redisUrl(): string {
  return process.env.LIVE_REDIS_URL ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379"
}

function createRedisClient(): Redis | null {
  try {
    const client = new Redis(redisUrl(), {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    })
    client.on("error", () => undefined)
    return client
  } catch {
    return null
  }
}

function getHub(): RealtimeHub {
  const holder = globalThis as unknown as Record<string, RealtimeHub | undefined>
  if (!holder[GLOBAL_KEY]) {
    holder[GLOBAL_KEY] = {
      sub: null,
      pub: null,
      redisStarted: false,
      channels: new Set<string>(),
      sessions: new Map<string, SessionHub>(),
    }
  }
  return holder[GLOBAL_KEY] as RealtimeHub
}

function getOrCreateSession(hub: RealtimeHub, sessionId: string): SessionHub {
  let session = hub.sessions.get(sessionId)
  if (!session) {
    session = {
      listeners: new Set<Listener>(),
      pollTimer: null,
      polling: false,
      lastFingerprint: null,
      localConnections: 0,
    }
    hub.sessions.set(sessionId, session)
  }
  return session
}

function ensureRedis(hub: RealtimeHub): void {
  if (hub.redisStarted) return
  hub.redisStarted = true
  const sub = createRedisClient()
  const pub = createRedisClient()
  if (!sub || !pub) return
  hub.sub = sub
  hub.pub = pub
  sub.on("message", (channel: string, raw: string) => {
    if (!channel.startsWith(CHANNEL_PREFIX)) return
    const sessionId = channel.slice(CHANNEL_PREFIX.length)
    try {
      const event = JSON.parse(raw) as LiveRealtimeEvent
      emitLocal(sessionId, event)
    } catch {
      // 忽略非法事件
    }
  })
  sub.on("ready", () => {
    for (const channel of hub.channels) {
      void sub.subscribe(channel).catch(() => undefined)
    }
  })
  void sub.connect().catch(() => undefined)
  void pub.connect().catch(() => undefined)
}

/** 等待 Redis 发布连接就绪（最多 timeoutMs）；未就绪时调用方降级为本机计数/广播 */
async function waitRedisReady(hub: RealtimeHub, timeoutMs = 600): Promise<boolean> {
  ensureRedis(hub)
  const pub = hub.pub
  if (!pub) return false
  if (pub.status === "ready") return true
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (value: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      pub.off("ready", onReady)
      pub.off("error", onFail)
      pub.off("end", onFail)
      resolve(value)
    }
    const onReady = () => finish(true)
    const onFail = () => finish(false)
    const timer = setTimeout(() => finish(false), timeoutMs)
    pub.once("ready", onReady)
    pub.once("error", onFail)
    pub.once("end", onFail)
  })
}

function emitLocal(sessionId: string, event: LiveRealtimeEvent): void {
  const hub = getHub()
  const session = hub.sessions.get(sessionId)
  if (!session) return
  for (const listener of session.listeners) {
    try {
      listener(event)
    } catch {
      // 单个订阅者异常不影响其他连接
    }
  }
}

/** 发布事件：优先 Redis pub/sub（跨实例），不可用时降级为本机广播 */
export async function publishLiveEvent(sessionId: string, event: LiveRealtimeEvent): Promise<void> {
  const hub = getHub()
  if (hub.pub && hub.pub.status === "ready") {
    try {
      await hub.pub.publish(`${CHANNEL_PREFIX}${sessionId}`, JSON.stringify(event))
      return
    } catch {
      // 降级本地广播
    }
  }
  emitLocal(sessionId, event)
}

export async function publishLiveMessage(sessionId: string, message: LiveMessage): Promise<void> {
  await publishLiveEvent(sessionId, { type: "message", sessionId, message })
}

function onlineKey(sessionId: string): string {
  return `${ONLINE_KEY_PREFIX}${sessionId}`
}

async function computeOnlineCount(sessionId: string, hub: RealtimeHub, session: SessionHub): Promise<number> {
  if (hub.pub && hub.pub.status === "ready") {
    try {
      const key = onlineKey(sessionId)
      await hub.pub.zremrangebyscore(key, 0, Date.now() - ONLINE_TTL_MS)
      return await hub.pub.zcard(key)
    } catch {
      // 降级本地计数
    }
  }
  return session.localConnections
}

export async function registerOnlineConnection(sessionId: string, connectionId: string): Promise<number> {
  const hub = getHub()
  const redisReady = await waitRedisReady(hub)
  const session = getOrCreateSession(hub, sessionId)
  session.localConnections += 1
  if (redisReady && hub.pub) {
    try {
      await hub.pub.zadd(onlineKey(sessionId), Date.now(), connectionId)
    } catch {
      // ignore
    }
  }
  const count = await computeOnlineCount(sessionId, hub, session)
  await publishLiveEvent(sessionId, { type: "online", sessionId, onlineCount: count })
  return count
}

export async function touchOnlineConnection(sessionId: string, connectionId: string): Promise<void> {
  const hub = getHub()
  if (!hub.pub || hub.pub.status !== "ready") return
  try {
    await hub.pub.zadd(onlineKey(sessionId), Date.now(), connectionId)
  } catch {
    // ignore
  }
}

export async function unregisterOnlineConnection(sessionId: string, connectionId: string): Promise<void> {
  const hub = getHub()
  const session = hub.sessions.get(sessionId)
  if (!session) return
  session.localConnections = Math.max(0, session.localConnections - 1)
  if (hub.pub && hub.pub.status === "ready") {
    try {
      await hub.pub.zrem(onlineKey(sessionId), connectionId)
    } catch {
      // ignore
    }
  }
  const count = await computeOnlineCount(sessionId, hub, session)
  await publishLiveEvent(sessionId, { type: "online", sessionId, onlineCount: count })
}

export function subscribeLiveSession(sessionId: string, listener: Listener): void {
  const hub = getHub()
  ensureRedis(hub)
  const session = getOrCreateSession(hub, sessionId)
  session.listeners.add(listener)
  const channel = `${CHANNEL_PREFIX}${sessionId}`
  if (!hub.channels.has(channel)) {
    hub.channels.add(channel)
    if (hub.sub) void hub.sub.subscribe(channel).catch(() => undefined)
  }
  startPoller(hub, sessionId)
}

export function unsubscribeLiveSession(sessionId: string, listener: Listener): void {
  const hub = getHub()
  const session = hub.sessions.get(sessionId)
  if (!session) return
  session.listeners.delete(listener)
  if (session.listeners.size > 0) return
  if (session.pollTimer) {
    clearInterval(session.pollTimer)
    session.pollTimer = null
  }
  hub.sessions.delete(sessionId)
  const channel = `${CHANNEL_PREFIX}${sessionId}`
  hub.channels.delete(channel)
  if (hub.sub && hub.sub.status === "ready") {
    void hub.sub.unsubscribe(channel).catch(() => undefined)
  }
}

function computeStateFingerprint(state: LiveSessionState): string {
  return JSON.stringify({
    sessionStatus: state.session.statusId,
    roomStatus: state.room.statusId,
    robotConfigId: state.robotConfig?.robotConfigId ?? null,
    cues: (state.cues ?? []).map((c) => [c.scriptCueId, c.cueStatusId ?? null, c.cueSeq ?? null]),
    products: (state.products ?? []).map((p) => [
      p.liveProductId,
      p.lpStatusId ?? null,
      p.clickCount ?? 0,
      p.orderCount ?? 0,
      p.stockSold ?? 0,
      p.livePrice ?? null,
      p.displaySeq ?? null,
    ]),
    messages: (state.messages ?? []).map((m) => [m.liveMessageId, m.auditStatusId ?? null]),
  })
}

function startPoller(hub: RealtimeHub, sessionId: string): void {
  const session = hub.sessions.get(sessionId)
  if (!session || session.pollTimer) return
  session.pollTimer = setInterval(() => {
    void pollSession(hub, sessionId)
  }, POLL_INTERVAL_MS)
  if (typeof session.pollTimer.unref === "function") session.pollTimer.unref()
  void pollSession(hub, sessionId)
}

async function pollSession(hub: RealtimeHub, sessionId: string): Promise<void> {
  const session = hub.sessions.get(sessionId)
  if (!session || session.polling) return
  session.polling = true
  try {
    const state = await getLiveSessionState(sessionId)
    const fingerprint = computeStateFingerprint(state)
    if (session.lastFingerprint === null) {
      session.lastFingerprint = fingerprint
      return
    }
    if (fingerprint !== session.lastFingerprint) {
      session.lastFingerprint = fingerprint
      emitLocal(sessionId, { type: "state", sessionId, state: toPublicLiveState(state), fingerprint })
    }
  } catch {
    // OFBiz 暂不可达时静默，下一轮重试
  } finally {
    session.polling = false
  }
}

/** 断线重连补拉：按 lastMessageId 返回其后的可见消息；无 lastMessageId 时返回最近 30 条可见消息 */
export function pickMissedVisibleMessages(
  messages: LiveMessage[],
  lastMessageId: string | null
): LiveMessage[] {
  const visible = (messages ?? []).filter((m) => (m.auditStatusId ?? "MSG_VISIBLE") === "MSG_VISIBLE")
  if (!lastMessageId) return visible.slice(-30)
  const lastNum = Number(lastMessageId)
  if (Number.isFinite(lastNum)) {
    return visible.filter((m) => {
      const n = Number(m.liveMessageId)
      return Number.isFinite(n) && n > lastNum
    })
  }
  const idx = visible.findIndex((m) => m.liveMessageId === lastMessageId)
  return idx >= 0 ? visible.slice(idx + 1) : visible.slice(-30)
}
