/**
 * M14 LIVE 直播安全回归冒烟（T30）
 *
 * 覆盖：匿名/非法 token 拒绝（401）、他店用户越权写操作（房间/场次/脚本/小黄车/开播关播/发券/机器人配置/建间/弹幕审核/伪造 ROBOT 角色）
 *       必须 403/40301 且数据未被篡改、读接口按 storeId 隔离、观众消息身份/ID 服务端收敛、匿名弹幕按 guestToken 限流（5/10s）、
 *       AI 标识与 roleTypeId/filteredFlag 落库回归、PRE_MODERATE 强制待审与审核留痕。
 *
 * 运行（与 live-api-smoke.cjs 同口径）：
 *   SMOKE_ALLOW_WRITES=1 OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=*** \
 *   OFBIZ_DATABASE_URL=postgres://... node plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs
 *
 * 说明：脚本会临时创建非管理员用户 t30_store_b（仅 REST-API 组、party 与店铺无关）用于越权用例，
 *      结束时删除该用户、测试弹幕并恢复房间审核模式；必须指向一次性本地/CI 环境，禁止指向生产库。
 */
const http = require("http")
const crypto = require("crypto")
const fs = require("fs")
const path = require("path")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const OFBIZ_BASE = process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
const OFBIZ = `${OFBIZ_BASE}/rest/carpai`

function readEnv(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=")
    if (idx > 0 && !line.trim().startsWith("#")) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}

const backendEnv = readEnv(path.join(REPO_ROOT, "medusa/apps/backend/.env"))
const env = { ...backendEnv, ...process.env }
const OFBIZ_USER = env.OFBIZ_REST_USER || env.OFBIZ_USER || ""
const OFBIZ_PASS = env.OFBIZ_REST_PASSWORD || ""
const OFBIZ_DB_URL = env.OFBIZ_DATABASE_URL || ""

if (env.SMOKE_ALLOW_WRITES !== "1") {
  console.error("拒绝执行：未设置 SMOKE_ALLOW_WRITES=1（脚本会临时写入用户/弹幕测试数据，仅允许一次性本地/CI 环境）")
  process.exit(2)
}
if (!OFBIZ_USER || !OFBIZ_PASS || !OFBIZ_DB_URL) {
  console.error("缺少环境变量：OFBIZ_REST_USER / OFBIZ_REST_PASSWORD / OFBIZ_DATABASE_URL")
  process.exit(2)
}

const RUN = Date.now()
const NONADMIN_USER = "t30_store_b"
const NONADMIN_PASS = "T30Pass!2026"
const NONADMIN_PARTY = "T30PartyB"
const results = []
const createdIds = []

function record(name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail })
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`)
}

function req(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const payload = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body)
    const h = { "Accept-Language": "zh-CN", ...headers }
    if (payload !== null && !h["Content-Type"]) h["Content-Type"] = "application/json"
    if (payload !== null) h["Content-Length"] = Buffer.byteLength(payload)
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      let raw = ""
      res.setEncoding("utf8")
      res.on("data", (c) => (raw += c))
      res.on("end", () => {
        let json = null
        try {
          json = JSON.parse(raw)
        } catch {}
        resolve({ status: res.statusCode, body: json })
      })
    })
    r.on("error", reject)
    if (payload !== null) r.write(payload)
    r.end()
  })
}

async function mintToken(user, pass) {
  const basic = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64")
  const r = await req(`${OFBIZ_BASE}/rest/auth/carpai/token`, {
    method: "POST",
    headers: { Authorization: basic },
    body: {},
  })
  return r.body?.data?.access_token || null
}

async function main() {
  const db = new Client({ connectionString: OFBIZ_DB_URL })
  await db.connect()
  const sha1 = crypto.createHash("sha1").update(NONADMIN_PASS).digest("hex")
  const tempP17 = { roomId: null, sessionId: null }

  const cleanupUser = async () => {
    await db.query("DELETE FROM user_login_history WHERE user_login_id = $1", [NONADMIN_USER])
    await db.query("DELETE FROM user_login_security_group WHERE user_login_id = $1", [NONADMIN_USER])
    await db.query("DELETE FROM user_login WHERE user_login_id = $1", [NONADMIN_USER])
    await db.query("DELETE FROM party WHERE party_id = $1", [NONADMIN_PARTY])
  }

  await cleanupUser()
  await db.query(
    "INSERT INTO party (party_id, party_type_id, created_stamp, last_updated_stamp) VALUES ($1, 'PERSON', now(), now())",
    [NONADMIN_PARTY]
  )
  await db.query(
    "INSERT INTO user_login (user_login_id, party_id, current_password, enabled, created_stamp, last_updated_stamp) VALUES ($1, $2, $3, 'Y', now(), now())",
    [NONADMIN_USER, NONADMIN_PARTY, `{SHA}${sha1}`]
  )
  await db.query(
    "INSERT INTO user_login_security_group (user_login_id, group_id, from_date, thru_date) VALUES ($1, 'REST-API', now(), null)",
    [NONADMIN_USER]
  )

  try {
    const adminToken = await mintToken(OFBIZ_USER, OFBIZ_PASS)
    const nonAdminToken = await mintToken(NONADMIN_USER, NONADMIN_PASS)
    record("管理员/非管理员 JWT 签发", Boolean(adminToken && nonAdminToken), `admin=${Boolean(adminToken)} nonAdmin=${Boolean(nonAdminToken)}`)
    if (!adminToken || !nonAdminToken) return

    const A = { Authorization: `Bearer ${adminToken}` }
    const N = { Authorization: `Bearer ${nonAdminToken}` }

    const roomsAdmin = await req(`${OFBIZ}/live/rooms`, { headers: A })
    const room0 = (roomsAdmin.body?.data?.items || []).find((r) => r.liveRoomId === "LIVE-ROOM-9000")
    const originalRoomName = room0?.roomName

    const anonGet = await req(`${OFBIZ}/live/rooms`, { headers: {} })
    record("匿名读房间列表拒绝 401", anonGet.status === 401, `HTTP ${anonGet.status}`)

    const anonPost = await req(`${OFBIZ}/live/rooms`, { method: "POST", headers: {}, body: { storeId: "9000", roomName: "T30匿名建间" } })
    record("匿名写建房间拒绝 401", anonPost.status === 401, `HTTP ${anonPost.status} code=${anonPost.body?.code}`)

    const badTok = await req(`${OFBIZ}/live/rooms`, { headers: { Authorization: "Bearer invalid.token.value" } })
    record("非法 token 拒绝 401", badTok.status === 401, `HTTP ${badTok.status}`)

    const existingMsgs = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/messages?limit=1`, { headers: A })
    const existingMsgId = existingMsgs.body?.data?.items?.[0]?.liveMessageId || "999999"
    const denyCases = [
      ["他店用户改 B 店房间信息", "PATCH", "/live/rooms/LIVE-ROOM-9000", { roomName: "T30越权改名" }],
      ["他店用户建场次", "POST", "/live/sessions", { liveRoomId: "LIVE-ROOM-9000" }],
      ["他店用户改讲解脚本", "POST", "/live/sessions/LIVE-SES-9001/cues", { cueType: "TALK", cueText: "T30越权脚本" }],
      ["他店用户改小黄车", "POST", "/live/sessions/LIVE-SES-9001/products", { productId: "CTN-001", livePrice: 1.0, stockQuota: 1 }],
      ["他店用户开播", "POST", "/live/sessions/LIVE-SES-9001/start", {}],
      ["他店用户发券", "POST", "/live/sessions/LIVE-SES-9001/coupons", { couponName: "T30越权券", totalQty: 1, grantQty: 1 }],
      ["他店用户建机器人配置", "POST", "/live/robot-configs", { storeId: "9000", configName: "T30越权机器人", agentId: "T30_AGENT" }],
      ["他店用户建房间（A 店主体写 B 店）", "POST", "/live/rooms", { storeId: "9000", roomName: "T30越权建间" }],
      ["他店用户关播", "POST", "/live/sessions/LIVE-SES-9001/end", {}],
      ["他店用户审核弹幕（已存在消息）", "POST", `/live/messages/${existingMsgId}/moderate`, { action: "APPROVE" }],
      ["他店用户伪造 ROBOT 角色发弹幕", "POST", "/live/sessions/LIVE-SES-9001/messages", { roleTypeId: "ROBOT", msgType: "TEXT", content: `T30越权伪造-${RUN}`, guestToken: `t30-spoof-${RUN}` }],
    ]
    for (const [name, method, p, body] of denyCases) {
      const r = await req(`${OFBIZ}${p}`, { method, headers: N, body })
      const pass = r.status === 403 && (r.body?.code === 40301 || r.body?.code === 403)
      record(`${name} 拒绝 403/40301`, pass, `HTTP ${r.status} code=${r.body?.code} msg=${(r.body?.message || "").slice(0, 40)}`)
    }

    const roomAfter = await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { headers: A })
    const stateAfter = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: A })
    record(
      "越权尝试后数据未被篡改",
      roomAfter.body?.data?.roomName === originalRoomName && stateAfter.body?.data?.session?.statusId === "LS_LIVE",
      `roomName=${roomAfter.body?.data?.roomName} sessionStatus=${stateAfter.body?.data?.session?.statusId}`
    )

    const isolated = await req(`${OFBIZ}/live/rooms?storeId=9999`, { headers: A })
    const isoItems = isolated.body?.data?.items || []
    record("读接口按 storeId 隔离（storeId=9999 → 0 条）", isolated.status === 200 && isoItems.length === 0, `HTTP ${isolated.status} count=${isoItems.length}`)

    const viewerPost = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/messages`, {
      method: "POST",
      headers: A,
      body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T30观众身份-${RUN}`, guestToken: `t30-viewer-${RUN}`, auditStatusId: "MSG_VISIBLE", filteredFlag: "N", liveMessageId: "T30-FAKE-ID" },
    })
    const vd = viewerPost.body?.data || {}
    if (vd.liveMessageId) createdIds.push(vd.liveMessageId)
    const viewerRow = vd.liveMessageId
      ? (await db.query("SELECT guest_token, party_id, role_type_id FROM carpai_live_message WHERE live_message_id = $1", [vd.liveMessageId])).rows[0]
      : null
    record(
      "观众消息身份/ID 服务端收敛（guestToken 生效、不继承调用方身份、忽略客户端 liveMessageId）",
      viewerPost.status === 201 && vd.liveMessageId !== "T30-FAKE-ID" && viewerRow?.guest_token === `t30-viewer-${RUN}` && viewerRow?.party_id == null && viewerRow?.role_type_id === "VIEWER",
      `HTTP ${viewerPost.status} id=${vd.liveMessageId} guestToken=${viewerRow?.guest_token} partyId=${viewerRow?.party_id} role=${viewerRow?.role_type_id}`
    )

    const guest = `t30-rl-${RUN}`
    const rlStatuses = []
    for (let i = 1; i <= 6; i++) {
      const r = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/messages`, {
        method: "POST",
        headers: A,
        body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T30限流-${RUN}-${i}`, guestToken: guest },
      })
      rlStatuses.push({ status: r.status, code: r.body?.code })
      if (r.status === 201 && r.body?.data?.liveMessageId) createdIds.push(r.body.data.liveMessageId)
    }
    const otherGuest = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/messages`, {
      method: "POST",
      headers: A,
      body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T30限流-换人-${RUN}`, guestToken: `t30-rl2-${RUN}` },
    })
    if (otherGuest.status === 201 && otherGuest.body?.data?.liveMessageId) createdIds.push(otherGuest.body.data.liveMessageId)
    const first5 = rlStatuses.slice(0, 5).every((x) => x.status === 201 && x.code === 0)
    const sixth = rlStatuses[5]
    record(
      "匿名弹幕限流按 guestToken 独立计数（同人第 6 条 429/42901，换人 201）",
      first5 && sixth.status === 429 && sixth.code === 42901 && otherGuest.status === 201,
      `${JSON.stringify(rlStatuses)} otherGuest=${otherGuest.status}`
    )

    const rr = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/robot/reply`, {
      method: "POST",
      headers: A,
      body: { content: "CTN-001 多少钱", provider: "local" },
    })
    const rd = rr.body?.data || {}
    if (rd.replyMessageId) createdIds.push(rd.replyMessageId)
    const robotRow = rd.replyMessageId
      ? (await db.query("SELECT role_type_id, filtered_flag FROM carpai_live_message WHERE live_message_id = $1", [rd.replyMessageId])).rows[0]
      : null
    record(
      "AI 标识回归（机器人回复含显式 AI 标识 + roleTypeId=ROBOT + filteredFlag=Y）",
      rr.status === 200 && rd.provider === "local" && typeof rd.reply === "string" && rd.aiLabelText && rd.reply.includes(rd.aiLabelText) && robotRow?.role_type_id === "ROBOT" && robotRow?.filtered_flag === "Y",
      `HTTP ${rr.status} provider=${rd.provider} labelInReply=${Boolean(rd.reply && rd.aiLabelText && rd.reply.includes(rd.aiLabelText))} dbRole=${robotRow?.role_type_id} dbFiltered=${robotRow?.filtered_flag}`
    )

    const patchMod = await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: A, body: { moderationMode: "PRE_MODERATE" } })
    const pend = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/messages`, {
      method: "POST",
      headers: A,
      body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T30待审-${RUN}`, guestToken: `t30-mod-${RUN}`, auditStatusId: "MSG_VISIBLE", filteredFlag: "N" },
    })
    const pendId = pend.body?.data?.liveMessageId
    if (pendId) createdIds.push(pendId)
    const mod = pendId
      ? await req(`${OFBIZ}/live/messages/${pendId}/moderate`, { method: "POST", headers: A, body: { action: "APPROVE" } })
      : { status: 0, body: {} }
    const md = mod.body?.data || {}
    record(
      "弹幕审核留痕（PRE_MODERATE 强制待审、忽略伪造 auditStatusId → APPROVE 记录审核人/时间）",
      patchMod.status === 200 && pend.status === 201 && pend.body?.data?.auditStatusId === "MSG_PENDING" && mod.status === 200 && md.auditStatusId === "MSG_VISIBLE" && md.auditedByUserLogin === OFBIZ_USER && Boolean(md.auditedDate),
      `patch=${patchMod.status} pendHTTP=${pend.status} pendingAudit=${pend.body?.data?.auditStatusId} modHTTP=${mod.status} auditedBy=${md.auditedByUserLogin} auditedDate=${md.auditedDate ? "set" : "missing"}`
    )
    await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: A, body: { moderationMode: "AUTO_VISIBLE" } })

    // AC-1 契约：串行重复建间 409/40902 且带回 existingLiveRoomId
    const dupRoom = await req(`${OFBIZ}/live/rooms`, { method: "POST", headers: A, body: { storeId: "9000", roomName: "T30重复建间" } })
    record(
      "AC-1 串行重复建间 409/40902 且带回 existingLiveRoomId",
      dupRoom.status === 409 && dupRoom.body?.code === 40902 && dupRoom.body?.data?.existingLiveRoomId === "LIVE-ROOM-9000",
      `HTTP ${dupRoom.status} code=${dupRoom.body?.code} existingLiveRoomId=${dupRoom.body?.data?.existingLiveRoomId}`
    )

    // AC-2 状态机：关播 → 重开播，actualEndDate 清空、首次 actualStartDate 保留、直播价恢复
    const stBefore = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: A })
    const firstStart = stBefore.body?.data?.session?.actualStartDate
    const firstCueSeq = stBefore.body?.data?.cues?.[0]?.cueSeq ?? 1
    const ended = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/end`, { method: "POST", headers: A, body: {} })
    const valEnded = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/validate`, { method: "POST", headers: A, body: { items: [{ productId: "CTN-001", quantity: 1 }] } })
    const restarted = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/start`, { method: "POST", headers: A, body: {} })
    const stAfter = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: A })
    const valRestarted = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/validate`, { method: "POST", headers: A, body: { items: [{ productId: "CTN-001", quantity: 1 }] } })
    record(
      "AC-2 关播→重开播恢复直播价（清 actualEndDate、保留首次 actualStartDate）",
      ended.status === 200 && valEnded.status === 422 && valEnded.body?.code === 42211 && restarted.status === 200 &&
        stAfter.body?.data?.session?.statusId === "LS_LIVE" && stAfter.body?.data?.session?.actualEndDate == null &&
        stAfter.body?.data?.session?.actualStartDate === firstStart && Boolean(firstStart) &&
        valRestarted.status === 200 && valRestarted.body?.data?.items?.[0]?.priceSource === "LIVE_PRICE",
      `end=${ended.status} valEnded=${valEnded.status}/${valEnded.body?.code} restart=${restarted.status} status=${stAfter.body?.data?.session?.statusId} endDate=${stAfter.body?.data?.session?.actualEndDate} startKept=${stAfter.body?.data?.session?.actualStartDate === firstStart} valRestarted=${valRestarted.status}/${valRestarted.body?.data?.items?.[0]?.priceSource}`
    )

    // AC-3 约束：重复 cueSeq → 409/40901（不回显 SQL）；PRODUCT_CARD 缺 productId → 400/40002
    const cueDup = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/cues`, { method: "POST", headers: A, body: { cueType: "TALK", cueText: "T30重复seq", cueSeq: firstCueSeq } })
    const cueDupMsg = String(cueDup.body?.message || "")
    record(
      "AC-3 重复 cueSeq 返回 409/40901 且不回显 SQL 异常",
      cueDup.status === 409 && cueDup.body?.code === 40901 && !/SQL|constraint|exception/i.test(cueDupMsg),
      `HTTP ${cueDup.status} code=${cueDup.body?.code} msg=${cueDupMsg.slice(0, 60)}`
    )
    const cueNoProd = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/cues`, { method: "POST", headers: A, body: { cueType: "PRODUCT_CARD", cueText: "T30缺商品" } })
    record("AC-3 PRODUCT_CARD 缺 productId 返回 400/40002", cueNoProd.status === 400 && cueNoProd.body?.code === 40002, `HTTP ${cueNoProd.status} code=${cueNoProd.body?.code}`)

    // P1-3：非运营身份 /state 不下发机器人内部配置；管理员仍可获取完整配置
    const pubState = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: N })
    const pubCfg = pubState.body?.data?.robotConfig || {}
    const admState = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: A })
    const admCfg = admState.body?.data?.robotConfig || {}
    const pubLeaks = ["promptTemplate", "agentEndpoint", "moderationWords", "knowledgeScope"].filter((k) => k in pubCfg)
    record(
      "P1-3 非运营身份 /state 不下发机器人内部配置（管理员仍可见完整配置）",
      pubState.status === 200 && pubLeaks.length === 0 && Boolean(pubCfg.aiLabelText) && "promptTemplate" in admCfg && "moderationWords" in admCfg,
      `pubHTTP=${pubState.status} pubKeys=${Object.keys(pubCfg).join(",")} leaks=${pubLeaks.join("|") || "none"} admHasFull=${"promptTemplate" in admCfg}`
    )

    // P2-12：机器人配置列表按店铺写权限收紧（非运营身份不可读，且 storeId 必填）
    const rcNoStore = await req(`${OFBIZ}/live/robot-configs`, { headers: A })
    const rcOther = await req(`${OFBIZ}/live/robot-configs?storeId=9000`, { headers: N })
    const rcAdmin = await req(`${OFBIZ}/live/robot-configs?storeId=9000`, { headers: A })
    record(
      "P2-12 机器人配置列表需 storeId 且校验店铺写权限",
      rcNoStore.status === 400 && rcNoStore.body?.code === 40001 && rcOther.status === 403 && rcOther.body?.code === 40301 && rcAdmin.status === 200 && (rcAdmin.body?.data?.count ?? 0) >= 1,
      `noStore=${rcNoStore.status}/${rcNoStore.body?.code} other=${rcOther.status}/${rcOther.body?.code} admin=${rcAdmin.status}/count=${rcAdmin.body?.data?.count}`
    )

    // P2-13：PATCH cue 将类型改为 PRODUCT_CARD 但缺 productId 必须 400/40002
    const tmpCue = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/cues`, { method: "POST", headers: A, body: { cueType: "TALK", cueText: `T30临时cue-${RUN}` } })
    const tmpCueId = tmpCue.body?.data?.scriptCueId
    const badCuePatch = tmpCueId
      ? await req(`${OFBIZ}/live/cues/${tmpCueId}`, { method: "PATCH", headers: A, body: { cueType: "PRODUCT_CARD" } })
      : { status: 0, body: {} }
    if (tmpCueId) await req(`${OFBIZ}/live/cues/${tmpCueId}`, { method: "DELETE", headers: A })
    record(
      "P2-13 PATCH cue 改为 PRODUCT_CARD 缺 productId 返回 400/40002",
      tmpCue.status === 201 && badCuePatch.status === 400 && badCuePatch.body?.code === 40002,
      `create=${tmpCue.status} patch=${badCuePatch.status}/${badCuePatch.body?.code} msg=${String(badCuePatch.body?.message || "").slice(0, 40)}`
    )

    // P2-6：机器人应答接口需店铺写权限
    const replyOther = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/robot/reply`, { method: "POST", headers: N, body: { content: "CTN-001 多少钱", provider: "local" } })
    record("P2-6 机器人应答接口非店铺运营身份拒绝 403/40301", replyOther.status === 403 && replyOther.body?.code === 40301, `HTTP ${replyOther.status} code=${replyOther.body?.code}`)

    // 42212：小黄车商品下架后下单校验整单拒绝，恢复后通过
    const stateForGuard = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/state`, { headers: A })
    const cartItem = (stateForGuard.body?.data?.products || []).find((p) => p.productId === "CTN-001")
    const origLpStatus = cartItem?.lpStatusId || "LP_SHOWING"
    let valRemoved = { status: 0, body: {} }
    let valRestored = { status: 0, body: {} }
    if (cartItem?.liveProductId) {
      await req(`${OFBIZ}/live/products/${cartItem.liveProductId}`, { method: "PATCH", headers: A, body: { lpStatusId: "LP_REMOVED" } })
      valRemoved = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/validate`, { method: "POST", headers: A, body: { items: [{ productId: "CTN-001", quantity: 1 }] } })
      await req(`${OFBIZ}/live/products/${cartItem.liveProductId}`, { method: "PATCH", headers: A, body: { lpStatusId: origLpStatus } })
      valRestored = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/validate`, { method: "POST", headers: A, body: { items: [{ productId: "CTN-001", quantity: 1 }] } })
    }
    record(
      "42212 小黄车商品下架整单拒绝（422/42212），恢复上架后通过",
      Boolean(cartItem?.liveProductId) && valRemoved.status === 422 && valRemoved.body?.code === 42212 && valRestored.status === 200,
      `liveProductId=${cartItem?.liveProductId} removed=${valRemoved.status}/${valRemoved.body?.code} restored=${valRestored.status}`
    )

    // 42214：受限类目未通过资质禁止挂车，恢复后通过
    const roomBefore = await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { headers: A })
    const origRisk = roomBefore.body?.data?.categoryRiskLevel || "NORMAL"
    const origQual = roomBefore.body?.data?.qualificationStatusId || "QUAL_PENDING"
    await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: A, body: { categoryRiskLevel: "RESTRICTED", qualificationStatusId: "QUAL_PENDING" } })
    const blockedAdd = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/products`, { method: "POST", headers: A, body: { productId: "CTN-001", livePrice: 2.0, stockQuota: 10 } })
    await req(`${OFBIZ}/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: A, body: { categoryRiskLevel: origRisk, qualificationStatusId: origQual } })
    record(
      "42214 受限类目未通过资质挂车拒绝（422/42214），恢复设置成功",
      blockedAdd.status === 422 && blockedAdd.body?.code === 42214,
      `addBlocked=${blockedAdd.status}/${blockedAdd.body?.code} restoredRisk=${origRisk} restoredQual=${origQual}`
    )

    // P1-3：storefront 直播间 SSR/RSC 载荷不得包含机器人内部配置（可选，设置 SMOKE_STOREFRONT_BASE 时执行）
    const storefrontBase = env.SMOKE_STOREFRONT_BASE || ""
    if (storefrontBase) {
      const html = await fetch(`${storefrontBase}/live/LIVE-SES-9001`).then((r) => r.text())
      const htmlLeaks = ["promptTemplate", "moderationWords", "agentEndpoint", "knowledgeScope"].filter((k) => html.includes(k))
      record(
        "P1-3 直播间 SSR/RSC 载荷不含机器人内部配置",
        html.includes("LIVE-SES-9001") && htmlLeaks.length === 0,
        `htmlLen=${html.length} leaks=${htmlLeaks.join("|") || "none"}`
      )
    }

    // P1-4R：Medusa 管理端直播代理店铺隔离（可选，配置 SMOKE_MEDUSA_BASE + SMOKE_MEDUSA_OTHER_EMAIL/PASSWORD，
    // 且 Medusa 启动时已设置 LIVE_ADMIN_STORE_MAP：admin→["9000"]、other→["8888"]）
    const medusaBase = env.SMOKE_MEDUSA_BASE || ""
    const otherEmail = env.SMOKE_MEDUSA_OTHER_EMAIL || ""
    const otherPass = env.SMOKE_MEDUSA_OTHER_PASSWORD || ""
    const medusaAdminEmail = env.MEDUSA_ADMIN_EMAIL || ""
    const medusaAdminPass = env.MEDUSA_ADMIN_PASSWORD || ""
    if (medusaBase && otherEmail && otherPass && medusaAdminEmail && medusaAdminPass) {
      const login = async (email, password) => {
        const r = await req(`${medusaBase}/auth/user/emailpass`, { method: "POST", body: { email, password } })
        return r.body?.token || null
      }
      const aToken = await login(medusaAdminEmail, medusaAdminPass)
      const oToken = await login(otherEmail, otherPass)
      record("P1-4R 管理端双管理员登录（允许 9000 / 仅允许 8888）", Boolean(aToken && oToken), `admin=${Boolean(aToken)} other=${Boolean(oToken)}`)
      if (aToken && oToken) {
        const ah = { Authorization: `Bearer ${aToken}` }
        const oh = { Authorization: `Bearer ${oToken}` }
        const list = (b) => (Array.isArray(b?.rooms) ? b.rooms : Array.isArray(b?.items) ? b.items : [])
        const aRooms = await req(`${medusaBase}/admin/live/rooms`, { headers: ah })
        const oRooms = await req(`${medusaBase}/admin/live/rooms`, { headers: oh })
        record(
          "P1-4R ops-other 房间列表不含 9000（admin 正常）",
          aRooms.status === 200 && list(aRooms.body).some((r) => r.liveRoomId === "LIVE-ROOM-9000") && oRooms.status === 200 && list(oRooms.body).length === 0,
          `adminCount=${list(aRooms.body).length} otherCount=${list(oRooms.body).length}`
        )
        const oStore = await req(`${medusaBase}/admin/live/rooms?storeId=9000`, { headers: oh })
        const oCreate = await req(`${medusaBase}/admin/live/rooms`, { method: "POST", headers: oh, body: { storeId: "9000", roomName: "T30越权建间" } })
        const oPatchRoom = await req(`${medusaBase}/admin/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: oh, body: { roomName: "T30越权改名" } })
        const oCues = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/cues`, { headers: oh })
        const oCuePost = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/cues`, { method: "POST", headers: oh, body: { cueType: "TALK", cueText: "T30越权脚本" } })
        const oMsgs = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/messages`, { headers: oh })
        const oAnalytics = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/analytics`, { headers: oh })
        const oStart = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/start`, { method: "POST", headers: oh, body: {} })
        const oRc = await req(`${medusaBase}/admin/live/robot-configs?storeId=9000`, { headers: oh })
        const oOverview = await req(`${medusaBase}/admin/live/analytics/overview?storeId=9000`, { headers: oh })
        const oAttr = await req(`${medusaBase}/admin/live/attributions?session_id=LIVE-SES-9001`, { headers: oh })
        const denyAll = [oStore, oCreate, oPatchRoom, oCues, oCuePost, oMsgs, oAnalytics, oStart, oRc, oOverview, oAttr]
        record(
          "P1-4R ops-other 对 9000 的读/写代理接口全部 403/40301（11 项）",
          denyAll.every((r) => r.status === 403 && r.body?.code === 40301),
          denyAll.map((r) => `${r.status}/${r.body?.code}`).join(",")
        )
        const aCues = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/cues`, { headers: ah })
        const cueList = Array.isArray(aCues.body?.cues) ? aCues.body.cues : Array.isArray(aCues.body?.items) ? aCues.body.items : []
        const cueId = cueList[0]?.scriptCueId
        const oCueNoSess = cueId ? await req(`${medusaBase}/admin/live/cues/${cueId}`, { method: "PATCH", headers: oh, body: { cueText: "T30越权" } }) : { status: 0, body: {} }
        const oCueWithSess = cueId ? await req(`${medusaBase}/admin/live/cues/${cueId}?sessionId=LIVE-SES-9001`, { method: "PATCH", headers: oh, body: { cueText: "T30越权" } }) : { status: 0, body: {} }
        const aCuePatch = cueId ? await req(`${medusaBase}/admin/live/cues/${cueId}?sessionId=LIVE-SES-9001`, { method: "PATCH", headers: ah, body: { cueText: cueList[0]?.cueText ?? "" } }) : { status: 0 }
        const aAnalytics = await req(`${medusaBase}/admin/live/sessions/LIVE-SES-9001/analytics`, { headers: ah })
        record(
          "P1-4R 资源 ID 级接口：ops-other 缺 sessionId 400/40001、带别店 sessionId 403/40301；admin 允许店铺正常 200",
          oCueNoSess.status === 400 && oCueNoSess.body?.code === 40001 && oCueWithSess.status === 403 && oCueWithSess.body?.code === 40301 && aCuePatch.status === 200 && aAnalytics.status === 200,
          `noSess=${oCueNoSess.status}/${oCueNoSess.body?.code} withSess=${oCueWithSess.status}/${oCueWithSess.body?.code} adminCuePatch=${aCuePatch.status} adminAnalytics=${aAnalytics.status}`
        )
        const aRoomsAfter = list((await req(`${medusaBase}/admin/live/rooms`, { headers: ah })).body)
        const roomAfter = aRoomsAfter.find((r) => r.liveRoomId === "LIVE-ROOM-9000")
        record("P1-4R 越权尝试后房间名未被篡改", roomAfter?.roomName === room0?.roomName, `roomName=${roomAfter?.roomName}`)

        // P1-7：资源 ID 级路由必须校验资源确实属于传入的 sessionId（防止自有/允许 sessionId + 他店资源 ID 跨店改/删）
        // 构造 RentalStore 的临时房间/场次/cue/小黄车/弹幕，再用仅允许 9000 的 admin 以 sessionId=LIVE-SES-9001 尝试操作
        const tmpRoom = await req(`${OFBIZ}/live/rooms`, { method: "POST", headers: A, body: { storeId: "RentalStore", roomName: `T31-P1-7临时间-${RUN}` } })
        const tmpRoomId = tmpRoom.body?.data?.liveRoomId
        if (tmpRoomId) {
          tempP17.roomId = tmpRoomId
          const tmpSess = await req(`${OFBIZ}/live/sessions`, { method: "POST", headers: A, body: { liveRoomId: tmpRoomId } })
          const tmpSessionId = tmpSess.body?.data?.liveSessionId
          if (tmpSessionId) {
            tempP17.sessionId = tmpSessionId
            const tmpCue = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/cues`, { method: "POST", headers: A, body: { cueType: "TALK", cueText: `T31-P1-7临时cue-${RUN}` } })
            const tmpCueId = tmpCue.body?.data?.scriptCueId
            const tmpProd = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/products`, { method: "POST", headers: A, body: { productId: "CTN-001", livePrice: 2.0, stockQuota: 5 } })
            const tmpLiveProductId = tmpProd.body?.data?.liveProductId
            // P2-10 / P2-2：点击公开写接口按 IP+商品限流（30 次/10 秒，第 31 次 429）
            if (tmpLiveProductId) {
              const clickStatuses = []
              for (let i = 0; i < 31; i++) {
                const r = await req(`${OFBIZ}/live/products/${tmpLiveProductId}/click`, {
                  method: "POST",
                  headers: A,
                  body: { clientIp: `t31-click-${RUN}` },
                })
                clickStatuses.push(r.status)
              }
              record(
                "P2-10/P2-2 点击接口 IP+商品限流（前 30 次 200，第 31 次 429）",
                clickStatuses.slice(0, 30).every((s) => s === 200) && clickStatuses[30] === 429,
                `first=${clickStatuses[0]} 30th=${clickStatuses[29]} 31st=${clickStatuses[30]}`
              )
            }
            const tmpMsg = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/messages`, { method: "POST", headers: A, body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T31-P1-7临时弹幕-${RUN}`, guestToken: `t31-p17-${RUN}` } })
            const tmpMsgId = tmpMsg.body?.data?.liveMessageId
            const exactMsg = tmpMsgId
              ? await req(`${OFBIZ}/live/sessions/${tmpSessionId}/messages?liveMessageId=${encodeURIComponent(tmpMsgId)}&auditStatusId=ALL&limit=1`, { headers: A })
              : { status: 0, body: {} }
            const dupMsgId = `T33D${String(RUN).slice(-8)}`
            const dupBody = { roleTypeId: "ROBOT", msgType: "TEXT", content: `T33-dup-${RUN}`, liveMessageId: dupMsgId, auditStatusId: "MSG_VISIBLE", filteredFlag: "Y" }
            const dupFirst = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/messages`, { method: "POST", headers: A, body: dupBody })
            const dupSecond = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/messages`, { method: "POST", headers: A, body: dupBody })
            record(
              "P2-19 非观众指定重复 liveMessageId 返回 409/40901（不再 500 回显 SQL）",
              dupFirst.status === 201 && dupSecond.status === 409 && dupSecond.body?.code === 40901,
              `first=${dupFirst.status} second=${dupSecond.status}/${dupSecond.body?.code}`
            )
            const exactItems = exactMsg.body?.data?.items || []
            record(
              "P2-15 消息列表支持 liveMessageId 精确过滤（total=1）",
              exactMsg.status === 200 && exactItems.length === 1 && exactItems[0]?.liveMessageId === tmpMsgId && exactMsg.body?.data?.total === 1,
              `HTTP ${exactMsg.status} items=${exactItems.length} total=${exactMsg.body?.data?.total}`
            )
            // P2-3：不同 guestToken 轮换但同 clientIp 时，IP 桶 20 条/10 秒兜底拦截（Redis 或进程内回退均生效）
            const ipStatuses = []
            for (let i = 0; i < 21; i++) {
              const r = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/messages`, {
                method: "POST",
                headers: A,
                body: { roleTypeId: "VIEWER", msgType: "TEXT", content: `T31-P2-3临时弹幕-${RUN}-${i}`, guestToken: `t31-p23-${RUN}-${i}`, clientIp: `t31-ip-${RUN}` },
              })
              ipStatuses.push(r.status)
            }
            record(
              "P2-3 同 IP 轮换 guestToken 仍受 IP 桶限流（前 20 条 201，第 21 条 429/42901）",
              ipStatuses.slice(0, 20).every((s) => s === 201) && ipStatuses[20] === 429,
              `first20=${ipStatuses.slice(0, 20).join(",")} last=${ipStatuses[20]}`
            )

            // P2-10：并发挂车同商品 → 唯一约束冲突应返回 201 + 409/40901（不出现 500）
            const concBody = { productId: "CBL-002", livePrice: 3.0, stockQuota: 5 }
            const concRes = await Promise.all([
              req(`${OFBIZ}/live/sessions/${tmpSessionId}/products`, { method: "POST", headers: A, body: concBody }),
              req(`${OFBIZ}/live/sessions/${tmpSessionId}/products`, { method: "POST", headers: A, body: concBody }),
            ])
            const concStatuses = concRes.map((r) => r.status).sort((a, b) => a - b)
            const concConflict = concRes.find((r) => r.status === 409)
            const concList = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/products`, { headers: A })
            const cblRows = (concList.body?.data?.items || []).filter((p) => p.productId === "CBL-002")
            const concHas201 = concStatuses.includes(201)
            const concOther = concStatuses.find((s) => s !== 201)
            const concOk = concHas201 && (
              concOther === 200 ||
              (concOther === 409 && concConflict?.body?.code === 40901)
            )
            record(
              "P2-10 并发挂车同商品：无 500（201+200 幂等更新 或 201+409/40901 唯一冲突），且仅一条记录",
              concOk && cblRows.length === 1,
              `statuses=${concRes.map((r) => r.status).join(",")} conflictCode=${concConflict?.body?.code} rows=${cblRows.length}`
            )
            // P2-2：公开校验接口按来源 IP 限流（60 次/10 秒，Redis 优先/进程内回退）
            const valStatuses = []
            for (let i = 0; i < 61; i++) {
              const r = await req(`${OFBIZ}/live/sessions/LIVE-SES-9001/validate`, {
                method: "POST",
                headers: A,
                body: { productId: "CTN-001", quantity: 1, clientIp: `t31-val-${RUN}` },
              })
              valStatuses.push(r.status)
            }
            record(
              "P2-2 公开校验接口 IP 限流（前 60 次 200，第 61 次 429）",
              valStatuses.slice(0, 60).every((s) => s === 200) && valStatuses[60] === 429,
              `first=${valStatuses[0]} 60th=${valStatuses[59]} 61st=${valStatuses[60]}`
            )
            const badCuePatch = tmpCueId ? await req(`${medusaBase}/admin/live/cues/${tmpCueId}?sessionId=LIVE-SES-9001`, { method: "PATCH", headers: ah, body: { cueText: "T31越权改他店cue" } }) : { status: 0, body: {} }
            const badCueDelete = tmpCueId ? await req(`${medusaBase}/admin/live/cues/${tmpCueId}?sessionId=LIVE-SES-9001`, { method: "DELETE", headers: ah }) : { status: 0, body: {} }
            const badProdPatch = tmpLiveProductId ? await req(`${medusaBase}/admin/live/products/${tmpLiveProductId}?sessionId=LIVE-SES-9001`, { method: "PATCH", headers: ah, body: { livePrice: 1.0 } }) : { status: 0, body: {} }
            const badMsgModerate = tmpMsgId ? await req(`${medusaBase}/admin/live/messages/${tmpMsgId}/moderate?sessionId=LIVE-SES-9001`, { method: "POST", headers: ah, body: { action: "APPROVE" } }) : { status: 0, body: {} }
            record(
              "P1-7 允许的 sessionId + 他店资源 ID 跨店改/删被拒 403/40301（cue PATCH/DELETE、product PATCH、message moderate）",
              [badCuePatch, badCueDelete, badProdPatch, badMsgModerate].every((r) => r.status === 403 && r.body?.code === 40301),
              `cuePatch=${badCuePatch.status}/${badCuePatch.body?.code} cueDel=${badCueDelete.status}/${badCueDelete.body?.code} prodPatch=${badProdPatch.status}/${badProdPatch.body?.code} msgMod=${badMsgModerate.status}/${badMsgModerate.body?.code}`
            )
            const ownStoreCue = tmpCueId ? await req(`${medusaBase}/admin/live/cues/${tmpCueId}?sessionId=${tmpSessionId}`, { method: "PATCH", headers: ah, body: { cueText: "T31越权改他店cue" } }) : { status: 0, body: {} }
            record(
              "P1-7 admin(仅允许 9000) 用他店真实 sessionId 访问同样被拒 403/40301",
              ownStoreCue.status === 403 && ownStoreCue.body?.code === 40301,
              `HTTP ${ownStoreCue.status}/${ownStoreCue.body?.code}`
            )
            const cuesAfter = await req(`${OFBIZ}/live/sessions/${tmpSessionId}/cues`, { headers: A })
            const cueStill = (cuesAfter.body?.data?.items || []).find((c) => c.scriptCueId === tmpCueId)
            record("P1-7 越权尝试后他店 cue 内容未被篡改", Boolean(tmpCueId) && cueStill?.cueText === `T31-P1-7临时cue-${RUN}`, `cueText=${cueStill?.cueText}`)
          }
        }
      }
    }
  } finally {
    try {
      if (createdIds.length) {
        await db.query("DELETE FROM carpai_live_message WHERE live_message_id = ANY($1::varchar[])", [createdIds])
      }
      await db.query("DELETE FROM carpai_live_message WHERE content LIKE 'T30%' OR content LIKE 'T31-P1-7%' OR content LIKE 'T31-P2-3%' OR content LIKE 'T33%'")
      if (tempP17.sessionId) {
        await db.query("DELETE FROM carpai_live_message WHERE live_session_id = $1", [tempP17.sessionId])
        await db.query("DELETE FROM carpai_live_script WHERE live_session_id = $1", [tempP17.sessionId])
        await db.query("DELETE FROM carpai_live_product WHERE live_session_id = $1", [tempP17.sessionId])
        await db.query("DELETE FROM carpai_live_session WHERE live_session_id = $1", [tempP17.sessionId])
      }
      if (tempP17.roomId) {
        await db.query("DELETE FROM carpai_live_room WHERE live_room_id = $1", [tempP17.roomId])
      }
      await db.query("UPDATE carpai_live_room SET moderation_mode = 'AUTO_VISIBLE' WHERE live_room_id = 'LIVE-ROOM-9000' AND moderation_mode IS NOT NULL")
      await cleanupUser()
    } catch (e) {
      console.error("cleanup error:", e.message)
    }
    await db.end().catch(() => {})
  }

  const passed = results.filter((r) => r.pass).length
  console.log(`\n===== 安全冒烟汇总: ${passed}/${results.length} PASS =====`)
  if (passed !== results.length) {
    console.log("FAILED:", results.filter((r) => !r.pass).map((r) => r.name).join("; "))
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error("FATAL", e)
  process.exit(1)
})
