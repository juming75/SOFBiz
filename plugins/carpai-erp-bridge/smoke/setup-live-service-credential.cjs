/* eslint-disable */
/**
 * O-3 最小权限直播服务凭证初始化（幂等，本地/目标环境执行）。
 * 创建/更新 OFBiz UserLogin：仅 REST-API 安全组、party 绑定到目标店铺 payToPartyId（默认 Company，对应 store 9000），
 * 不授予 admin 账号；用于 storefront/直播服务调用 OFBiz REST。
 *
 * 环境变量（无内置凭据）：
 *   CARPAI_LIVE_SVC_PASSWORD     必填，服务凭证密码（生产由密钥管理系统注入，禁止入库）
 *   CARPAI_LIVE_SVC_USER         默认 carpai_live_svc
 *   CARPAI_LIVE_SVC_PARTY_ID     默认 Company（必须等于目标 ProductStore.payToPartyId）
 *   OFBIZ_DATABASE_URL           postgres://...
 */
const crypto = require("crypto")
const { Client } = require("pg")

const user = process.env.CARPAI_LIVE_SVC_USER || "carpai_live_svc"
const password = process.env.CARPAI_LIVE_SVC_PASSWORD
const partyId = process.env.CARPAI_LIVE_SVC_PARTY_ID || "Company"

if (!password) {
  console.error("缺少 CARPAI_LIVE_SVC_PASSWORD")
  process.exit(2)
}
if (!process.env.OFBIZ_DATABASE_URL) {
  console.error("缺少 OFBIZ_DATABASE_URL")
  process.exit(2)
}

async function main() {
  const hash = "{SHA}" + crypto.createHash("sha1").update(password, "utf8").digest("hex")
  const db = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
  await db.connect()
  try {
    await db.query(
      `insert into user_login (user_login_id, current_password, enabled, is_system, party_id)
       values ($1, $2, 'Y', 'N', $3)
       on conflict (user_login_id) do update
       set current_password = excluded.current_password, enabled = 'Y', party_id = excluded.party_id`,
      [user, hash, partyId]
    )
    await db.query(
      `insert into user_login_security_group (user_login_id, group_id, from_date)
       values ($1, 'REST-API', now())
       on conflict do nothing`,
      [user]
    )
    const row = await db.query(
      `select u.user_login_id, u.enabled, u.party_id, g.group_id
       from user_login u left join user_login_security_group g on g.user_login_id = u.user_login_id
       where u.user_login_id = $1`,
      [user]
    )
    console.log("provisioned:", JSON.stringify(row.rows))
  } finally {
    await db.end()
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
