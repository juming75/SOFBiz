import type { LiveI18nKey } from "../dictionaries"

/**
 * 塔吉克语（tg，西里尔字母，塔吉克斯坦）字典 —— 2026-12-29 第八轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §20）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const tgDict: Record<LiveI18nKey, string> = {
  plaza: "Майдон",
  online: "{n} онлайн",
  connecting: "Пайвастшавӣ…",
  sseConnectedTitle: "Пайвасти воқеии вақти SSE",
  pollingTitle: "Реҷаи эҳтиётии пурсиш фаъол аст",
  clipThisSession: "Порчаҳо",
  clipTitle: "Тамошои порчаҳои нашршудаи ин пахш",
  share: "Мубодила",
  shareTitle: "Нусхабардории пайванди мубодила бо пахш ва манбаи даъват",
  aiBadgeFallback: "Мизбони маҷозии ЗҲ дар пахш",
  replay: "Тамошои сабт",
  liveBag: "Сабади пахш",

  minorNotice:
    "Ноболиғон бояд пахшро ҳамроҳи парастор тамошо кунанд. Додани бахшиш ва хароҷоти калон аз ҷониби ноболиғон манъ аст. Дар чат маълумоти шахсии ҳассос ба монанди рақами телефон ё рақами шиносномаро нависед накунед.",

  engineLip: "Бо CarpAI MCP кор мекунад · лабҳо бо овози зинда ҳамоҳанг карда мешаванд",
  engineVideo: "Бо CarpAI MCP кор мекунад · видеои такроршавандаи мизбони ЗҲ · овоз ва субтитрҳо ҳамоҳанганд",
  engineStatic: "Бо CarpAI MCP кор мекунад · аватари статикӣ, нақл бо овоз ва субтитрҳои ҳамоҳанг",

  viewsPeak: "{views} тамошо · авҷ {peak}",

  cueTagTALK: "Шарҳ",
  cueTagPRODUCT_CARD: "Мол",
  cueTagCOUPON: "Купон",
  explainingProduct: "Ҳоло {id} муаррифӣ мешавад",
  ttsListenTitle: "Хондани матни CUE-и ҷорӣ бо овоз",
  ttsPlaying: "Дар ҳоли пахш",
  ttsListen: "Гӯш кардан",

  avatarSection: "Интихоби аватари мизбон",
  avatarGroupPhoto: "Аксҳои воқеӣ",
  avatarGroupRobot: "Роботҳои ЗҲ",
  avatarAiGenerated: "Сохтаи ЗҲ",
  avatarStoreAsset: "Маводи дӯкон",
  avatarStaticBadge: "Статикӣ",
  avatarSideProfileTitle: "{name} (тасвири паҳлӯ, намоиши статикӣ)",

  badgeExplaining: "Дар пахш",
  badgeInCart: "Дар сабад",
  statClicks: "Кликҳо {n}",
  statOrders: "Фармоишҳо {n}",
  statQuotaLeft: "Квота боқӣ монд {n}",
  addToCart: "Ба сабад илова кардан",
  refreshCue: "Нав кардани CUE",

  cartMark: "САБАД",
  cartTitle: "Сабади пахш · {n} пешниҳоди махсуси пахш",
  cartItemMeta: "{id} · кликҳо {n}",

  scriptTitle: "Сенарияи пахш (рӯйхати CUE)",
  mockNotice:
    "Реҷаи прототип: ҷавобҳои чат фавран аз ҷониби агенти маҳаллии MOCK тавлид мешаванд, фармоиш тақлид карда мешавад. Пас аз пайваст шудани хидмати OFBiz саволу ҷавобро CarpAI MCP ташкил карда, нарху захираро дар вақти воқеӣ мепурсад (нақшаи T10); атрибутсияи фармоиш дар T8/T17 пешбинӣ шудааст.",

  chatTitle: "Чати пахш",
  voiceOnTitle: "Хомӯш кардани пахши овози ЗҲ",
  voiceOffTitle: "Фаъол кардани пахши овози ЗҲ (TTS-и маҳаллӣ)",
  voiceOnLabel: "Овози ЗҲ фаъол",
  voiceOffLabel: "Овози ЗҲ хомӯш",
  messageCount: "{n} паём",
  chatEmpty: "Ҳоло паём нест — аз Xiao C дар бораи нарх, захира ё интиқол пурсед",
  roleHost: "Мизбон",
  roleViewer: "Тамошобин",
  readReplyTitle: "Ин ҷавобро бо овоз хондан",
  sending: "Фиристода мешавад…",
  sendFailed: "Фиристода номуваффақ шуд",
  inputPlaceholder: "Аз мизбони ЗҲ пурсед…",
  inputEndedPlaceholder: "Пахш анҷом ёфт",
  send: "Фиристодан",
  couponFallback: "Купони пахш {code} дода шуд",

  languageSwitchLabel: "Забони пахш",
  languageAuto: "Авто",

  addedToBag: "Ба сабади пахш илова шуд: {name}",
  shareCopied: "Пайванди мубодила нусхабардорӣ шуд (бо пахш ва манбаи даъват)",
  copySharePrompt: "Нусхабардории пайванди мубодила",

  bagDialogLabel: "Сабади хариди пахш",
  close: "Пӯшидан",
  closeDrawer: "Пӯшидани панел",
  bagTitle: "Сабади хариди пахш",
  orderSuccessTitle: "Фармоиши прототип дода шуд",
  orderNoLabel: "№ фармоиш",
  attributionCarried: "Атрибутсияи пахш ҳамроҳ карда шуд:",
  mockOrderNote:
    "Прототипи MOCK: фармоиш ва пардохти воқеӣ сохта намешавад. Дар реҷаи воқеӣ сабади Medusa дубора истифода мешавад ва пас аз пардохт OFBiz OrderAttribute навишта мешавад.",
  realOrderNote: "Атрибутсия ҳангоми тартибдиҳӣ тавассути сабади пахш ба фармоиш навишта мешавад.",
  continueShopping: "Бозгашт ба пахш",
  bagEmptyTitle: "Сабади шумо холӣ аст",
  bagEmptyHint: "Аз сабади пахши поён молҳои махсуси пахшро интихоб кунед",
  goPick: "Дидани пешниҳодҳо",
  decreaseQty: "Кам кардани шумора",
  increaseQty: "Зиёд кардани шумора",
  remove: "Хориҷ кардан",
  totalDemo: "Ҷамъ (нархҳои намунавӣ)",
  addingToCart: "Ба сабад илова мешавад…",
  checkoutCount: "Тартибдиҳӣ ({n})",
  mockNoPayment: "Прототипи MOCK пардохти воқеӣ анҷом намедиҳад",
  realCheckoutNote:
    "Молҳо ба сабади ҷорӣ илова шуда, тартибдиҳӣ кушода мешавад; атрибутсия бо фармоиш навишта мешавад",

  status_LS_SCHEDULED: "Нақша гирифта",
  status_LS_LIVE: "ДАР ПАХШ",
  status_LS_ENDED: "Анҷом ёфт",
  status_LS_CANCELLED: "Бекор карда шуд",
  status_LR_SETUP: "Омодагӣ",
  status_LR_READY: "Омода",
  status_LR_LIVE: "ДАР ПАХШ",
  status_LR_DISABLED: "Хомӯш карда шуд",
  unknownStatus: "Номаълум",

  aiBadge: "Мизбони ЗҲ",
  aiBadgeTitle: "Ин пахшро мизбони маҷозии зеҳни сунъӣ пеш мебарад",

  priceQuote: "Пурсидани нарх",
}
