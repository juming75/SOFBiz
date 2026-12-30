import type { LiveI18nKey } from "../dictionaries"

/**
 * 土库曼语（tk，拉丁字母，土库曼斯坦）字典 —— 2026-12-29 第八轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §20）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const tkDict: Record<LiveI18nKey, string> = {
  plaza: "Meýdança",
  online: "{n} onlaýn",
  connecting: "Birikdirilýär…",
  sseConnectedTitle: "SSE hakyky wagt birikmesi",
  pollingTitle: "Sorag ätiýaçlyk režimi işjeň",
  clipThisSession: "Klipler",
  clipTitle: "Bu ýaýlymyň çap edilen kliplerini görmek",
  share: "Paýlaşmak",
  shareTitle: "Ýaýlym we çakyryk çeşmesi bilen paýlaşma baglanyşygyny göçürmek",
  aiBadgeFallback: "AI wirtual alyp baryjy ýaýlymda",
  replay: "Ýazgyny görmek",
  liveBag: "Ýaýlym sebedi",

  minorNotice:
    "Kämillik ýaşyna ýetmedikler ýaýlymy goraýjy bilen bile görmeli. Kämillik ýaşyna ýetmedikleriň baýrak bermegi ýa-da uly çykdajy etmegi gadagan. Söhbetdeşlikde telefon belgisi ýa-da şahsyýetnamanyň belgisi ýaly şahsy maglumatlary paýlaşmaň.",

  engineLip: "CarpAI MCP bilen işleýär · dodaklar janly ses bilen sinhronlaşdyrylýar",
  engineVideo: "CarpAI MCP bilen işleýär · AI alyp baryjynyň gaýtalanýan wideoýazygy · ses we subtitrler sinhron",
  engineStatic: "CarpAI MCP bilen işleýär · statik awatar, sesli gürrüň we sinhron subtitrler",

  viewsPeak: "{views} tomaşa · iň ýokary {peak}",

  cueTagTALK: "Düşündiriş",
  cueTagPRODUCT_CARD: "Haryt",
  cueTagCOUPON: "Kupon",
  explainingProduct: "Häzir {id} tanyşdyrylýar",
  ttsListenTitle: "Häzirki CUE tekstini sesli okamak",
  ttsPlaying: "Oýnarylýar",
  ttsListen: "Diňlemek",

  avatarSection: "Alyp baryjynyň awataryny saýlamak",
  avatarGroupPhoto: "Hakyky suratlar",
  avatarGroupRobot: "AI robotlary",
  avatarAiGenerated: "AI tarapyndan ýasalan",
  avatarStoreAsset: "Dükan materialy",
  avatarStaticBadge: "Statik",
  avatarSideProfileTitle: "{name} (gapdal surat, statik görkeziliş)",

  badgeExplaining: "Ýaýlymda",
  badgeInCart: "Sebetde",
  statClicks: "Basylma {n}",
  statOrders: "Sargyt {n}",
  statQuotaLeft: "Kwota galdy {n}",
  addToCart: "Sebede goşmak",
  refreshCue: "CUE täzelemek",

  cartMark: "SEBET",
  cartTitle: "Ýaýlym sebedi · diňe ýaýlyma mahsus {n} teklibi",
  cartItemMeta: "{id} · basylma {n}",

  scriptTitle: "Ýaýlym ssenariýasy (CUE sanawy)",
  mockNotice:
    "Prototip režimi: söhbet jogaplaryny ýerli MOCK agenti derrew döredýär, sargyt imitasiýa edilýär. OFBiz hyzmaty birikdirilende sorag-jogaby CarpAI MCP guraýar we bahany hem-de galanyny hakyky wagtda sorýar (T10 meýilnamasy); sargyt attributsiýasy T8/T17-de göz öňünde tutulan.",

  chatTitle: "Ýaýlym söhbeti",
  voiceOnTitle: "AI sesli oýnatmasyny öçürmek",
  voiceOffTitle: "AI sesli oýnatmasyny açmak (ýerli TTS)",
  voiceOnLabel: "AI sesi açyk",
  voiceOffLabel: "AI sesi öçük",
  messageCount: "{n} habar",
  chatEmpty: "Entäk habar ýok — Xiao C-den baha, galan mukdar ýa-da ugratmak barada soraň",
  roleHost: "Alyp baryjy",
  roleViewer: "Tomaşaçy",
  readReplyTitle: "Bu jogapy sesli okamak",
  sending: "Ugadylyýar…",
  sendFailed: "Ugatmak başartmady",
  inputPlaceholder: "AI alyp baryjydan soraň…",
  inputEndedPlaceholder: "Ýaýlym tamamlandy",
  send: "Ugatmak",
  couponFallback: "Ýaýlym kupony {code} berildi",

  languageSwitchLabel: "Ýaýlym dili",
  languageAuto: "Awto",

  addedToBag: "Ýaýlym sebedine goşuldy: {name}",
  shareCopied: "Paýlaşma baglanyşygy göçürildi (ýaýlym we çakyryk çeşmesi bilen)",
  copySharePrompt: "Paýlaşma baglanyşygyny göçürmek",

  bagDialogLabel: "Ýaýlym satyn alyş sebedi",
  close: "Ýapmak",
  closeDrawer: "Paneli ýapmak",
  bagTitle: "Ýaýlym satyn alyş sebedi",
  orderSuccessTitle: "Prototip sargydy berildi",
  orderNoLabel: "Sargyt №",
  attributionCarried: "Ýaýlym attributsiýasy goşuldy:",
  mockOrderNote:
    "MOCK prototipi: hakyky sargyt we töleg döredilmeýär. Hakyky režimde Medusa sebedi gaýtadan ulanylýar, tölegden soň OFBiz OrderAttribute ýazylýar.",
  realOrderNote: "Attributsiýa ýaýlym sebedi arkaly resmileşdirilende sargyta ýazylýar.",
  continueShopping: "Ýaýlyma dolanmak",
  bagEmptyTitle: "Sebediňiz boş",
  bagEmptyHint: "Aşakdaky ýaýlym sebedinden diňe ýaýlyma mahsus harytlary saýlaň",
  goPick: "Teklipleri görmek",
  decreaseQty: "Mukdaryny azaltmak",
  increaseQty: "Mukdaryny köpeltmek",
  remove: "Aýyrmak",
  totalDemo: "Jemi (görkezme bahalar)",
  addingToCart: "Sebede goşulýar…",
  checkoutCount: "Resmileşdirmek ({n})",
  mockNoPayment: "MOCK prototipi hakyky töleg geçirmeýär",
  realCheckoutNote:
    "Harytlar häzirki sebede goşulýar we resmileşdirme açylýar; attributsiýa sargyt bilen bile ýazylýar",

  status_LS_SCHEDULED: "Meýilleşdirilen",
  status_LS_LIVE: "ÝAÝLYMDA",
  status_LS_ENDED: "Tamamlandy",
  status_LS_CANCELLED: "Yza alındy",
  status_LR_SETUP: "Taýýarlyk",
  status_LR_READY: "Taýýar",
  status_LR_LIVE: "ÝAÝLYMDA",
  status_LR_DISABLED: "Öçürilen",
  unknownStatus: "Näbelli",

  aiBadge: "AI alyp baryjy",
  aiBadgeTitle: "Bu ýaýlymy emeli aň wirtual alyp baryjysy alyp barýar",

  priceQuote: "Baha soramak",
}
