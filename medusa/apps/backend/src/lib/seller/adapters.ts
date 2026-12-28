/**
 * 外部流量/广告数据可插拔适配器（契约见 contracts/mappings/seller-data.md §6）。
 * P0 仅启用 fixture；ga4/gtm/meta 无凭据时返回 not_configured，不伪造成功。
 */

export type DataOrigin = "fixture" | "live"

export interface TrafficObservationInput {
  /** 行级租户/店铺 scope；由管理端同步路由按授权 scope 戳记，适配器自身不感知租户。 */
  scope_id?: string
  provider: string
  data_origin: DataOrigin
  metric_date: Date
  channel: string | null
  campaign: string | null
  sessions: number | null
  users: number | null
  conversions: number | null
  spend_amount: string | null
  currency_code: string | null
  impressions: number | null
  clicks: number | null
  dedupe_key: string
}

export interface AdapterHealth {
  provider: string
  status: "ok" | "not_configured"
  message: string | null
  checked_at: string
}

export interface PullResult {
  observations: TrafficObservationInput[]
  data_origin: DataOrigin
}

export interface PushConversionInput {
  order_id: string
  amount: string
  currency_code: string
  occurred_at?: string
}

export interface PushConversionResult {
  provider: string
  status: "accepted" | "not_configured"
  data_origin: DataOrigin | null
  message: string | null
}

export interface TrafficDataAdapter {
  provider: string
  dataOrigin: DataOrigin
  isConfigured(): boolean
  healthCheck(now?: Date): Promise<AdapterHealth>
  pullTraffic(input: { days: number; now?: Date }): Promise<PullResult>
  pullSpend(input: { days: number; now?: Date }): Promise<PullResult>
  pushConversion(input: PushConversionInput): Promise<PushConversionResult>
}

export class AdapterNotConfiguredError extends Error {
  readonly code = 42246
  readonly provider: string
  constructor(provider: string) {
    super(`外部流量适配器 ${provider} 未配置（not_configured）`)
    this.name = "AdapterNotConfiguredError"
    this.provider = provider
  }
}

export class AdapterCallError extends Error {
  readonly code = 50204
  readonly provider: string
  constructor(provider: string, message: string) {
    super(`外部流量适配器 ${provider} 调用失败: ${message}`)
    this.name = "AdapterCallError"
    this.provider = provider
  }
}

const FIXTURE_CHANNELS: Array<{
  channel: string
  campaign: string
  conversionRate: number
  baseSessions: number
  paid: boolean
}> = [
  { channel: "organic_search", campaign: "seo", conversionRate: 0.03, baseSessions: 110, paid: false },
  { channel: "paid_social", campaign: "social_retarget", conversionRate: 0.02, baseSessions: 90, paid: true },
  { channel: "direct", campaign: "none", conversionRate: 0.015, baseSessions: 70, paid: false },
  { channel: "referral", campaign: "partner", conversionRate: 0.01, baseSessions: 45, paid: false },
]

function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * 确定性 fixture 观测数据：按日期与渠道种子生成，不依赖网络/随机数，重复同步结果一致。
 * 所有记录 data_origin=fixture，指标响应会显式标注，不得当作真实平台数据。
 */
export function buildFixtureObservations(days: number, now: Date = new Date()): TrafficObservationInput[] {
  const safeDays = Math.min(Math.max(Math.floor(days), 1), 90)
  const observations: TrafficObservationInput[] = []
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  for (let dayIndex = 0; dayIndex < safeDays; dayIndex += 1) {
    const day = new Date(todayUtc - dayIndex * 24 * 60 * 60 * 1000)
    const dateKey = utcDateKey(day)
    FIXTURE_CHANNELS.forEach((config, channelIndex) => {
      const sessions = config.baseSessions + ((dayIndex * 37 + channelIndex * 53) % 60)
      const users = Math.round(sessions * 0.8)
      const conversions = Math.round(sessions * config.conversionRate)
      const clicks = config.paid ? Math.round(sessions * 0.45) : null
      const impressions = config.paid ? Math.round(sessions * 18) : null
      const spend = config.paid ? (120 + ((dayIndex * 17) % 80)).toFixed(2) : null
      observations.push({
        provider: "fixture",
        data_origin: "fixture",
        metric_date: day,
        channel: config.channel,
        campaign: config.campaign,
        sessions,
        users,
        conversions,
        spend_amount: spend,
        currency_code: spend ? "usd" : null,
        impressions,
        clicks,
        dedupe_key: `fixture:${dateKey}:${config.channel}:${config.campaign}`,
      })
    })
  }
  return observations
}

const fixtureAdapter: TrafficDataAdapter = {
  provider: "fixture",
  dataOrigin: "fixture",
  isConfigured() {
    return true
  },
  async healthCheck(now: Date = new Date()) {
    return {
      provider: "fixture",
      status: "ok",
      message: "fixture 演示适配器可用（数据标记为 fixture，非真实平台数据）",
      checked_at: now.toISOString(),
    }
  },
  async pullTraffic(input) {
    return { observations: buildFixtureObservations(input.days, input.now), data_origin: "fixture" }
  },
  async pullSpend(input) {
    return { observations: buildFixtureObservations(input.days, input.now), data_origin: "fixture" }
  },
  async pushConversion(input) {
    return {
      provider: "fixture",
      status: "accepted",
      data_origin: "fixture",
      message: `fixture 适配器已记录转化回传（order=${input.order_id}），未发送到外部平台`,
    }
  },
}

interface PlaceholderProvider {
  provider: string
  envKey: string
  dataOrigin: DataOrigin
}

const PLACEHOLDER_PROVIDERS: PlaceholderProvider[] = [
  { provider: "ga4", envKey: "GA4_CREDENTIALS_JSON", dataOrigin: "live" },
  { provider: "gtm", envKey: "GTM_CONTAINER_ID", dataOrigin: "live" },
  { provider: "meta", envKey: "META_CAPI_TOKEN", dataOrigin: "live" },
]

function createPlaceholderAdapter(config: PlaceholderProvider): TrafficDataAdapter {
  const configured = () => Boolean(process.env[config.envKey]?.trim())
  return {
    provider: config.provider,
    dataOrigin: config.dataOrigin,
    isConfigured: configured,
    async healthCheck(now: Date = new Date()) {
      if (!configured()) {
        return {
          provider: config.provider,
          status: "not_configured",
          message: `缺少环境变量 ${config.envKey}（P0 未接入真实平台）`,
          checked_at: now.toISOString(),
        }
      }
      return {
        provider: config.provider,
        status: "not_configured",
        message: `${config.provider} 适配器在 P0 仅提供接口占位，真实拉取/回传尚未启用`,
        checked_at: now.toISOString(),
      }
    },
    async pullTraffic() {
      if (!configured()) throw new AdapterNotConfiguredError(config.provider)
      throw new AdapterCallError(config.provider, "P0 仅提供接口占位，未启用真实平台调用")
    },
    async pullSpend() {
      if (!configured()) throw new AdapterNotConfiguredError(config.provider)
      throw new AdapterCallError(config.provider, "P0 仅提供接口占位，未启用真实平台调用")
    },
    async pushConversion() {
      if (!configured()) {
        return {
          provider: config.provider,
          status: "not_configured",
          data_origin: null,
          message: `缺少环境变量 ${config.envKey}，未发送转化回传`,
        }
      }
      throw new AdapterCallError(config.provider, "P0 仅提供接口占位，未启用真实平台调用")
    },
  }
}

const ADAPTERS: Record<string, TrafficDataAdapter> = {
  fixture: fixtureAdapter,
  ...Object.fromEntries(PLACEHOLDER_PROVIDERS.map((item) => [item.provider, createPlaceholderAdapter(item)])),
}

export const ADAPTER_PROVIDERS = ["fixture", "ga4", "gtm", "meta"] as const

export function getTrafficAdapter(provider: string): TrafficDataAdapter | null {
  return ADAPTERS[provider] ?? null
}

export function listTrafficAdapters(now: Date = new Date()) {
  return ADAPTER_PROVIDERS.map((provider) => {
    const adapter = ADAPTERS[provider]
    const configured = adapter.isConfigured()
    return {
      provider,
      configured,
      data_origin: adapter.dataOrigin,
      status: configured ? "ok" : "not_configured",
      message: configured
        ? provider === "fixture"
          ? "fixture 演示适配器可用（数据标记为 fixture）"
          : "已检测到凭据环境变量，但 P0 真实调用尚未启用"
        : provider === "fixture"
          ? null
          : "未配置凭据环境变量（P0 未接入真实平台）",
      checked_at: now.toISOString(),
    }
  })
}
