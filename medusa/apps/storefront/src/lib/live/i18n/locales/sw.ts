import type { LiveI18nKey } from "../dictionaries"

/**
 * 斯瓦希里语（sw，东非/坦桑尼亚/肯尼亚）字典 —— 2026-12-29 第七轮切片。
 * 机器初翻，工业品/直播术语与斯瓦希里语正式表达待母语及业务审核（方案 §19）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const swDict: Record<LiveI18nKey, string> = {
  plaza: "Sokoni",
  online: "{n} mtandaoni",
  connecting: "Inaunganisha…",
  sseConnectedTitle: "Muunganisho wa SSE wa moja kwa moja",
  pollingTitle: "Hali ya kuhuisha (polling) ya ziada imewashwa",
  clipThisSession: "Vipande",
  clipTitle: "Tazama vipande vilivyochapishwa vya kipindi hiki",
  share: "Shiriki",
  shareTitle: "Nakili kiungo cha kushiriki pamoja na kipindi na chanzo cha mwaliko",
  aiBadgeFallback: "Mwenyeji pepe wa AI yuko hewani",
  replay: "Tazama onyesho la marudio",
  liveBag: "Kikasha cha moja kwa moja",

  minorNotice:
    "Watoto wanapaswa kutazama na mzazi. Zawadi na matumizi makubwa kutoka kwa watoto hayaruhusiwi. Tafadhali usishiriki taarifa nyeti ya kibinafsi kama nambari ya simu au kitambulisho kwenye gumzo.",

  engineLip: "Inaendeshwa na CarpAI MCP · midomo inalinganishwa na sauti ya moja kwa moja",
  engineVideo: "Inaendeshwa na CarpAI MCP · video ya mwenyeji AI inayorudiwa · sauti na manukuu vinalingana",
  engineStatic: "Inaendeshwa na CarpAI MCP · mhusika tuli na usimulizi wa sauti na manukuu",

  viewsPeak: "Watazamaji {views} · kilele {peak}",

  cueTagTALK: "Maelezo",
  cueTagPRODUCT_CARD: "Bidhaa",
  cueTagCOUPON: "Vocha",
  explainingProduct: "Tunatoa sasa {id}",
  ttsListenTitle: "Soma maandishi ya CUE kwa sauti",
  ttsPlaying: "Inachezwa",
  ttsListen: "Sikiliza",

  avatarSection: "Chagua mhusika wa mwenyeji",
  avatarGroupPhoto: "Wahusika wa picha halisi",
  avatarGroupRobot: "Roboti za AI",
  avatarAiGenerated: "Imetengenezwa na AI",
  avatarStoreAsset: "Rasilimali ya duka",
  avatarStaticBadge: "Tuli",
  avatarSideProfileTitle: "{name} (rasilimali ya wasifu wa kando, onyesho tuli)",

  badgeExplaining: "Hewani",
  badgeInCart: "Katika kikapu",
  statClicks: "Mibofyo {n}",
  statOrders: "Maagizo {n}",
  statQuotaLeft: "Kiasi kilichobaki {n}",
  addToCart: "Ongeza kwenye kikapu",
  refreshCue: "Onyesha upya CUE",

  cartMark: "Kikapu",
  cartTitle: "Kikasha cha moja kwa moja · matoleo {n} ya kipekee ya moja kwa moja",
  cartItemMeta: "{id} · mibofyo {n}",

  scriptTitle: "Mpangilio wa kipindi (orodha ya CUE)",
  mockNotice:
    "Hali ya mfano: majibu ya gumzo yanatolewa papo hapo na wakala wa MOCK wa ndani, na malipo yanaigwa. Baada ya kuunganishwa na huduma ya OFBiz, maswali na majibu yatatambulishwa na CarpAI MCP na kuuliza bei na hisa moja kwa moja (mpango wa T10); T8/T17 itashughulikia rejeo la agizo.",

  chatTitle: "Gumzo la moja kwa moja",
  voiceOnTitle: "Zima sauti ya AI",
  voiceOffTitle: "Washa sauti ya AI (TTS ya ndani)",
  voiceOnLabel: "Sauti ya AI imewashwa",
  voiceOffLabel: "Sauti ya AI imezimwa",
  messageCount: "Ujumbe {n}",
  chatEmpty: "Bado hakuna ujumbe — muulize Xiao C kuhusu bei, hisa au usafirishaji",
  roleHost: "Mwenyeji",
  roleViewer: "Mtazamaji",
  readReplyTitle: "Soma jibu hili kwa sauti",
  sending: "Inatuma…",
  sendFailed: "Kutumia kulishindikana",
  inputPlaceholder: "Muulize mwenyeji AI… (Enter kutuma)",
  inputEndedPlaceholder: "Matangazo yameisha",
  send: "Tuma",
  couponFallback: "Vocha ya moja kwa moja {code} imetolewa",

  languageSwitchLabel: "Lugha ya matangazo",
  languageAuto: "Kiotomatiki",

  addedToBag: "Imeongezwa kwenye kikasha: {name}",
  shareCopied: "Kiungo cha kushiriki kimenakiliwa (pamoja na kipindi na chanzo cha mwaliko)",
  copySharePrompt: "Nakili kiungo cha kushiriki",

  bagDialogLabel: "Kikasha cha ununuzi wa moja kwa moja",
  close: "Funga",
  closeDrawer: "Funga paneli",
  bagTitle: "Kikasha cha ununuzi wa moja kwa moja",
  orderSuccessTitle: "Agizo la mfano litatumwa",
  orderNoLabel: "Nambari ya agizo",
  attributionCarried: "Rejeo la moja kwa moja limeambatishwa:",
  mockOrderNote:
    "Mfano wa MOCK: hakuna agizo au malipo halisi. Katika hali halisi kikapu cha Medusa kinatumiwa tena na OFBiz OrderAttribute huandikwa baada ya malipo.",
  realOrderNote: "Rejeo litaandikwa kwenye agizo kupitia malipo kutoka kwenye kikasha.",
  continueShopping: "Rudi kwenye matangazo",
  bagEmptyTitle: "Kikasha chako hakina kitu",
  bagEmptyHint: "Chagua bidhaa za kipekee za moja kwa moja kutoka kwenye kikasha hapa chini",
  goPick: "Angalia matoleo",
  decreaseQty: "Punguza idadi",
  increaseQty: "Ongeza idadi",
  remove: "Ondoa",
  totalDemo: "Jumla (bei za mfano)",
  addingToCart: "Inaongezwa kwenye kikapu…",
  checkoutCount: "Malipo ({n})",
  mockNoPayment: "Mfano wa MOCK hauanzishi malipo yoyote halisi",
  realCheckoutNote: "Bidhaa huongezwa kwenye kikapu cha sasa na malipo hufunguliwa; rejeo huandikwa pamoja na agizo",

  status_LS_SCHEDULED: "Imepangwa",
  status_LS_LIVE: "Moja kwa moja",
  status_LS_ENDED: "Imemalizika",
  status_LS_CANCELLED: "Imeghairiwa",
  status_LR_SETUP: "Inaandaliwa",
  status_LR_READY: "Tayari",
  status_LR_LIVE: "Moja kwa moja",
  status_LR_DISABLED: "Imezimwa",
  unknownStatus: "Hali isiyojulikana",

  aiBadge: "Mwenyeji AI",
  aiBadgeTitle: "Kipindi hiki kinaendeshwa na mwenyeji pepe wa akili bandia",

  priceQuote: "Omba bei",
}
