import type { LiveI18nKey } from "../dictionaries"

/**
 * 波斯语（fa，伊朗，RTL）字典 —— 2026-12-30 第九轮切片。
 * 机器初翻，工业品/直播术语与波斯-印度数字/文化适配待母语及业务审核（方案 §21）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const faDict: Record<LiveI18nKey, string> = {
  plaza: "میدان",
  online: "{n} آنلاین",
  connecting: "در حال اتصال…",
  sseConnectedTitle: "اتصال بلادرنگ SSE",
  pollingTitle: "حالت پشتیبان پرسش‌وجواب فعال است",
  clipThisSession: "برش‌ها",
  clipTitle: "دیدن برش‌های منتشرشده این پخش",
  share: "هم‌رسانی",
  shareTitle: "کپی پیوند هم‌رسانی با پخش و منبع دعوت",
  aiBadgeFallback: "مجرای مجازی AI در حال پخش",
  replay: "دیدن ضبط",
  liveBag: "سبد پخش",

  minorNotice:
    "کودکان نابالغ باید پخش را همراه سرپرست تماشا کنند. به نابالغان دادن جایزه یا هزینهٔ سنگین ممنوع است. در چت اطلاعات شخصی مانند شمارهٔ تلفن یا شمارهٔ مدارک شناسایی ننویسید.",

  engineLip: "بر پایهٔ CarpAI MCP · لب‌ها با صدای زنده هم‌زمان می‌شود",
  engineVideo: "بر پایهٔ CarpAI MCP · ویدئوی تکرارشوندهٔ مجری AI · صدا و زیرنویس هم‌زمان",
  engineStatic: "بر پایهٔ CarpAI MCP · آواتار ثابت، روایت صوتی و زیرنویس هم‌زمان",

  viewsPeak: "{views} بازدید · اوج {peak}",

  cueTagTALK: "توضیح",
  cueTagPRODUCT_CARD: "کالا",
  cueTagCOUPON: "کوپن",
  explainingProduct: "اکنون {id} معرفی می‌شود",
  ttsListenTitle: "خواندن صدای متن CUE فعلی",
  ttsPlaying: "در حال پخش",
  ttsListen: "گوش دادن",

  avatarSection: "انتخاب آواتار مجری",
  avatarGroupPhoto: "عکس‌های واقعی",
  avatarGroupRobot: "روبات‌های AI",
  avatarAiGenerated: "ساختهٔ AI",
  avatarStoreAsset: "محتوای فروشگاه",
  avatarStaticBadge: "ثابت",
  avatarSideProfileTitle: "{name} (نمای جانبی، نمایش ثابت)",

  badgeExplaining: "در پخش",
  badgeInCart: "در سبد",
  statClicks: "کلیک {n}",
  statOrders: "سفارش {n}",
  statQuotaLeft: "سهمیه مانده {n}",
  addToCart: "افزودن به سبد",
  refreshCue: "نوسازی CUE",

  cartMark: "سبد",
  cartTitle: "سبد پخش · {n} پیشنهاد ویژهٔ پخش",
  cartItemMeta: "{id} · کلیک {n}",

  scriptTitle: "سناریوی پخش (فهرست CUE)",
  mockNotice:
    "حالت پروتوتایپ: پاسخ‌های چت را عامل MOCK محلی فوری تولید می‌کند و سفارش شبیه‌سازی می‌شود. پس از اتصال سرویس OFBiz، CarpAI MCP پرسش‌وجواب را سازمان می‌دهد و قیمت و موجودی را بلادرنگ می‌پرسد (طرح T10)؛ انتساب سفارش در T8/T17 پیش‌بینی شده است.",

  chatTitle: "چت پخش",
  voiceOnTitle: "خاموش کردن پخش صوتی AI",
  voiceOffTitle: "روشن کردن پخش صوتی AI (TTS محلی)",
  voiceOnLabel: "صدای AI روشن است",
  voiceOffLabel: "صدای AI خاموش است",
  messageCount: "{n} پیام",
  chatEmpty: "هنوز پیامی نیست — دربارهٔ قیمت، موجودی یا ارسال از Xiao C بپرسید",
  roleHost: "مجری",
  roleViewer: "بیننده",
  readReplyTitle: "خواندن صدای این پاسخ",
  sending: "در حال ارسال…",
  sendFailed: "ارسال ناموفق بود",
  inputPlaceholder: "از مجری AI بپرسید…",
  inputEndedPlaceholder: "پخش تمام شد",
  send: "ارسال",
  couponFallback: "کوپن پخش {code} داده شد",

  languageSwitchLabel: "زبان پخش",
  languageAuto: "خودکار",

  addedToBag: "به سبد پخش افزوده شد: {name}",
  shareCopied: "پیوند هم‌رسانی کپی شد (با پخش و منبع دعوت)",
  copySharePrompt: "کپی پیوند هم‌رسانی",

  bagDialogLabel: "سبد خرید پخش",
  close: "بستن",
  closeDrawer: "بستن پنل",
  bagTitle: "سبد خرید پخش",
  orderSuccessTitle: "سفارش پروتوتایپ ثبت شد",
  orderNoLabel: "شمارهٔ سفارش",
  attributionCarried: "انتساب پخش اضافه شد:",
  mockOrderNote:
    "پروتوتایپ MOCK: سفارش و پرداخت واقعی ایجاد نمی‌شود. در حالت واقعی سبد Medusa دوباره استفاده می‌شود و پس از پرداخت، OFBiz OrderAttribute نوشته می‌شود.",
  realOrderNote: "انتساب هنگام ثبت از طریق سبد پخش روی سفارش نوشته می‌شود.",
  continueShopping: "بازگشت به پخش",
  bagEmptyTitle: "سبد شما خالی است",
  bagEmptyHint: "از سبد پخش زیر فقط کالاهای ویژهٔ پخش را انتخاب کنید",
  goPick: "دیدن پیشنهادها",
  decreaseQty: "کاهش تعداد",
  increaseQty: "افزایش تعداد",
  remove: "حذف",
  totalDemo: "جمع (قیمت‌های نمایشی)",
  addingToCart: "در حال افزودن به سبد…",
  checkoutCount: "ثبت ({n})",
  mockNoPayment: "پروتوتایپ MOCK پرداخت واقعی انجام نمی‌دهد",
  realCheckoutNote:
    "کالاها به سبد فعلی افزوده می‌شوند و صفحهٔ ثبت باز می‌شود؛ انتساب همراه سفارش نوشته می‌شود",

  status_LS_SCHEDULED: "زمان‌بندی‌شده",
  status_LS_LIVE: "در پخش",
  status_LS_ENDED: "تمام شد",
  status_LS_CANCELLED: "لغو شد",
  status_LR_SETUP: "آماده‌سازی",
  status_LR_READY: "آماده",
  status_LR_LIVE: "در پخش",
  status_LR_DISABLED: "خاموش شد",
  unknownStatus: "نامشخص",

  aiBadge: "مجری AI",
  aiBadgeTitle: "این پخش را یک مجری مجازی هوش مصنوعی اداره می‌کند",

  priceQuote: "استعلام قیمت",
}
