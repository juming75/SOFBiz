import type { LiveI18nKey } from "../dictionaries"

/**
 * 哈萨克语（kk，西里尔字母，哈萨克斯坦）字典 —— 2026-12-29 第八轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §20）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const kkDict: Record<LiveI18nKey, string> = {
  plaza: "Алаң",
  online: "{n} желіде",
  connecting: "Қосылуда…",
  sseConnectedTitle: "SSE нақты уақыт байланысы",
  pollingTitle: "Сауалнама резервтік режимі белсенді",
  clipThisSession: "Үзінділер",
  clipTitle: "Осы эфирдің жарияланған үзінділерін көру",
  share: "Бөлісу",
  shareTitle: "Эфир мен шақыру көзі бар бөлісу сілтемесін көшіру",
  aiBadgeFallback: "ЖИ виртуалды жүргізуші эфирде",
  replay: "Жазылымды көру",
  liveBag: "Эфир себеті",

  minorNotice:
    "Кәмелетке толмағандар эфирді қорғаушымен бірге көруі керек. Кәмелетке толмағандардың сыйақы беруі немесе ірі шығыны рұқсат етілмейді. Чатта телефон нөмірі, жеке куәлік нөмірі сияқты жеке деректерді жарияламаңыз.",

  engineLip: "CarpAI MCP негізінде · еріндер тірі дауыспен синхрондалған",
  engineVideo: "CarpAI MCP негізінде · ЖИ жүргізушінің қайталанатын бейнесі · дауыс пен субтитрлер синхрондалған",
  engineStatic: "CarpAI MCP негізінде · статикалық аватар, дауыстық баяндау мен синхронды субтитрлер",

  viewsPeak: "{views} көру · ең жоғары {peak}",

  cueTagTALK: "Түсіндіру",
  cueTagPRODUCT_CARD: "Тауар",
  cueTagCOUPON: "Купон",
  explainingProduct: "Қазір {id} таныстырылуда",
  ttsListenTitle: "Ағымдағы CUE мәтінін дауыстап оқу",
  ttsPlaying: "Ойнатылуда",
  ttsListen: "Тыңдау",

  avatarSection: "Жүргізуші аватарын таңдау",
  avatarGroupPhoto: "Нақты фотосуреттер",
  avatarGroupRobot: "ЖИ роботтары",
  avatarAiGenerated: "ЖИ жасаған",
  avatarStoreAsset: "Дүкен материалы",
  avatarStaticBadge: "Статикалық",
  avatarSideProfileTitle: "{name} (бүйір бейнесі, статикалық көрсетілім)",

  badgeExplaining: "Эфирде",
  badgeInCart: "Себетте",
  statClicks: "Шерту {n}",
  statOrders: "Тапсырыс {n}",
  statQuotaLeft: "Квота қалды {n}",
  addToCart: "Себетке салу",
  refreshCue: "CUE жаңарту",

  cartMark: "СЕБЕТ",
  cartTitle: "Эфир себеті · тек эфирге арналған {n} ұсыныс",
  cartItemMeta: "{id} · шерту {n}",

  scriptTitle: "Эфир сценарийі (CUE тізімі)",
  mockNotice:
    "Прототип режимі: чат жауаптарын жергілікті MOCK агенті лезде жасайды, тапсырыс имитацияланады. OFBiz қызметі қосылғанда сұрақ-жауапты CarpAI MCP ұйымдастырып, баға мен қорды нақты уақытта сұрайды (T10 жоспары); тапсырыс атрибуциясы T8/T17-де қарастырылған.",

  chatTitle: "Эфир чаты",
  voiceOnTitle: "ЖИ дауыстық ойнатуын өшіру",
  voiceOffTitle: "ЖИ дауыстық ойнатуын қосу (жергілікті TTS)",
  voiceOnLabel: "ЖИ дауысы қосулы",
  voiceOffLabel: "ЖИ дауысы өшірулі",
  messageCount: "{n} хабар",
  chatEmpty: "Әзірге хабар жоқ — Xiao C-ден баға, қор немесе жеткізу туралы сұраңыз",
  roleHost: "Жүргізуші",
  roleViewer: "Көрермен",
  readReplyTitle: "Осы жауапты дауыстап оқу",
  sending: "Жіберілуде…",
  sendFailed: "Жіберу сәтсіз аяқталды",
  inputPlaceholder: "ЖИ жүргізушіден сұраңыз…",
  inputEndedPlaceholder: "Эфир аяқталды",
  send: "Жіберу",
  couponFallback: "Эфир купоны {code} берілді",

  languageSwitchLabel: "Эфир тілі",
  languageAuto: "Авто",

  addedToBag: "Эфир себетіне салынды: {name}",
  shareCopied: "Бөлісу сілтемесі көшірілді (эфир мен шақыру көзімен)",
  copySharePrompt: "Бөлісу сілтемесін көшіру",

  bagDialogLabel: "Эфир сатып алу себеті",
  close: "Жабу",
  closeDrawer: "Панельді жабу",
  bagTitle: "Эфир сатып алу себеті",
  orderSuccessTitle: "Прототип тапсырысы берілді",
  orderNoLabel: "Тапсырыс №",
  attributionCarried: "Эфир атрибуциясы қоса берілді:",
  mockOrderNote:
    "MOCK прототипі: нақты тапсырыс пен төлем жасалмайды. Нақты режимде Medusa себеті қайта қолданылады, төлемнен кейін OFBiz OrderAttribute жазылады.",
  realOrderNote: "Атрибуция эфир себеті арқылы рәсімдеу кезінде тапсырысқа жазылады.",
  continueShopping: "Эфирге қайту",
  bagEmptyTitle: "Себетіңіз бос",
  bagEmptyHint: "Төмендегі эфир себетінен тек эфирге арналған тауарларды таңдаңыз",
  goPick: "Ұсыныстарды қарау",
  decreaseQty: "Санын азайту",
  increaseQty: "Санын арттыру",
  remove: "Алып тастау",
  totalDemo: "Барлығы (демо бағалар)",
  addingToCart: "Себетке салынуда…",
  checkoutCount: "Рәсімдеу ({n})",
  mockNoPayment: "MOCK прототипі нақты төлем жүргізбейді",
  realCheckoutNote:
    "Тауарлар ағымдағы себетке салынып, рәсімдеу ашылады; атрибуция тапсырыспен бірге жазылады",

  status_LS_SCHEDULED: "Жоспарланған",
  status_LS_LIVE: "ЭФИРДЕ",
  status_LS_ENDED: "Аяқталды",
  status_LS_CANCELLED: "Бас тартылды",
  status_LR_SETUP: "Дайындық",
  status_LR_READY: "Дайын",
  status_LR_LIVE: "ЭФИРДЕ",
  status_LR_DISABLED: "Өшірілген",
  unknownStatus: "Белгісіз",

  aiBadge: "ЖИ жүргізуші",
  aiBadgeTitle: "Бұл эфирді жасанды интеллект виртуалды жүргізушісі жүргізеді",

  priceQuote: "Баға сұрау",
}
