import type { LiveI18nKey } from "../dictionaries"

/**
 * 蒙古语（mn，西里尔字母，蒙古国）字典 —— 2026-12-30 第九轮切片。
 * 机器初翻，工业品/直播术语与蒙俄借词待母语及业务审核（方案 §21）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const mnDict: Record<LiveI18nKey, string> = {
  plaza: "Талбай",
  online: "{n} онлайн",
  connecting: "Холбогдож байна…",
  sseConnectedTitle: "SSE бодит хугацааны холболт",
  pollingTitle: "Асуулгын нөөц горим идэвхтэй",
  clipThisSession: "Клипууд",
  clipTitle: "Энэ шууд дамжуулалтын нийтлэгдсэн клипуудыг үзэх",
  share: "Хуваалцах",
  shareTitle: "Шууд дамжуулалт ба урилгын эх үүсвэртэй хуваалцах холбоосыг хуулах",
  aiBadgeFallback: "AI виртуал уяач шууд дамжуулалтад",
  replay: "Бичлэгийг үзэх",
  liveBag: "Шууд сагс",

  minorNotice:
    "Нас хүрээгүй хүүхдүүд эцэг эх эсвэл хамгаалагчийн хамт шууд дамжуулалтыг үзэх ёстой. Нас хүрээгүй хүүхдүүдэд шагнах эсвэл том зардал гаргахыг хориглоно. Чатад утасны дугаар, иргэний үнэмлэхний дугаар зэрэг хувийн мэдээлэл бичиж байхгүй байгаасай.",

  engineLip: "CarpAI MCP дээр суурилсан · нүд нүдний амьд дуутай синхрончлогдсон",
  engineVideo: "CarpAI MCP дээр суурилсан · AI уяачын давтагдах видео · дуу ба хадмал синхрон",
  engineStatic: "CarpAI MCP дээр суурилсан · статик аватар, дуут тайлбар ба синхрон хадмал",

  viewsPeak: "{views} үзсэн · дээд {peak}",

  cueTagTALK: "Тайлбар",
  cueTagPRODUCT_CARD: "Бараа",
  cueTagCOUPON: "Купон",
  explainingProduct: "Одоо {id} танилцуулж байна",
  ttsListenTitle: "Одоогийн CUE текстийг дуутайгаар унших",
  ttsPlaying: "Тоглож байна",
  ttsListen: "Сонсох",

  avatarSection: "Уяачын аватар сонгох",
  avatarGroupPhoto: "Бодит зурагнууд",
  avatarGroupRobot: "AI роботнууд",
  avatarAiGenerated: "AI бүтээсэн",
  avatarStoreAsset: "Дэлгүүрийн материал",
  avatarStaticBadge: "Статик",
  avatarSideProfileTitle: "{name} (хажуу профайл, статик харуулалт)",

  badgeExplaining: "Шууд дамжуулалтад",
  badgeInCart: "Сагсанд",
  statClicks: "Даралт {n}",
  statOrders: "Захиалга {n}",
  statQuotaLeft: "Квота үлдсэн {n}",
  addToCart: "Сагсанд нэмэх",
  refreshCue: "CUE шинэчлэх",

  cartMark: "САГС",
  cartTitle: "Шууд сагс · зөвхөн шууд дамжуулалтын {n} санал",
  cartItemMeta: "{id} · даралт {n}",

  scriptTitle: "Шууд дамжуулалтын сценар (CUE жагсаалт)",
  mockNotice:
    "Прототип горим: чатийн хариултыг локал MOCK агент шууд гаргадаг, захиалга дуурайуулна. OFBiz үйлчилгээ холбогдсоны дараа асуулт хариултыг CarpAI MCP зохион байгуулж, үнэ ба нөөцийг бодит хугацаанд асна (T10 төлөв); захиалгын атрибуцийг T8/T17-д заасан.",

  chatTitle: "Шууд чат",
  voiceOnTitle: "AI дуу тоглуулахыг унтраах",
  voiceOffTitle: "AI дуу тоглуулахыг нээх (локал TTS)",
  voiceOnLabel: "AI дуу нээлттэй",
  voiceOffLabel: "AI дуу хаалттай",
  messageCount: "{n} мессеж",
  chatEmpty: "Одоогоор мессеж алга — Xiao C-ээс үнэ, нөөц эсвэл хүргэлийн талаар асууна уу",
  roleHost: "Уяач",
  roleViewer: "Үзэгч",
  readReplyTitle: "Энэ хариултыг дуутайгаар унших",
  sending: "Илгээж байна…",
  sendFailed: "Илгээх амжилтгүй болсон",
  inputPlaceholder: "AI уяачаас асууна уу…",
  inputEndedPlaceholder: "Шууд дамжуулалт дууссан",
  send: "Илгээх",
  couponFallback: "Шууд купон {code} олгогдсон",

  languageSwitchLabel: "Шууд хэл",
  languageAuto: "Автомат",

  addedToBag: "Шууд сагсанд нэмэгдсэн: {name}",
  shareCopied: "Хуваалцах холбоос хуулагдсан (шууд дамжуулалт ба урилгын эх үүсвэртэй)",
  copySharePrompt: "Хуваалцах холбоосыг хуулах",

  bagDialogLabel: "Шууд худалдааны сагс",
  close: "Хаах",
  closeDrawer: "Хавтанг хаах",
  bagTitle: "Шууд худалдааны сагс",
  orderSuccessTitle: "Прототип захиалга өгсөн",
  orderNoLabel: "Захиалгын №",
  attributionCarried: "Шууд атрибуци нэмэгдсэн:",
  mockOrderNote:
    "MOCK прототип: бодит захиалга ба төлбөр үүсгэхгүй. Бодит горимд Medusa сагсыг дахин ашиглаж, төлбөрийн дараа OFBiz OrderAttribute бичигдэнэ.",
  realOrderNote: "Атрибуцийг шууд сагсаар бүртгэх үед захиалгад бичнэ.",
  continueShopping: "Шууд руу буцах",
  bagEmptyTitle: "Таны сагс хоосон",
  bagEmptyHint: "Доорох шууд сагснаас зөвхөн шууд дамжуулалтын барааныг сонгоно уу",
  goPick: "Саналуудыг үзэх",
  decreaseQty: "Тоо хэмжээг багасгах",
  increaseQty: "Тоо хэмжээг нэмэгдүүлэх",
  remove: "Хасах",
  totalDemo: "Нийт (демо үнэ)",
  addingToCart: "Сагсанд нэмж байна…",
  checkoutCount: "Бүртгэх ({n})",
  mockNoPayment: "MOCK прототип бодит төлбөр хийхгүй",
  realCheckoutNote:
    "Бараагууд одоогийн сагсанд нэмэгдэж, бүртгэл нээгдэнэ; атрибуци захиалгатай хамт бичигдэнэ",

  status_LS_SCHEDULED: "Төлөвлөсөн",
  status_LS_LIVE: "ШУУД ДАМЖУУЛЛАЛТАД",
  status_LS_ENDED: "Дууссан",
  status_LS_CANCELLED: "Цуцлагдсан",
  status_LR_SETUP: "Бэлтгэл",
  status_LR_READY: "Бэлэн",
  status_LR_LIVE: "ШУУД ДАМЖУУЛЛАЛТАД",
  status_LR_DISABLED: "Унтраасан",
  unknownStatus: "Тодорхойгүй",

  aiBadge: "AI уяач",
  aiBadgeTitle: "Энэ шууд дамжуулалтыг хиймэл оюун ухааны виртуал уяач удирдана",

  priceQuote: "Үнийн асуулга",
}
