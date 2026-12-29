/**
 * LIVE 频道本地 mock 夹具。
 * 数据与 plugins/carpai-erp/data/CarpaiLiveDemoData.xml 同构，
 * 让 /live 原型在 OFBiz 未启动时也能完整点击演示（OFBIZ_LIVE_MOCK!=false）。
 * 仅服务端使用（server client/actions），不要在客户端组件直接引用。
 */
import type {
  LiveMessage,
  LiveRoom,
  LiveRoomListResponse,
  LiveSession,
  LiveSessionState,
} from "./types"

/**
 * 演示夹具使用固定时间基准：模块级 Date.now() 会让服务端与客户端各自取值，
 * 导致弹幕时间等文本在 hydration 时不一致（React #418）。
 */
const now = Date.parse("2026-12-25T10:00:00+08:00")
const iso = (offsetSec: number) => new Date(now + offsetSec * 1000).toISOString()

export const mockRoom: LiveRoom = {
  liveRoomId: "LIVE-ROOM-9000",
  storeId: "9000",
  roomName: "CarpAI 工业品直播厅",
  hostType: "ROBOT",
  robotConfigId: "LIVE-ROBOT-9000",
  coverUrl: null,
  intro:
    "纸箱/线缆/钢材源头工厂直供，虚拟主播小C实时讲解，直播间专享价与满减券限时发放。",
  statusId: "LR_LIVE",
  scheduledStartDate: iso(-1800),
  actualStartDate: iso(-1795),
  actualEndDate: null,
}

export const mockState: LiveSessionState = {
  session: {
    liveSessionId: "LIVE-SES-9001",
    liveRoomId: "LIVE-ROOM-9000",
    storeId: "9000",
    sessionSeq: 1,
    statusId: "LS_LIVE",
    scheduledStartDate: iso(-1800),
    actualStartDate: iso(-1795),
    actualEndDate: null,
    peakViewerCount: 128,
    totalViewCount: 1024,
    likeCount: 356,
    recordingUrl: null,
  },
  room: mockRoom,
  robotConfig: {
    robotConfigId: "LIVE-ROBOT-9000",
    storeId: "9000",
    configName: "小C · 工业品导购主播",
    agentId: "CARPAI_MCP_LIVE_GD",
    voiceId: "zh-CN-XiaoxiaoNeural",
    // P1 形象升级：店铺写实主播图（public/live/avatars），照片型 canvas + 视素口型叠加
    avatarUrl: "/live/avatars/host-001.png",
    localeId: "zh-CN",
    aiLabelText: "本直播间由 AI 虚拟主播提供讲解",
    enabled: "Y",
  },
  cues: [
    {
      scriptCueId: "LIVE-CUE-9001",
      liveSessionId: "LIVE-SES-9001",
      cueSeq: 1,
      cueType: "TALK",
      cueText:
        "欢迎来到 CarpAI 工业品直播厅，我是虚拟主播小C。今天带来纸箱、线缆和钢材三场专场讲解，直播间下单享专享价，还有满减券不定时发放。",
      triggerOffsetSec: 0,
      durationSec: 45,
      cueStatusId: "CUE_PLAYED",
    },
    {
      scriptCueId: "LIVE-CUE-9002",
      liveSessionId: "LIVE-SES-9001",
      cueSeq: 2,
      cueType: "PRODUCT_CARD",
      productId: "CTN-001",
      cueText:
        "第一款是 CTN-001 对口瓦楞纸箱，RSC 标准箱型，A 楞/B 楞可选，承重稳定，今天直播间单价 2.35 元，库存 1200 件，小黄车 1 号链接。",
      actionPayload: '{"cardStyle":"SPOTLIGHT","pin":true}',
      triggerOffsetSec: 60,
      durationSec: 180,
      cueStatusId: "CUE_PLAYED",
    },
    {
      scriptCueId: "LIVE-CUE-9003",
      liveSessionId: "LIVE-SES-9001",
      cueSeq: 3,
      cueType: "PRODUCT_CARD",
      productId: "STL-001",
      cueText:
        "接下来是 STL-001 Q235B 热轧钢板，厚度 2 到 12 毫米可选，沙钢材质带质保书，理计报价 3.95 元每公斤，批量下单可锁价，小黄车 2 号链接可直接咨询。",
      actionPayload: '{"cardStyle":"SPOTLIGHT","pin":true}',
      triggerOffsetSec: 260,
      durationSec: 240,
      cueStatusId: "CUE_READY",
    },
    {
      scriptCueId: "LIVE-CUE-9004",
      liveSessionId: "LIVE-SES-9001",
      cueSeq: 4,
      cueType: "COUPON",
      cueText:
        "现在发放直播间满减券：满 5000 减 200，限本场使用，点击屏幕券包即可领取，下单自动抵扣。",
      actionPayload:
        '{"couponCode":"LIVE9001","thresholdAmount":5000,"discountAmount":200,"currencyUomId":"CNY","validMinutes":120}',
      triggerOffsetSec: 520,
      durationSec: 60,
      cueStatusId: "CUE_DRAFT",
    },
  ],
  products: [
    {
      liveProductId: "LIVE-LP-9001",
      liveSessionId: "LIVE-SES-9001",
      productId: "CTN-001",
      displaySeq: 1,
      livePrice: "2.35",
      currencyUomId: "CNY",
      stockQuota: 1000,
      stockSold: 120,
      clickCount: 486,
      orderCount: 18,
      gmvAmount: "2820.00",
      lpStatusId: "LP_SHOWING",
      productName: "CTN-001 对口瓦楞纸箱（A/B 楞可选）",
      productImage: null,
      originalPrice: "3.10",
    },
    {
      liveProductId: "LIVE-LP-9002",
      liveSessionId: "LIVE-SES-9001",
      productId: "STL-001",
      displaySeq: 2,
      livePrice: "3.95",
      currencyUomId: "CNY",
      stockQuota: 5000,
      stockSold: 860,
      clickCount: 352,
      orderCount: 9,
      gmvAmount: "15680.50",
      lpStatusId: "LP_PENDING",
      productName: "STL-001 Q235B 热轧钢板（2–12mm）",
      productImage: null,
      originalPrice: "4.20",
    },
    {
      liveProductId: "LIVE-LP-9003",
      liveSessionId: "LIVE-SES-9001",
      productId: "CBL-001",
      displaySeq: 3,
      livePrice: "58.00",
      currencyUomId: "CNY",
      stockQuota: 500,
      stockSold: 35,
      clickCount: 198,
      orderCount: 11,
      gmvAmount: "20300.00",
      lpStatusId: "LP_PENDING",
      productName: "CBL-001 国标铜芯电力电缆（按米）",
      productImage: null,
      originalPrice: "66.00",
    },
  ],
  messages: [
    {
      liveMessageId: "LIVE-MSG-9001",
      liveSessionId: "LIVE-SES-9001",
      liveRoomId: "LIVE-ROOM-9000",
      guestToken: "G-DEMO-0001",
      roleTypeId: "VIEWER",
      msgType: "TEXT",
      content: "CTN-001 最少起订量是多少？",
      auditStatusId: "MSG_VISIBLE",
      filteredFlag: "N",
      createdDate: iso(-1300),
    },
    {
      liveMessageId: "LIVE-MSG-9002",
      liveSessionId: "LIVE-SES-9001",
      liveRoomId: "LIVE-ROOM-9000",
      roleTypeId: "ROBOT",
      msgType: "TEXT",
      productId: "CTN-001",
      content:
        "您好，CTN-001 对口纸箱单个起订，批量 1000 个起可享直播间专享价 2.35 元/个，需要定制楞型和印刷可以在下单备注或联系客服。（本回复由 AI 虚拟主播生成）",
      auditStatusId: "MSG_VISIBLE",
      filteredFlag: "Y",
      createdDate: iso(-1297),
    },
    {
      liveMessageId: "LIVE-MSG-9003",
      liveSessionId: "LIVE-SES-9001",
      liveRoomId: "LIVE-ROOM-9000",
      guestToken: "G-DEMO-0002",
      roleTypeId: "VIEWER",
      msgType: "TEXT",
      content: "STL-001 今天能发货吗？",
      auditStatusId: "MSG_VISIBLE",
      filteredFlag: "N",
      createdDate: iso(-900),
    },
    {
      liveMessageId: "LIVE-MSG-9004",
      liveSessionId: "LIVE-SES-9001",
      liveRoomId: "LIVE-ROOM-9000",
      roleTypeId: "ROBOT",
      msgType: "TEXT",
      productId: "STL-001",
      content:
        "STL-001 常规厚度有现货，沙钢材质质保书随货同行；当天 15 点前确认的订单预计 48 小时内安排出库，具体物流时效以工单确认为准。（本回复由 AI 虚拟主播生成）",
      auditStatusId: "MSG_VISIBLE",
      filteredFlag: "Y",
      createdDate: iso(-896),
    },
    {
      liveMessageId: "LIVE-MSG-9005",
      liveSessionId: "LIVE-SES-9001",
      liveRoomId: "LIVE-ROOM-9000",
      roleTypeId: "SYSTEM",
      msgType: "COUPON",
      content: '{"couponCode":"LIVE9001","text":"直播间满 5000 减 200 券已开抢"}',
      auditStatusId: "MSG_VISIBLE",
      filteredFlag: "N",
      createdDate: iso(-780),
    },
  ],
  messageCount: 5,
}

/** 直播广场额外的预告房间（演示一店一间之外的平台聚合效果） */
export const mockRooms: LiveRoomListResponse = {
  count: 2,
  items: [
    mockRoom,
    {
      liveRoomId: "LIVE-ROOM-9001",
      storeId: "9001",
      roomName: "CarpAI 智慧物流装备预告厅",
      hostType: "HYBRID",
      robotConfigId: null,
      coverUrl: null,
      intro: "叉车/货架/输送线专场预告，开播前可预约提醒。",
      statusId: "LR_READY",
      scheduledStartDate: iso(3600 * 26),
      actualStartDate: null,
      actualEndDate: null,
    },
  ],
}

/** 可变内存态：dev 演示期间发送的弹幕与点击计数保存在服务端模块内存 */
const state: LiveSessionState = structuredClone(mockState)
const rooms: LiveRoomListResponse = structuredClone(mockRooms)
let messageSeq = 9100
let clickSeq = 0

export function mockListRooms(): LiveRoomListResponse {
  return rooms
}

export function mockListSessions(liveRoomId: string): LiveSession[] {
  if (liveRoomId === state.room.liveRoomId) return [state.session]
  return []
}

export function mockGetState(_sessionId: string): LiveSessionState {
  return state
}

export function mockAppendMessage(input: {
  content: string
  roleTypeId?: string
  guestToken?: string | null
  productId?: string | null
  auditStatusId?: string
  filteredFlag?: string
}): LiveMessage {
  messageSeq += 1
  const roleTypeId = input.roleTypeId ?? "VIEWER"
  const message: LiveMessage = {
    liveMessageId: `LIVE-MSG-${messageSeq}`,
    liveSessionId: state.session.liveSessionId,
    liveRoomId: state.room.liveRoomId,
    guestToken: input.guestToken ?? null,
    roleTypeId,
    msgType: "TEXT",
    content: input.content,
    productId: input.productId ?? null,
    auditStatusId: input.auditStatusId ?? "MSG_VISIBLE",
    filteredFlag: input.filteredFlag ?? (roleTypeId === "ROBOT" ? "Y" : "N"),
    createdDate: new Date().toISOString(),
  }
  state.messages = [...state.messages, message]
  state.messageCount += 1
  return message
}

export function mockClickProduct(liveProductId: string): number {
  const product = state.products.find((p) => p.liveProductId === liveProductId)
  if (!product) return 0
  product.clickCount = Number(product.clickCount ?? 0) + 1
  clickSeq += 1
  return product.clickCount
}
