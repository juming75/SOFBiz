/* eslint-disable */
/**
 * 将直播间机器人配置的 agentEndpoint 指向自研 MCP Server（幂等）。
 * 仅改 CarpaiLiveRobotConfig.agent_endpoint 一个字段，可通过 RESTORE=1 还原为原值。
 *
 * 环境变量（无内置凭据）：
 *   OFBIZ_DATABASE_URL       postgres://...（必填）
 *   MCP_ENDPOINT             如 http://127.0.0.1:8790/mcp（必填，除非 RESTORE=1）
 *   MCP_ROBOT_CONFIG_ID      默认 LIVE-ROBOT-9000
 *   MCP_RESTORE_ENDPOINT     还原值（默认 mcp://carpai-mcp/live-guide）
 *   RESTORE=1                还原 agent_endpoint
 */
const { Client } = require("pg")

const robotConfigId = process.env.MCP_ROBOT_CONFIG_ID || "LIVE-ROBOT-9000"
const restore = process.env.RESTORE === "1"
const fallbackEndpoint = process.env.MCP_RESTORE_ENDPOINT || "mcp://carpai-mcp/live-guide"
const endpoint = restore ? fallbackEndpoint : process.env.MCP_ENDPOINT

if (!process.env.OFBIZ_DATABASE_URL) {
  console.error("缺少 OFBIZ_DATABASE_URL")
  process.exit(2)
}
if (!endpoint) {
  console.error("缺少 MCP_ENDPOINT（如 http://127.0.0.1:8790/mcp）；还原请设置 RESTORE=1")
  process.exit(2)
}
if (!restore && !/^https?:\/\//.test(endpoint)) {
  console.error(`MCP_ENDPOINT 必须是 http(s) 地址: ${endpoint}`)
  process.exit(2)
}

async function main() {
  const db = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
  await db.connect()
  try {
    const before = await db.query(
      "select robot_config_id, agent_endpoint from carpai_live_robot_config where robot_config_id = $1",
      [robotConfigId]
    )
    if (!before.rows.length) {
      console.error(`机器人配置不存在: ${robotConfigId}`)
      process.exit(1)
    }
    const updated = await db.query(
      "update carpai_live_robot_config set agent_endpoint = $2 where robot_config_id = $1 returning robot_config_id, agent_endpoint",
      [robotConfigId, endpoint]
    )
    console.log(
      JSON.stringify(
        {
          robotConfigId,
          previous: before.rows[0].agent_endpoint,
          current: updated.rows[0].agent_endpoint,
          restored: restore,
        },
        null,
        2
      )
    )
  } finally {
    await db.end()
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
