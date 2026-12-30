import type { LiveI18nKey } from "../dictionaries"

/**
 * 吉尔吉斯语（ky，西里尔字母，吉尔吉斯斯坦）字典 —— 2026-12-29 第八轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §20）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const kyDict: Record<LiveI18nKey, string> = {
  plaza: "Аянтча",
  online: "{n} желеде",
  connecting: "Туташууда…",
  sseConnectedTitle: "SSE реал убакыт байланышы",
  pollingTitle: "Сурамжылоо резервдик режими иштетилди",
  clipThisSession: "Үзүндүлөр",
  clipTitle: "Бул эфирдин жарыяланган үзүндүлөрүн көрүү",
  share: "Бөлүшүү",
  shareTitle: "Эфир жана чакыруу булагы менен бөлүшүү шилтемесин көчүрүү",
  aiBadgeFallback: "ЖИ виртуалдык алып баруучу эфирде",
  replay: "Жазылууну көрүү",
  liveBag: "Эфир себети",

  minorNotice:
    "Жашы жете электер эфирди камкорчусу менен бирге көрүшү керек. Жашы жетелектерге белек берүү же ири чыгым жасоого тыюу салынат. Чатта телефон номери, инсандык күбөлүк номери сыяктуу жеке маалыматтарды бөлүшпөңүз.",

  engineLip: "CarpAI MCP негизинде · эриндер тирүү үн менен синхрондоштурулган",
  engineVideo: "CarpAI MCP негизинде · ЖИ алып баруучунун кайталануучу видеосу · үн менен субтитрлер синхрондоштурулган",
  engineStatic: "CarpAI MCP негизинде · статикалык аватар, үн баяндоосу жана синхрондуу субтитрлер",

  viewsPeak: "{views} көрүү · эң жогорку {peak}",

  cueTagTALK: "Түшүндүрүү",
  cueTagPRODUCT_CARD: "Товар",
  cueTagCOUPON: "Купон",
  explainingProduct: "Азыр {id} тааныштырылууда",
  ttsListenTitle: "Учурдагы CUE текстин үн чыгарып окуу",
  ttsPlaying: "Ойнотулууда",
  ttsListen: "Угуу",

  avatarSection: "Алып баруучунун аватарын тандоо",
  avatarGroupPhoto: "Чыныгы сүрөттөр",
  avatarGroupRobot: "ЖИ роботтору",
  avatarAiGenerated: "ЖИ жараткан",
  avatarStoreAsset: "Дүкөн материалы",
  avatarStaticBadge: "Статикалык",
  avatarSideProfileTitle: "{name} (каптал сүрөтү, статикалык көрсөтүү)",

  badgeExplaining: "Эфирде",
  badgeInCart: "Себетте",
  statClicks: "Чыкылдатуу {n}",
  statOrders: "Буйрутма {n}",
  statQuotaLeft: "Квота калды {n}",
  addToCart: "Себетке салуу",
  refreshCue: "CUE жаңылоо",

  cartMark: "СЕБЕТ",
  cartTitle: "Эфир себети · эфирге гана арналган {n} сунуш",
  cartItemMeta: "{id} · чыкылдатуу {n}",

  scriptTitle: "Эфир сценарийи (CUE тизмеси)",
  mockNotice:
    "Прототип режими: чат жоопторун жергиликтүү MOCK агенти заматта жаратат, буйрутма имитацияланат. OFBiz кызматы туташтырылганда суроо-жоопту CarpAI MCP уюштуруп, баа менен калдыкты реал убакытта сурайт (T10 планы); буйрутма атрибуциясы T8/T17де каралган.",

  chatTitle: "Эфир чаты",
  voiceOnTitle: "ЖИ үн ойнотуусун өчүрүү",
  voiceOffTitle: "ЖИ үн ойнотуусун күйгүзүү (жергиликтүү TTS)",
  voiceOnLabel: "ЖИ үнү күйгүзүлгөн",
  voiceOffLabel: "ЖИ үнү өчүрүлгөн",
  messageCount: "{n} билдирүү",
  chatEmpty: "Азырынча билдирүү жок — Xiao Cден баа, калдык же жеткирүү тууралуу сураңыз",
  roleHost: "Алып баруучу",
  roleViewer: "Көрүүчү",
  readReplyTitle: "Бул жоопту үн чыгарып окуу",
  sending: "Жөнөтүлүүдө…",
  sendFailed: "Жөнөтүү ийгиликсиз болду",
  inputPlaceholder: "ЖИ алып баруучудан сураңыз…",
  inputEndedPlaceholder: "Эфир аяктады",
  send: "Жөнөтүү",
  couponFallback: "Эфир купону {code} берилди",

  languageSwitchLabel: "Эфир тили",
  languageAuto: "Авто",

  addedToBag: "Эфир себетине салынды: {name}",
  shareCopied: "Бөлүшүү шилтемеси көчүрүлдү (эфир жана чакыруу булагы менен)",
  copySharePrompt: "Бөлүшүү шилтемесин көчүрүү",

  bagDialogLabel: "Эфир сатып алуу себети",
  close: "Жабуу",
  closeDrawer: "Панелди жабуу",
  bagTitle: "Эфир сатып алуу себети",
  orderSuccessTitle: "Прототип буйрутмасы берилди",
  orderNoLabel: "Буйрутма №",
  attributionCarried: "Эфир атрибуциясы кошулду:",
  mockOrderNote:
    "MOCK прототиби: чыныгы буйрутма менен төлөм түзүлбөйт. Чыныгы режимде Medusa себети кайра колдонулат, төлөмдөн кийин OFBiz OrderAttribute жазылат.",
  realOrderNote: "Атрибуция эфир себети аркылуу тариздөөдө буйрутмага жазылат.",
  continueShopping: "Эфирге кайтуу",
  bagEmptyTitle: "Себетиңиз бош",
  bagEmptyHint: "Төмөнкү эфир себетинен эфирге гана арналган товарларды тандаңыз",
  goPick: "Сунуштарды көрүү",
  decreaseQty: "Санын азайтуу",
  increaseQty: "Санын көбөйтүү",
  remove: "Алып салуу",
  totalDemo: "Бардыгы (демо баалар)",
  addingToCart: "Себетке салынууда…",
  checkoutCount: "Тариздөө ({n})",
  mockNoPayment: "MOCK прототиби чыныгы төлөм жүргүзбөйт",
  realCheckoutNote:
    "Товарлар учурдагы себетке салынып, тариздөө ачылат; атрибуция буйрутма менен бирге жазылат",

  status_LS_SCHEDULED: "Пландалган",
  status_LS_LIVE: "ЭФИРДЕ",
  status_LS_ENDED: "Аяктады",
  status_LS_CANCELLED: "Жокко чыгарылды",
  status_LR_SETUP: "Даярдык",
  status_LR_READY: "Даяр",
  status_LR_LIVE: "ЭФИРДЕ",
  status_LR_DISABLED: "Өчүрүлгөн",
  unknownStatus: "Белгисиз",

  aiBadge: "ЖИ алып баруучу",
  aiBadgeTitle: "Бул эфирди жасалма акыл виртуалдык алып баруучусу өткөрөт",

  priceQuote: "Баа суроо",
}
