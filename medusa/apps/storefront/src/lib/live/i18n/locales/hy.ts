import type { LiveI18nKey } from "../dictionaries"

/**
 * 亚美尼亚语（hy，亚美尼亚自有字母，亚美尼亚）字典 —— 2026-12-30 第九轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §21）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const hyDict: Record<LiveI18nKey, string> = {
  plaza: "Հրապարակ",
  online: "{n} առցանց",
  connecting: "Միանում է…",
  sseConnectedTitle: "SSE իրական ժամանակի կապ",
  pollingTitle: "Հարցման պահեստային ռեժիմը միացված է",
  clipThisSession: "Կլիպեր",
  clipTitle: "Այս հեռարձակման հրապարակված կլիպերը դիտել",
  share: "Կիսվել",
  shareTitle: "Պատճենել հեռարձակման և հրավերի աղբյուրով կիսվելու հղումը",
  aiBadgeFallback: "AI վիրտուալ հաղորդավարը հեռարձակման մեջ է",
  replay: "Դիտել գրառումը",
  liveBag: "Հեռարձակման զամբյուղ",

  minorNotice:
    "Արատեսները պետք է դիտեն հեռարձակումը խնամակալի հետ միասին։ Արատեսներին մրցանակ տալը կամ մեծ ծախսեր անելը արգելված է։ Չգրեք չատում անձնական տվյալներ՝ հեռախոսի համար, անձնագրի համար և այլն։",

  engineLip: "CarpAI MCP-ի վրա է հիմնված · շրթներկը համաժամեցված է կենդանի ձայնի հետ",
  engineVideo: "CarpAI MCP-ի վրա է հիմնված · AI հաղորդավարի կրկնվող տեսանյութը · ձայնը և ենթագրերը համաժամեցված են",
  engineStatic: "CarpAI MCP-ի վրա է հիմնված · ստատիկ ավատար՝ ձայնային պատմությամբ և համաժամեցված ենթագրերով",

  viewsPeak: "{views} դիտում · առավելագույնը {peak}",

  cueTagTALK: "Բացատրություն",
  cueTagPRODUCT_CARD: "Ապրանք",
  cueTagCOUPON: "Կտրոն",
  explainingProduct: "Հիմա ներկայացվում է {id}",
  ttsListenTitle: "Ընթացիկ CUE տեքստը ձայնային ընթերցել",
  ttsPlaying: "Նվագարկվում է",
  ttsListen: "Լսել",

  avatarSection: "Ընտրել հաղորդավարի ավատարը",
  avatarGroupPhoto: "Իրական լուսանկարներ",
  avatarGroupRobot: "AI ռոբոտներ",
  avatarAiGenerated: "AI-ի ստեղծած",
  avatarStoreAsset: "Խանութի նյութ",
  avatarStaticBadge: "Ստատիկ",
  avatarSideProfileTitle: "{name} (կողային դեմք, ստատիկ ցուցադրում)",

  badgeExplaining: "Հեռարձակման մեջ",
  badgeInCart: "Զամբյուղում",
  statClicks: "Սեղմումներ {n}",
  statOrders: "Պատվերներ {n}",
  statQuotaLeft: "Քվոտա մնաց {n}",
  addToCart: "Ավելացնել զամբյուղ",
  refreshCue: "Թարմացնել CUE-ն",

  cartMark: "ԶԱՄԲՅՈՒՂ",
  cartTitle: "Հեռարձակման զամբյուղ · միայն հեռարձակման {n} առաջարկ",
  cartItemMeta: "{id} · սեղմումներ {n}",

  scriptTitle: "Հեռարձակման սցենար (CUE ցանկ)",
  mockNotice:
    "Պրոտոտիպի ռեժիմ․ չատի պատասխանները անմիջապես ստեղծում է լոկալ MOCK գործիկը, պատվերը սիմուլյացիա է։ Երբ OFBiz ծառայությունը միանա, հարց-պատասխանը կազմակերպում է CarpAI MCP-ը և իրական ժամանակում հարցնում գինն ու պաշարը (T10 պլան)․ պատվերի ատրիբուցիան նախատեսված է T8/T17-ում։",

  chatTitle: "Հեռարձակման չատ",
  voiceOnTitle: "Անջատել AI ձայնային նվագարկումը",
  voiceOffTitle: "Միացնել AI ձայնային նվագարկումը (լոկալ TTS)",
  voiceOnLabel: "AI ձայնը միացված է",
  voiceOffLabel: "AI ձայնը անջատված է",
  messageCount: "{n} հաղորդագրություն",
  chatEmpty: "Դեռ հաղորդագրություն չկա — հարցրեք Xiao C-ից գնի, պաշարի կամ առաքման մասին",
  roleHost: "Հաղորդավար",
  roleViewer: "Դիտող",
  readReplyTitle: "Ձայնային ընթերցել այս պատասխանը",
  sending: "Ուղարկվում է…",
  sendFailed: "Ուղարկումը ձախողվեց",
  inputPlaceholder: "Հարցրեք AI հաղորդավարին…",
  inputEndedPlaceholder: "Հեռարձակումն ավարտվեց",
  send: "Ուղարկել",
  couponFallback: "Տրվել է հեռարձակման կտրոն {code}",

  languageSwitchLabel: "Հեռարձակման լեզու",
  languageAuto: "Ավտո",

  addedToBag: "Ավելացվեց հեռարձակման զամբյուղ․ {name}",
  shareCopied: "Կիսվելու հղումը պատճենվեց (հեռարձակման և հրավերի աղբյուրով)",
  copySharePrompt: "Պատճենել կիսվելու հղումը",

  bagDialogLabel: "Հեռարձակման գնումների զամբյուղ",
  close: "Փակել",
  closeDrawer: "Փակել վահանակը",
  bagTitle: "Հեռարձակման գնումների զամբյուղ",
  orderSuccessTitle: "Տրվեց պրոտոտիպ պատվեր",
  orderNoLabel: "Պատվերի №",
  attributionCarried: "Ավելացվեց հեռարձակման ատրիբուցիա․",
  mockOrderNote:
    "MOCK պրոտոտիպը չի ստեղծում իրական պատվեր կամ վճարում։ Իրական ռեժիմում Medusa զամբյուղը օգտագործվում է կրկին, իսկ վճարումից հետո գրվում է OFBiz OrderAttribute։",
  realOrderNote: "Ատրիբուցիան գրվում է պատվերին հեռարձակման զամբյուղով ձևակերպելիս։",
  continueShopping: "Վերադառնալ հեռարձակման",
  bagEmptyTitle: "Ձեր զամբյուղը դատարկ է",
  bagEmptyHint: "Ընտրեք ստորև հեռարձակման զամբյուղից միայն հեռարձակման ապրանքներ",
  goPick: "Դիտել առաջարկները",
  decreaseQty: "Նվազեցնել քանակը",
  increaseQty: "Ավելացնել քանակը",
  remove: "Հեռացնել",
  totalDemo: "Ընդհանուր (դեմո գներ)",
  addingToCart: "Ավելանում է զամբյուղ…",
  checkoutCount: "Ձևակերպել ({n})",
  mockNoPayment: "MOCK պրոտոտիպը իրական վճարում չի կատարում",
  realCheckoutNote:
    "Ապրանքները ավելացվում են ընթացիկ զամբյուղին և բացվում է ձևակերպումը․ ատրիբուցիան գրվում է պատվերի հետ միասին",

  status_LS_SCHEDULED: "Պլանավորված",
  status_LS_LIVE: "ՀԵՌԱՐԴԱԿՄԱՆ ՄԵՋ",
  status_LS_ENDED: "Ավարտվեց",
  status_LS_CANCELLED: "Չեղարկված",
  status_LR_SETUP: "Նախապատրաստում",
  status_LR_READY: "Պատրաստ",
  status_LR_LIVE: "ՀԵՌԱՐԴԱԿՄԱՆ ՄԵՋ",
  status_LR_DISABLED: "Անջատված",
  unknownStatus: "Անհայտ",

  aiBadge: "AI հաղորդավար",
  aiBadgeTitle: "Այս հեռարձակումը տանում է արհեստական բանականության վիրտուալ հաղորդավարը",

  priceQuote: "Գնի հարցում",
}
