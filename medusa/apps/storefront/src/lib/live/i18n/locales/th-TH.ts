import type { LiveI18nKey } from "../dictionaries"

/**
 * 泰语（th-TH）字典 —— 2026-12-28 东南亚扩展切片。
 * 机器初翻，工业品/直播术语待泰语母语业务审核（方案 §15 质量门禁）。
 */
export const thDict: Record<LiveI18nKey, string> = {
  plaza: "พลาซ่า",
  online: "{n} คนออนไลน์",
  connecting: "กำลังเชื่อมต่อ…",
  sseConnectedTitle: "การเชื่อมต่อเรียลไทม์ SSE",
  pollingTitle: "กำลังใช้การดึงข้อมูลสำรอง",
  clipThisSession: "คลิป",
  clipTitle: "ดูคลิปที่เผยแพร่ของเซสชันนี้",
  share: "แชร์",
  shareTitle: "คัดลอกลิงก์พร้อมเซสชันและแหล่งที่มาคำเชิญ",
  aiBadgeFallback: "โฮสต์เสมือน AI กำลังไลฟ์",
  replay: "ดูย้อนหลัง",
  liveBag: "ตะกร้าไลฟ์",

  minorNotice:
    "ผู้เยาว์ควรรับชมพร้อมผู้ปกครอง ห้ามให้ทิปหรือใช้จ่ายจำนวนมากโดยผู้เยาว์ และโปรดอย่าเปิดเผยข้อมูลส่วนตัวที่ละเอียดอ่อน เช่น เบอร์โทรศัพท์หรือเลขบัตรประชาชนในแชต",

  engineLip: "ขับเคลื่อนโดย CarpAI MCP · ขยับปากตามเสียงพากย์แบบเรียลไทม์",
  engineVideo: "ขับเคลื่อนโดย CarpAI MCP · วิดีโอโฮสต์ AI วนซ้ำ · เสียงและซับไตเติลตรงกัน",
  engineStatic: "ขับเคลื่อนโดย CarpAI MCP · อวตารนิ่งพร้อมเสียงบรรยายและซับไตเติลตรงกัน",

  viewsPeak: "{views} ครั้งที่รับชม · สูงสุด {peak}",

  cueTagTALK: "บรรยาย",
  cueTagPRODUCT_CARD: "สินค้า",
  cueTagCOUPON: "คูปอง",
  explainingProduct: "กำลังแนะนำ {id}",
  ttsListenTitle: "อ่านข้อความคิวปัจจุบันออกเสียง",
  ttsPlaying: "กำลังเล่น",
  ttsListen: "ฟัง",

  avatarSection: "เลือกอวตารโฮสต์",
  avatarGroupPhoto: "รูปจริง",
  avatarGroupRobot: "หุ่นยนต์ AI",
  avatarAiGenerated: "สร้างโดย AI",
  avatarStoreAsset: "สื่อร้านค้า",
  avatarStaticBadge: "นิ่ง",
  avatarSideProfileTitle: "{name} (ภาพด้านข้าง แสดงแบบนิ่ง)",

  badgeExplaining: "กำลังออกอากาศ",
  badgeInCart: "ในตะกร้า",
  statClicks: "คลิก {n}",
  statOrders: "คำสั่งซื้อ {n}",
  statQuotaLeft: "โควตาคงเหลือ {n}",
  addToCart: "เพิ่มลงตะกร้า",
  refreshCue: "รีเฟรชคิว",

  cartMark: "ตะกร้า",
  cartTitle: "ตะกร้าไลฟ์ · สินค้าพิเศษเฉพาะไลฟ์ {n} รายการ",
  cartItemMeta: "{id} · คลิก {n}",

  scriptTitle: "สคริปต์ไลฟ์ (รายการ CUE)",
  mockNotice:
    "โหมดต้นแบบ: ข้อความแชตตอบกลับทันทีโดยเอเจนต์ MOCK ในเครื่อง และคำสั่งซื้อจำลอง เมื่อเชื่อมต่อบริการ OFBiz การถามตอบจะถูกจัดการโดย CarpAI MCP พร้อมสอบถามราคาและสต็อกแบบเรียลไทม์ (แผน T10) การระบุแหล่งที่มาของคำสั่งซื้ออยู่ใน T8/T17",

  chatTitle: "แชตสด",
  voiceOnTitle: "ปิดการอ่านเสียง AI",
  voiceOffTitle: "เปิดการอ่านเสียง AI (TTS ในเครื่อง)",
  voiceOnLabel: "เสียง AI เปิด",
  voiceOffLabel: "เสียง AI ปิด",
  messageCount: "{n} ข้อความ",
  chatEmpty: "ยังไม่มีข้อความ — ลองถาม Xiao C เกี่ยวกับราคา สต็อก หรือการจัดส่ง",
  roleHost: "โฮสต์",
  roleViewer: "ผู้ชม",
  readReplyTitle: "อ่านคำตอบนี้ออกเสียง",
  sending: "กำลังส่ง…",
  sendFailed: "ส่งไม่สำเร็จ",
  inputPlaceholder: "ถามโฮสต์ AI… (Enter เพื่อส่ง)",
  inputEndedPlaceholder: "จบการไลฟ์แล้ว",
  send: "ส่ง",
  couponFallback: "ออกคูปองไลฟ์ {code} แล้ว",

  languageSwitchLabel: "ภาษาไลฟ์",
  languageAuto: "อัตโนมัติ",

  addedToBag: "เพิ่มลงตะกร้าไลฟ์แล้ว: {name}",
  shareCopied: "คัดลอกลิงก์แชร์แล้ว (พร้อมเซสชันและแหล่งที่มาคำเชิญ)",
  copySharePrompt: "คัดลอกลิงก์แชร์",

  bagDialogLabel: "ตะกร้าช้อปปิ้งไลฟ์",
  close: "ปิด",
  closeDrawer: "ปิดแผง",
  bagTitle: "ตะกร้าช้อปปิ้งไลฟ์",
  orderSuccessTitle: "สั่งซื้อต้นแบบแล้ว",
  orderNoLabel: "เลขที่คำสั่งซื้อ",
  attributionCarried: "แนบข้อมูลระบุแหล่งที่มาไลฟ์แล้ว:",
  mockOrderNote:
    "ต้นแบบ MOCK: ไม่มีการสร้างคำสั่งซื้อและการชำระเงินจริง ในโหมดจริงจะใช้ตะกร้า Medusa ซ้ำ และเขียน OFBiz OrderAttribute หลังชำระเงิน",
  realOrderNote: "การระบุแหล่งที่มาจะถูกเขียนลงคำสั่งซื้อผ่านการชำระเงินตะกร้าไลฟ์",
  continueShopping: "กลับไปดูไลฟ์",
  bagEmptyTitle: "ตะกร้ายังว่าง",
  bagEmptyHint: "เลือกสินค้าพิเศษจากตะกร้าไลฟ์ด้านล่าง",
  goPick: "ดูดีล",
  decreaseQty: "ลดจำนวน",
  increaseQty: "เพิ่มจำนวน",
  remove: "นำออก",
  totalDemo: "รวม (ราคาสาธิต)",
  addingToCart: "กำลังเพิ่มลงตะกร้า…",
  checkoutCount: "ชำระเงิน ({n})",
  mockNoPayment: "ต้นแบบ MOCK ไม่ทำการชำระเงินจริง",
  realCheckoutNote:
    "สินค้าจะถูกเพิ่มในตะกร้าปัจจุบันและเปิดหน้าชำระเงิน การระบุแหล่งที่มาจะถูกบันทึกพร้อมคำสั่งซื้อ",

  status_LS_SCHEDULED: "กำหนดการ",
  status_LS_LIVE: "สด",
  status_LS_ENDED: "จบแล้ว",
  status_LS_CANCELLED: "ยกเลิก",
  status_LR_SETUP: "เตรียมการ",
  status_LR_READY: "พร้อม",
  status_LR_LIVE: "สด",
  status_LR_DISABLED: "ปิดใช้งาน",
  unknownStatus: "ไม่ทราบ",

  aiBadge: "โฮสต์ AI",
  aiBadgeTitle: "เซสชันนี้ดำเนินรายการโดยโฮสต์เสมือนปัญญาประดิษฐ์",

  priceQuote: "ขอใบเสนอราคา",
}
