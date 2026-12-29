import type { LiveI18nKey } from "../dictionaries"

/**
 * 阿拉伯语（ar，泛阿拉伯/中东市场）字典 —— 2026-12-29 第六轮 RTL 切片。
 * 机器初翻，工业品/直播术语与正式口吻待阿拉伯语母语及业务审核（方案 §18）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译；
 * 数字暂用西式阿拉伯数字 2.35/3.95/5,000，阿拉伯-印度数字格式（٢٫٣٥）待母语/业务定夺。
 */
export const arDict: Record<LiveI18nKey, string> = {
  plaza: "الساحة",
  online: "{n} متصل",
  connecting: "جارٍ الاتصال…",
  sseConnectedTitle: "اتصال SSE في الوقت الفعلي",
  pollingTitle: "وضع الاستقصاء الاحتياطي مفعّل",
  clipThisSession: "المقاطع",
  clipTitle: "عرض المقاطع المنشورة لهذه الجلسة",
  share: "مشاركة",
  shareTitle: "نسخ رابط المشاركة مع الجلسة ومصدر الدعوة",
  aiBadgeFallback: "مضيف افتراضي بالذكاء الاصطناعي على الهواء",
  replay: "مشاهدة الإعادة",
  liveBag: "حقيبة البث",

  minorNotice:
    "يجب على القاصرين المشاهدة برفقة ولي الأمر. يُمنع إرسال الإكراميات أو الإنفاق الكبير من قبل القاصرين. يرجى عدم مشاركة معلومات شخصية حساسة مثل رقم الهاتف أو رقم الهوية في الدردشة.",

  engineLip: "مدعوم من CarpAI MCP · تزامن حركة الشفاه مع الكلام المباشر",
  engineVideo: "مدعوم من CarpAI MCP · فيديو متكرر لمضيف الذكاء الاصطناعي · صوت وترجمة متزامنان",
  engineStatic: "مدعوم من CarpAI MCP · شخصية ثابتة مع سرد صوتي وترجمة متزامنة",

  viewsPeak: "{views} مشاهدة · الذروة {peak}",

  cueTagTALK: "تقديم",
  cueTagPRODUCT_CARD: "منتج",
  cueTagCOUPON: "قسيمة",
  explainingProduct: "نقدّم الآن {id}",
  ttsListenTitle: "قراءة نص CUE الحالي بصوت عالٍ",
  ttsPlaying: "قيد التشغيل",
  ttsListen: "استماع",

  avatarSection: "اختيار شخصية المضيف",
  avatarGroupPhoto: "شخصيات بصور حقيقية",
  avatarGroupRobot: "روبوتات الذكاء الاصطناعي",
  avatarAiGenerated: "مولّد بالذكاء الاصطناعي",
  avatarStoreAsset: "أصل المتجر",
  avatarStaticBadge: "ثابت",
  avatarSideProfileTitle: "{name} (أصل صورة الملف الجانبي، عرض ثابت)",

  badgeExplaining: "على الهواء",
  badgeInCart: "في السلة",
  statClicks: "النقرات {n}",
  statOrders: "الطلبات {n}",
  statQuotaLeft: "الكمية المتبقية {n}",
  addToCart: "أضف إلى السلة",
  refreshCue: "تحديث النص",

  cartMark: "سلة",
  cartTitle: "سلة البث · {n} عروض حصرية للبث",
  cartItemMeta: "{id} · نقرات {n}",

  scriptTitle: "جدول سير الحلقة (قائمة CUE)",
  mockNotice:
    "وضع النموذج الأولي: تُنشأ ردود الدردشة فورًا بواسطة وكيل MOCK المحلي، والدفع محاكى. عند ربط خدمة OFBiz، تُنظَّم الأسئلة والأجوبة بواسطة CarpAI MCP مع استعلامات مباشرة عن السعر والمخزون (مخطط T10)؛ ويغطي T8/T17 إسناد الطلب.",

  chatTitle: "الدردشة المباشرة",
  voiceOnTitle: "إيقاف تشغيل الصوت الذكي",
  voiceOffTitle: "تشغيل الصوت الذكي (TTS محلي)",
  voiceOnLabel: "صوت الذكاء الاصطناعي يعمل",
  voiceOffLabel: "صوت الذكاء الاصطناعي متوقف",
  messageCount: "{n} رسالة",
  chatEmpty: "لا توجد رسائل بعد — اسأل Xiao C عن السعر أو المخزون أو الشحن",
  roleHost: "المضيف",
  roleViewer: "المشاهد",
  readReplyTitle: "قراءة هذا الرد بصوت عالٍ",
  sending: "جارٍ الإرسال…",
  sendFailed: "فشل الإرسال",
  inputPlaceholder: "اسأل مضيف الذكاء الاصطناعي…",
  inputEndedPlaceholder: "انتهى البث",
  send: "إرسال",
  couponFallback: "تم إصدار قسيمة البث {code}",

  languageSwitchLabel: "لغة البث",
  languageAuto: "تلقائي",

  addedToBag: "أُضيف إلى حقيبة البث: {name}",
  shareCopied: "تم نسخ رابط المشاركة (مع الجلسة ومصدر الدعوة)",
  copySharePrompt: "نسخ رابط المشاركة",

  bagDialogLabel: "حقيبة التسوق المباشرة",
  close: "إغلاق",
  closeDrawer: "إغلاق اللوحة",
  bagTitle: "حقيبة التسوق المباشرة",
  orderSuccessTitle: "تم تقديم طلب تجريبي",
  orderNoLabel: "رقم الطلب",
  attributionCarried: "إسناد البث مرفق:",
  mockOrderNote:
    "نموذج MOCK: لا يُنشأ طلب أو دفع حقيقي. في الوضع الفعلي تُعاد استخدام سلة Medusa ويُكتب OFBiz OrderAttribute بعد إتمام الدفع.",
  realOrderNote: "سيُكتب الإسناد إلى الطلب عبر إتمام الدفع من سلة البث.",
  continueShopping: "العودة إلى البث",
  bagEmptyTitle: "حقيبتك فارغة",
  bagEmptyHint: "اختر منتجات حصرية للبث من سلة البث أدناه",
  goPick: "تصفح العروض",
  decreaseQty: "تقليل الكمية",
  increaseQty: "زيادة الكمية",
  remove: "إزالة",
  totalDemo: "الإجمالي (أسعار تجريبية)",
  addingToCart: "جارٍ الإضافة إلى السلة…",
  checkoutCount: "إتمام الشراء ({n})",
  mockNoPayment: "لا يبدأ نموذج MOCK أي دفع حقيقي",
  realCheckoutNote: "تُضاف العناصر إلى السلة الحالية ويُفتح الدفع؛ ويُكتب الإسناد مع الطلب",

  status_LS_SCHEDULED: "مجدول",
  status_LS_LIVE: "مباشر",
  status_LS_ENDED: "منتهٍ",
  status_LS_CANCELLED: "ملغى",
  status_LR_SETUP: "تجهيز",
  status_LR_READY: "جاهز",
  status_LR_LIVE: "مباشر",
  status_LR_DISABLED: "معطّل",
  unknownStatus: "حالة غير معروفة",

  aiBadge: "مضيف ذكي",
  aiBadgeTitle: "تُقدَّم هذه الجلسة بواسطة مضيف افتراضي بالذكاء الاصطناعي",

  priceQuote: "طلب عرض سعر",
}
