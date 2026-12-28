import { loadEnv, defineConfig } from '@medusajs/framework/utils'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

/**
 * 认证提供方：
 * - emailpass：邮箱 + 密码（默认）
 * - phoneotp：手机号 + 短信验证码（未配置短信服务时，验证码打印到后端日志）
 * - wechat：微信开放平台网站扫码登录，仅在配置了 AppID/Secret/回调地址时注册
 */
const authProviders: any[] = [
  { resolve: '@medusajs/medusa/auth-emailpass', id: 'emailpass' },
  { resolve: './src/modules/auth-phone', id: 'phoneotp' },
]

if (
  process.env.WECHAT_APP_ID &&
  process.env.WECHAT_APP_SECRET &&
  process.env.WECHAT_CALLBACK_URL
) {
  authProviders.push({
    resolve: './src/modules/auth-wechat',
    id: 'wechat',
    options: {
      appId: process.env.WECHAT_APP_ID,
      appSecret: process.env.WECHAT_APP_SECRET,
      callbackUrl: process.env.WECHAT_CALLBACK_URL,
      storeTokens: false,
    },
  })
}

/**
 * SOFBiz 统一登录（Medusa Admin SSO）与独立登录收敛开关：
 * - SOFBIZ_UNIFIED_LOGIN_URL + OFBIZ_REST_URL/OFBIZ_REST_BASE 同时配置才注册 sofbiz redirect provider；
 * - SOFBIZ_MEDUSA_LOGIN_CONVERGE=true 时把 user（管理员）actor 的登录方式收敛为仅 sofbiz，
 *   内置 /auth/user/emailpass 等独立登录接口返回 403，dashboard /app/login 只显示「SOFBiz 统一登录」按钮；
 *   置为 false 或不配置时保留 emailpass（CI 自动化与回退路径）。
 */
const sofbizOfbizRestBase = (
  process.env.OFBIZ_REST_BASE ||
  (process.env.OFBIZ_REST_URL
    ? `${process.env.OFBIZ_REST_URL.replace(/\/+$/, '')}/carpai`
    : '')
).replace(/\/+$/, '')

const sofbizUnifiedLoginUrl = process.env.SOFBIZ_UNIFIED_LOGIN_URL?.trim() || ''

const sofbizCallbackOrigins = [
  ...new Set(
    (
      process.env.SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS ||
      'http://127.0.0.1:9000,http://localhost:9000'
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  ),
]

const sofbizSsoEnabled = Boolean(sofbizUnifiedLoginUrl && sofbizOfbizRestBase)

if (sofbizSsoEnabled) {
  authProviders.push({
    resolve: './src/modules/auth-sofbiz',
    id: 'sofbiz',
    options: {
      unifiedLoginUrl: sofbizUnifiedLoginUrl,
      storefrontSsoPath: process.env.SOFBIZ_STOREFRONT_SSO_PATH || '/auth/sso/medusa',
      ofbizRestBase: sofbizOfbizRestBase,
      allowedCallbackOrigins: sofbizCallbackOrigins,
      stateTtlSeconds: Number(process.env.SOFBIZ_SSO_STATE_TTL_SECONDS || 300),
    },
  })
}

const convergeAdminLogin =
  sofbizSsoEnabled && process.env.SOFBIZ_MEDUSA_LOGIN_CONVERGE === 'true'

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    // 生产使用 Memurai (Redis 7.2 协议) 或 Redis 6+，支持 RESP3
    redisUrl: process.env.REDIS_URL,
    // 仅本地 HTTP 走查/联调可设 MEDUSA_COOKIE_SECURE=false 让管理端 session cookie 下发；
    // 生产环境禁止设置（默认 NODE_ENV=production 时 cookie 为 Secure + SameSite=Lax）
    ...(process.env.MEDUSA_COOKIE_SECURE === 'false' ? { cookieOptions: { secure: false } } : {}),
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
      ...(convergeAdminLogin ? { authMethodsPerActor: { user: ['sofbiz'] } } : {}),
    }
  },
  modules: [
    { resolve: "./src/modules/store-profile" },
    { resolve: "./src/modules/erp-cost" },
    { resolve: "./src/modules/settlement" },
    { resolve: "./src/modules/ofbiz-adapter" },
    { resolve: "./src/modules/live-attribution" },
    { resolve: "./src/modules/growth" },
    { resolve: "./src/modules/channel-hub" },
    { resolve: "./src/modules/erp-integration" },
    {
      resolve: "@medusajs/medusa/auth",
      options: {
        providers: authProviders,
      },
    },
  ],
})
