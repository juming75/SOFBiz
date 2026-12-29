import type { LiveI18nKey } from "../dictionaries"

/**
 * 缅甸语（my-MM）字典 —— 2026-12-29 第五轮东南亚市场切片。
 * 机器初翻，缅甸文工业品/直播术语待缅甸语母语及业务审核（方案 §17 质量门禁）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译；
 * 缅甸文无空格词边界与 shaping 渲染需在 CDP 截图与母语审核中重点确认。
 */
export const myDict: Record<LiveI18nKey, string> = {
  plaza: "ပလာဇာ",
  online: "{n} အွန်လိုင်း",
  connecting: "ချိတ်ဆက်နေသည်…",
  sseConnectedTitle: "SSE အချိန်နှင့်တပြေးညီ ချိတ်ဆက်မှု",
  pollingTitle: "Polling အရန်စနစ် ဖွင့်ထားသည်",
  clipThisSession: "ကလစ်များ",
  clipTitle: "ဤအစီအစဉ်၏ ထုတ်ဝေပြီးကလစ်များကို ကြည့်ရန်",
  share: "မျှဝေရန်",
  shareTitle: "အစီအစဉ်နှင့် ဖိတ်ကြားရင်းမြစ်ပါ မျှဝေလင့်ခ်ကို ကူးယူရန်",
  aiBadgeFallback: "AI ကိုယ်ပွားအိမ်ရှင် တိုက်ရိုက်ထုတ်လွှင့်နေသည်",
  replay: "ပြန်ဖွင့်ကြည့်ရန်",
  liveBag: "လိုက်ဗ်အိတ်",

  minorNotice:
    "အသေးမစုံသူများသည် အုပ်ထိန်းသူနှင့်အတူ ကြည့်ရှုသင့်ပါသည်။ အသေးမစုံသူများ၏ လက်ဆောင်ငွေပေးချေမှုနှင့် ကြီးမားသောသုံးစွဲမှုများကို တားမြစ်ထားသည်။ ဖုန်းနံပါတ်၊ မှတ်ပုံတင်နံပါတ် စသည့် ကိုယ်ရေးကိုယ်တာ အထိခိုက်မခံသော အချက်အလက်များကို ချတ်တွင် မမျှဝေပါနှင့်။",

  engineLip: "CarpAI MCP မှ မောင်းနှင်သည် · နှုတ်ခမ်းလှုပ်ရှားမှုကို တိုက်ရိုက်အသံဖြင့် ထပ်တူပြုသည်",
  engineVideo: "CarpAI MCP မှ မောင်းနှင်သည် · AI အိမ်ရှင် ဗီဒီယို အဆက်မပြတ်ပတ်ခြင်း · အသံနှင့်စာတန်း ထပ်တူကျသည်",
  engineStatic: "CarpAI MCP မှ မောင်းနှင်သည် · ငြိမ်ကိုယ်ပွား၊ အသံဖြင့် တင်ဆက်မှုနှင့် စာတန်း ထပ်တူကျသည်",

  viewsPeak: "ကြည့်ရှုမှု {views} · အများဆုံး {peak}",

  cueTagTALK: "တင်ဆက်မှု",
  cueTagPRODUCT_CARD: "ကုန်ပစ္စည်း",
  cueTagCOUPON: "ကူပွန်",
  explainingProduct: "လက်ရှိတင်ဆက်နေသည်မှာ {id}",
  ttsListenTitle: "လက်ရှိ CUE စာသားကို အသံထွက်ဖတ်ရန်",
  ttsPlaying: "ဖွင့်နေသည်",
  ttsListen: "နားထောင်ရန်",

  avatarSection: "အိမ်ရှင်ကိုယ်ပွား ရွေးချယ်ခြင်း",
  avatarGroupPhoto: "ဓာတ်ပုံကိုယ်ပွားများ",
  avatarGroupRobot: "AI စက်ရုပ်များ",
  avatarAiGenerated: "AI ဖန်တီးထားသည်",
  avatarStoreAsset: "ဆိုင်ပိုင်ပစ္စည်း",
  avatarStaticBadge: "ငြိမ်",
  avatarSideProfileTitle: "{name} (ဘေးတိုက်ပုံပိုင်ပစ္စည်း၊ ငြိမ်ပြသမှု)",

  badgeExplaining: "ထုတ်လွှင့်နေ",
  badgeInCart: "ကတ်ထဲတွင်",
  statClicks: "နှိပ်မှု {n}",
  statOrders: "မှာယူမှု {n}",
  statQuotaLeft: "ကျန်ကိုတာ {n}",
  addToCart: "ကတ်ထဲထည့်ရန်",
  refreshCue: "CUE ပြန်လည်စတင်ရန်",

  cartMark: "ကတ်",
  cartTitle: "လိုက်ဗ်ကတ် · လိုက်ဗ်သီးသန့်လျှော့ဈေး {n} ခု",
  cartItemMeta: "{id} · နှိပ်မှု {n}",

  scriptTitle: "ပြေးလွှားပုံဇယား (CUE အစီအစဉ်)",
  mockNotice:
    "ပရိုတိုကောပုံစံ- ချတ်အကြောင်းပြန်မှုများကို ဒေသတွင်း MOCK အေးဂျင့်က ချက်ချင်းထုတ်ပေးပြီး ငွေရှင်းခြင်းကို အတုယူလုပ်ဆောင်သည်။ OFBiz ဝန်ဆောင်မှု ချိတ်ဆက်ပြီးပါက အမေးအဖြေများကို CarpAI MCP က စီစဉ်ပြီး အချိန်နှင့်တပြေးညီ ဈေးနှုန်းနှင့်စတော့ကို စုံစမ်းမည် (T10 စီစဉ်ထား)；မှာယူမှုရည်ညွှန်းချက်ကို T8/T17 က လွှမ်းခြုံသည်။",

  chatTitle: "တိုက်ရိုက်ချတ်",
  voiceOnTitle: "AI အသံဖွင့်ခြင်းကို ပိတ်ရန်",
  voiceOffTitle: "AI အသံဖွင့်ခြင်းကို ဖွင့်ရန် (ဒေသတွင်း TTS)",
  voiceOnLabel: "AI အသံ ဖွင့်",
  voiceOffLabel: "AI အသံ ပိတ်",
  messageCount: "မက်ဆေ့ချ် {n}",
  chatEmpty: "မက်ဆေ့ချ်မရှိသေးပါ — ဈေးနှုန်း၊ စတော့ သို့မဟုတ် ပို့ဆောင်မှုအကြောင်း Xiao C ကို မေးကြည့်ပါ",
  roleHost: "အိမ်ရှင်",
  roleViewer: "ကြည့်ရှုသူ",
  readReplyTitle: "ဤအကြောင်းပြန်ချက်ကို အသံထွက်ဖတ်ရန်",
  sending: "ပို့နေသည်…",
  sendFailed: "ပို့ခြင်းမအောင်မြင်ပါ",
  inputPlaceholder: "AI အိမ်ရှင်ကို မေးကြည့်ပါ… (Enter နှိပ်၍ ပို့ရန်)",
  inputEndedPlaceholder: "ထုတ်လွှင့်မှု ပြီးဆုံးပါပြီ",
  send: "ပို့ရန်",
  couponFallback: "လိုက်ဗ်ကူပွန် {code} ထုတ်ပေးပြီးဖြစ်သည်",

  languageSwitchLabel: "တိုက်ရိုက်ဘာသာစကား",
  languageAuto: "အလိုအလျောက်",

  addedToBag: "လိုက်ဗ်အိတ်ထဲ ထည့်ပြီးပါပြီ- {name}",
  shareCopied: "မျှဝေလင့်ခ် ကူးယူပြီးပါပြီ (အစီအစဉ်နှင့် ဖိတ်ကြားရင်းမြစ်ပါ)",
  copySharePrompt: "မျှဝေလင့်ခ်ကို ကူးယူရန်",

  bagDialogLabel: "တိုက်ရိုက်စျေးဝယ်အိတ်",
  close: "ပိတ်ရန်",
  closeDrawer: "အံဆွဲပိတ်ရန်",
  bagTitle: "တိုက်ရိုက်စျေးဝယ်အိတ်",
  orderSuccessTitle: "Mock မှာယူမှု အောင်မြင်ပါသည်",
  orderNoLabel: "မှာယူမှုအမှတ်",
  attributionCarried: "လိုက်ဗ်ရည်ညွှန်းချက် ပါရှိသည်-",
  mockOrderNote:
    "MOCK ပရိုတိုကော- တကယ့်မှာယူမှုနှင့် ငွေပေးချေမှု မဖြစ်ပေါ်ပါ။ တိုက်ရိုက်မုဒ်တွင် Medusa ကတ်ကို ပြန်အသုံးပြုပြီး ငွေရှင်းပြီးနောက် OFBiz OrderAttribute ကို ပြန်ရေးသည်။",
  realOrderNote: "ငွေရှင်းချိန်တွင် လိုက်ဗ်ကတ်မှတစ်ဆင့် မှာယူမှုသို့ ရည်ညွှန်းချက် ရေးသားမည်။",
  continueShopping: "လိုက်ဗ်သို့ ပြန်သွားရန်",
  bagEmptyTitle: "အိတ်ထဲတွင် ဘာမှမရှိသေးပါ",
  bagEmptyHint: "အောက်ပါ လိုက်ဗ်ကတ်မှ လိုက်ဗ်သီးသန့်ကုန်ပစ္စည်းများ ရွေးချယ်ပါ",
  goPick: "လျှော့ဈေးများ ကြည့်ရန်",
  decreaseQty: "အရေအတွက် လျှော့ရန်",
  increaseQty: "အရေအတွက် တိုးရန်",
  remove: "ဖယ်ရှားရန်",
  totalDemo: "စုစုပေါင်း (သရုပ်ပြဈေး)",
  addingToCart: "ကတ်ထဲ ထည့်နေသည်…",
  checkoutCount: "ငွေရှင်းရန် ({n})",
  mockNoPayment: "MOCK ပရိုတိုကောသည် တကယ့်ငွေပေးချေမှုကို စတင်ခြင်းမရှိပါ",
  realCheckoutNote:
    "ပစ္စည်းများကို ရှိပြီးသားကတ်ထဲ ထည့်ပြီး ငွေရှင်းခြင်းဖွင့်သည်；ရည်ညွှန်းချက်ကို မှာယူမှုနှင့်အတူ ရေးသားသည်",

  status_LS_SCHEDULED: "စီစဉ်ထားသည်",
  status_LS_LIVE: "တိုက်ရိုက်",
  status_LS_ENDED: "ပြီးဆုံးပါပြီ",
  status_LS_CANCELLED: "ဖျက်သိမ်းပါပြီ",
  status_LR_SETUP: "ပြင်ဆင်နေသည်",
  status_LR_READY: "အသင့်ဖြစ်သည်",
  status_LR_LIVE: "တိုက်ရိုက်",
  status_LR_DISABLED: "ပိတ်ထားသည်",
  unknownStatus: "မသိရသောအခြေအနေ",

  aiBadge: "AI အိမ်ရှင်",
  aiBadgeTitle: "ဤအစီအစဉ်ကို ဉာဏ်ရည်တု virtual အိမ်ရှင်က တင်ဆက်ပါသည်",

  priceQuote: "ဈေးမေးမြန်းရန်",
}
