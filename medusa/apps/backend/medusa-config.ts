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
    }
  },
  modules: [
    { resolve: "./src/modules/store-profile" },
    { resolve: "./src/modules/settlement" },
    { resolve: "./src/modules/ofbiz-adapter" },
    { resolve: "./src/modules/live-attribution" },
    { resolve: "./src/modules/growth" },
    { resolve: "./src/modules/erp-integration" },
    {
      resolve: "@medusajs/medusa/auth",
      options: {
        providers: authProviders,
      },
    },
  ],
})
