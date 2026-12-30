import type { LiveI18nKey } from "../dictionaries"

/**
 * 阿塞拜疆语（az，拉丁字母 + ə/ğ/ş/ç，阿塞拜疆）字典 —— 2026-12-30 第九轮切片。
 * 机器初翻，工业品/直播术语待母语及业务审核（方案 §21）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const azDict: Record<LiveI18nKey, string> = {
  plaza: "Bazar",
  online: "{n} onlayn",
  connecting: "Qoşulur…",
  sseConnectedTitle: "SSE real vaxt əlaqəsi",
  pollingTitle: "Sorğu ehtiyat rejimi aktivdir",
  clipThisSession: "Kliplər",
  clipTitle: "Bu efirin dərc olunmuş kliplərinə baxış",
  share: "Paylaşmaq",
  shareTitle: "Efir və dəvət mənbəli paylaşma keçidini köçürmək",
  aiBadgeFallback: "AI virtual aparıcı efirdə",
  replay: "Yazını izləmək",
  liveBag: "Efir səbəti",

  minorNotice:
    "Yetkinlərin şikayətçiliksiz izləməsi üçün yetkinlərsizlər efiri mühafizəçi ilə birlikdə izləməlidirlər. Yetkinlərsizlərə mükafat vermək və ya böyük xərclər etmək qadağandır. Söhbətdə telefon nömrəsi, şəxsiyyət vəsiqəsi nömrəsi kimi şəxsi məlumatları paylaşmayın.",

  engineLip: "CarpAI MCP əsaslı · dodaqlar canlı səslə sinxronlaşdırılır",
  engineVideo: "CarpAI MCP əsaslı · AI aparıcının təkrarlanan videosu · səs və altyazılar sinxron",
  engineStatic: "CarpAI MCP əsaslı · statik avatar, səslə şərhi və sinxron altyazılar",

  viewsPeak: "{views} baxış · maksimum {peak}",

  cueTagTALK: "Şərh",
  cueTagPRODUCT_CARD: "Məhsul",
  cueTagCOUPON: "Kupon",
  explainingProduct: "İndi {id} təqdim olunur",
  ttsListenTitle: "Cari CUE mətnini səslə oxu",
  ttsPlaying: "Oxnunur",
  ttsListen: "Qulaq asmaq",

  avatarSection: "Aparıcı avatarını seçmək",
  avatarGroupPhoto: "Real şəkillər",
  avatarGroupRobot: "AI robotları",
  avatarAiGenerated: "AI yaratdı",
  avatarStoreAsset: "Mağaza materialı",
  avatarStaticBadge: "Statik",
  avatarSideProfileTitle: "{name} (yan profil, statik göstəriş)",

  badgeExplaining: "Efirdə",
  badgeInCart: "Səbətdə",
  statClicks: "Tıklama {n}",
  statOrders: "Sifariş {n}",
  statQuotaLeft: "Kvota qaldı {n}",
  addToCart: "Səbətə əlavə et",
  refreshCue: "CUE yenilə",

  cartMark: "SƏBƏT",
  cartTitle: "Efir səbəti · yalnız efirə məxsus {n} təklif",
  cartItemMeta: "{id} · tıklama {n}",

  scriptTitle: "Efir ssenarisi (CUE siyahısı)",
  mockNotice:
    "Prototip rejimi: söhbət cavabları yerli MOCK agenti dərhal yaradır, sifariş simulyasiya olunur. OFBiz xidməti qoşulduqda sual-cavabı CarpAI MCP təşkil edir, qiyməti və qalığı real vaxtda soruşur (T10 planı); sifariş atributiyası T8/T17-də nəzərdə tutulub.",

  chatTitle: "Efir söhbəti",
  voiceOnTitle: "AI səslə oxutmasını söndür",
  voiceOffTitle: "AI səslə oxutmasını aç (yerli TTS)",
  voiceOnLabel: "AI səsi açıqdır",
  voiceOffLabel: "AI səsi bağlıdır",
  messageCount: "{n} mesaj",
  chatEmpty: "Hələ mesaj yoxdur — Xiao C-dən qiymət, qalıq və ya çatdırılma barədə soruşun",
  roleHost: "Aparıcı",
  roleViewer: "Tamashaçı",
  readReplyTitle: "Bu cavabı səslə oxu",
  sending: "Göndərilir…",
  sendFailed: "Göndərmə uğursuz oldu",
  inputPlaceholder: "AI aparıcından soruşun…",
  inputEndedPlaceholder: "Efir başa çatdı",
  send: "Göndər",
  couponFallback: "Efir kuponu {code} verildi",

  languageSwitchLabel: "Efir dili",
  languageAuto: "Avtomatik",

  addedToBag: "Efir səbətinə əlavə edildi: {name}",
  shareCopied: "Paylaşma keçidi köçürüldü (efir və dəvət mənbəli)",
  copySharePrompt: "Paylaşma keçidini köçürmək",

  bagDialogLabel: "Efir alış səbəti",
  close: "Bağlamaq",
  closeDrawer: "Paneli bağlamaq",
  bagTitle: "Efir alış səbəti",
  orderSuccessTitle: "Prototip sifariş verildi",
  orderNoLabel: "Sifariş №",
  attributionCarried: "Efir atributiyası əlavə edildi:",
  mockOrderNote:
    "MOCK prototipi: real sifariş və ödəniş yaratmır. Real rejimdə Medusa səbəti yenidən istifadə olunur, ödənişdən sonra OFBiz OrderAttribute yazılır.",
  realOrderNote: "Atributiya efir səbəti ilə rəsmiləşdirəndə sifarişə yazılır.",
  continueShopping: "Efirə qayıtmaq",
  bagEmptyTitle: "Səbətiniz boşdur",
  bagEmptyHint: "Aşağıdakı efir səbətindən yalnız efirə məxsus məhsulları seçin",
  goPick: "Təkliflərə baxış",
  decreaseQty: "Miqtarı azalt",
  increaseQty: "Miqtarı artı",
  remove: "Sil",
  totalDemo: "Cəmi (demo qiymətləri)",
  addingToCart: "Səbətə əlavə olunur…",
  checkoutCount: "Rəsmiləşdirmə ({n})",
  mockNoPayment: "MOCK prototipi real ödəniş aparmır",
  realCheckoutNote:
    "Məhsullar cari səbətə əlavə olunur və rəsmiləşdirmə açılır; atributiya sifarişlə birlikdə yazılır",

  status_LS_SCHEDULED: "Planlaşdırılıb",
  status_LS_LIVE: "EFİRDƏ",
  status_LS_ENDED: "Başa çatdı",
  status_LS_CANCELLED: "Ləğv edildi",
  status_LR_SETUP: "Hazırlıq",
  status_LR_READY: "Hazır",
  status_LR_LIVE: "EFİRDƏ",
  status_LR_DISABLED: "Söndürülüb",
  unknownStatus: "Naməlum",

  aiBadge: "AI aparıcı",
  aiBadgeTitle: "Bu efiri süni intellekt virtual aparıcısı aparır",

  priceQuote: "Qiymət sorğusu",
}
