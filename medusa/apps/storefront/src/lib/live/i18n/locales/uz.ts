import type { LiveI18nKey } from "../dictionaries"

/**
 * 乌兹别克语（uz，拉丁字母，乌兹别克斯坦）字典 —— 2026-12-29 第八轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §20）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const uzDict: Record<LiveI18nKey, string> = {
  plaza: "Maydon",
  online: "{n} onlayn",
  connecting: "Ulanmoqda…",
  sseConnectedTitle: "SSE real vaqt ulanishi",
  pollingTitle: "So‘rov zaxira rejimi faol",
  clipThisSession: "Kliplar",
  clipTitle: "Ushbu efirning eʼlon qilingan kliplarini ko‘rish",
  share: "Ulashish",
  shareTitle: "Efir va taklif manbasi bilan ulashish havolasini nusxalash",
  aiBadgeFallback: "Sunʼiy intellekt virtual boshlovchisi efirda",
  replay: "Yozuvni ko‘rish",
  liveBag: "Efir savati",

  minorNotice:
    "Voyaga yetmaganlar efirni vasiy bilan birga tomosha qilishlari kerak. Voyaga yetmaganlarga sovg‘a berish yoki katta xarajat qilish taqiqlanadi. Suhbatda telefon raqami, shaxs guvohnomasi raqami kabi shaxsiy maʼlumotlarni ulashmang.",

  engineLip: "CarpAI MCP asosida · lablar jonli ovoz bilan sinxronlashtirilgan",
  engineVideo: "CarpAI MCP asosida · AI boshlovchining takroriy videosi · ovoz va subtitrlar sinxron",
  engineStatic: "CarpAI MCP asosida · statik avatar, ovozli sharh va sinxron subtitrlar",

  viewsPeak: "{views} ko‘rish · eng yuqori {peak}",

  cueTagTALK: "Tushuntirish",
  cueTagPRODUCT_CARD: "Mahsulot",
  cueTagCOUPON: "Kupon",
  explainingProduct: "Hozir {id} tanishtirilmoqda",
  ttsListenTitle: "Joriy CUE matnini ovozli o‘qish",
  ttsPlaying: "Ijro etilmoqda",
  ttsListen: "Tinglash",

  avatarSection: "Boshlovchi avatarini tanlash",
  avatarGroupPhoto: "Haqiqiy rasmlar",
  avatarGroupRobot: "AI robotlari",
  avatarAiGenerated: "AI yaratgan",
  avatarStoreAsset: "Do‘kon materiali",
  avatarStaticBadge: "Statik",
  avatarSideProfileTitle: "{name} (yon profil rasmi, statik ko‘rsatish)",

  badgeExplaining: "Efirda",
  badgeInCart: "Savatda",
  statClicks: "Bosishlar {n}",
  statOrders: "Buyurtmalar {n}",
  statQuotaLeft: "Kvota qoldi {n}",
  addToCart: "Savatga qo‘shish",
  refreshCue: "CUE yangilash",

  cartMark: "SAVAT",
  cartTitle: "Efir savati · efirga xos {n} taklif",
  cartItemMeta: "{id} · bosishlar {n}",

  scriptTitle: "Efir ssenariysi (CUE ro‘yxati)",
  mockNotice:
    "Prototip rejimi: suhbat javoblari mahalliy MOCK agenti tomonidan darhol yaratiladi, buyurtma simulyatsiya qilinadi. OFBiz xizmati ulangach, savol-javobni CarpAI MCP tashkil etib, narx va zaxirani real vaqtda so‘raydi (T10 rejasi); buyurtma atribusiyasi T8/T17 da ko‘rsatilgan.",

  chatTitle: "Efir suhbati",
  voiceOnTitle: "AI ovozli ijrosini o‘chirish",
  voiceOffTitle: "AI ovozli ijrosini yoqish (mahalliy TTS)",
  voiceOnLabel: "AI ovozi yoqilgan",
  voiceOffLabel: "AI ovozi o‘chirilgan",
  messageCount: "{n} xabar",
  chatEmpty: "Hozircha xabar yo‘q — Xiao C dan narx, zaxira yoki yetkazib berish haqida so‘rang",
  roleHost: "Boshlovchi",
  roleViewer: "Tomoshabin",
  readReplyTitle: "Bu javobni ovozli o‘qish",
  sending: "Yuborilmoqda…",
  sendFailed: "Yuborish muvaffaqiyatsiz tugadi",
  inputPlaceholder: "AI boshlovchidan so‘rang…",
  inputEndedPlaceholder: "Efir yakunlandi",
  send: "Yuborish",
  couponFallback: "Efir kuponi {code} berildi",

  languageSwitchLabel: "Efir tili",
  languageAuto: "Avto",

  addedToBag: "Efir savatiga qo‘shildi: {name}",
  shareCopied: "Ulashish havolasi nusxalandi (efir va taklif manbasi bilan)",
  copySharePrompt: "Ulashish havolasini nusxalash",

  bagDialogLabel: "Efir xarid savati",
  close: "Yopish",
  closeDrawer: "Panelni yopish",
  bagTitle: "Efir xarid savati",
  orderSuccessTitle: "Prototip buyurtmasi berildi",
  orderNoLabel: "Buyurtma №",
  attributionCarried: "Efir atribusiyasi qo‘shildi:",
  mockOrderNote:
    "MOCK prototipi: haqiqiy buyurtma va to‘lov yaratilmaydi. Haqiqiy rejimda Medusa savati qayta ishlatiladi, to‘lovdan keyin OFBiz OrderAttribute yoziladi.",
  realOrderNote: "Atribusiya efir savati orqali rasmiylashtirishda buyurtmaga yoziladi.",
  continueShopping: "Efirga qaytish",
  bagEmptyTitle: "Savatingiz bo‘sh",
  bagEmptyHint: "Quyidagi efir savatidan efirga xos mahsulotlarni tanlang",
  goPick: "Takliflarni ko‘rish",
  decreaseQty: "Miqdorni kamaytirish",
  increaseQty: "Miqdorni oshirish",
  remove: "Olib tashlash",
  totalDemo: "Jami (namuna narxlari)",
  addingToCart: "Savatga qo‘shilmoqda…",
  checkoutCount: "Rasmiylashtirish ({n})",
  mockNoPayment: "MOCK prototipi haqiqiy to‘lov amalga oshirmaydi",
  realCheckoutNote:
    "Mahsulotlar joriy savatga qo‘shiladi va rasmiylashtirish ochiladi; atribusiya buyurtma bilan birga yoziladi",

  status_LS_SCHEDULED: "Rejalashtirilgan",
  status_LS_LIVE: "EFIRDA",
  status_LS_ENDED: "Yakunlangan",
  status_LS_CANCELLED: "Bekor qilingan",
  status_LR_SETUP: "Tayyorgarlik",
  status_LR_READY: "Tayyor",
  status_LR_LIVE: "EFIRDA",
  status_LR_DISABLED: "O‘chirilgan",
  unknownStatus: "Nomaʼlum",

  aiBadge: "AI boshlovchi",
  aiBadgeTitle: "Ushbu efirni sunʼiy intellekt virtual boshlovchisi olib boradi",

  priceQuote: "Narx so‘rash",
}
