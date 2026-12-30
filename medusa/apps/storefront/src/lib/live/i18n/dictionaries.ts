/**
 * 直播域 zh-CN/en-US 文案字典（阶段 1 零依赖 i18n）。
 * 仅覆盖直播间 [sessionId] 页面；/live 广场页与其它商城页面暂不纳入本切片。
 * 插值语法：{name}，由 translate() 统一替换。
 */
import { DEFAULT_LIVE_LOCALE, type LiveLocale } from "./locale"
import { viDict } from "./locales/vi-VN"
import { thDict } from "./locales/th-TH"
import { kmDict } from "./locales/km-KH"
import { loDict } from "./locales/lo-LA"
import { deDict } from "./locales/de-DE"
import { myDict } from "./locales/my-MM"
import { arDict } from "./locales/ar"
import { swDict } from "./locales/sw"
import { kkDict } from "./locales/kk"
import { kyDict } from "./locales/ky"
import { tgDict } from "./locales/tg"
import { tkDict } from "./locales/tk"
import { uzDict } from "./locales/uz"
import { azDict } from "./locales/az"
import { mnDict } from "./locales/mn"
import { hyDict } from "./locales/hy"
import { faDict } from "./locales/fa"

const enDict = {
  // 顶部房间条
  plaza: "Plaza",
  online: "{n} online",
  connecting: "Connecting…",
  sseConnectedTitle: "SSE real-time connection",
  pollingTitle: "Polling fallback active",
  clipThisSession: "Clips",
  clipTitle: "View published clips of this session",
  share: "Share",
  shareTitle: "Copy share link with session and invite source",
  aiBadgeFallback: "AI virtual host live",
  replay: "Watch replay",
  liveBag: "Live bag",

  // 未成年人/隐私提示
  minorNotice:
    "Minors should watch with a guardian. Tipping or large spending by minors is prohibited. Please do not share personal sensitive information such as phone numbers or ID numbers in chat.",

  // 舞台引擎说明
  engineLip: "Powered by CarpAI MCP · lip sync driven by live speech",
  engineVideo: "Powered by CarpAI MCP · looping AI host video · synced voice and subtitles",
  engineStatic: "Powered by CarpAI MCP · static avatar with synced voice narration and subtitles",

  // 舞台角标
  viewsPeak: "{views} views · peak {peak}",

  // 字幕条
  cueTagTALK: "Talk",
  cueTagPRODUCT_CARD: "Product",
  cueTagCOUPON: "Coupon",
  explainingProduct: "Now presenting {id}",
  ttsListenTitle: "Read the current cue aloud",
  ttsPlaying: "Playing",
  ttsListen: "Listen",

  // 主播形象选择区
  avatarSection: "Host avatar selection",
  avatarGroupPhoto: "Photo avatars",
  avatarGroupRobot: "AI robots",
  avatarAiGenerated: "AI-generated",
  avatarStoreAsset: "Store asset",
  avatarStaticBadge: "Static",
  avatarSideProfileTitle: "{name} (side-profile asset, static display)",

  // 商品卡
  badgeExplaining: "On air",
  badgeInCart: "In cart",
  statClicks: "Clicks {n}",
  statOrders: "Orders {n}",
  statQuotaLeft: "Quota left {n}",
  addToCart: "Add to cart",
  refreshCue: "Refresh cue",

  // 小黄车
  cartMark: "CART",
  cartTitle: "Live cart · {n} live-only deals",
  cartItemMeta: "{id} · {n} clicks",

  // 讲解脚本
  scriptTitle: "Run-of-show (CUE playlist)",
  mockNotice:
    "Prototype mode: chat replies are generated instantly by the local MOCK agent and checkout is simulated. With the OFBiz service connected, Q&A is orchestrated by CarpAI MCP with live price and stock queries (planned T10); order attribution is covered by T8/T17.",

  // 互动弹幕
  chatTitle: "Live chat",
  voiceOnTitle: "Turn off AI voice playback",
  voiceOffTitle: "Turn on AI voice playback (local TTS)",
  voiceOnLabel: "AI voice On",
  voiceOffLabel: "AI voice Off",
  messageCount: "{n} msgs",
  chatEmpty: "No messages yet — ask Xiao C about price, stock or shipping",
  roleHost: "Host",
  roleViewer: "Viewer",
  readReplyTitle: "Read this reply aloud",
  sending: "Sending…",
  sendFailed: "Failed to send",
  inputPlaceholder: "Ask the AI host… (Enter to send)",
  inputEndedPlaceholder: "Stream ended",
  send: "Send",
  couponFallback: "Live coupon {code} has been issued",

  // 语言切换器
  languageSwitchLabel: "Live language",
  languageAuto: "Auto",

  // Toast / 分享
  addedToBag: "Added to live bag: {name}",
  shareCopied: "Share link copied (with session and invite source)",
  copySharePrompt: "Copy share link",

  // 直播袋抽屉
  bagDialogLabel: "Live shopping bag",
  close: "Close",
  closeDrawer: "Close drawer",
  bagTitle: "Live shopping bag",
  orderSuccessTitle: "Mock order placed",
  orderNoLabel: "Order No.",
  attributionCarried: "Live attribution attached:",
  mockOrderNote:
    "MOCK prototype: no real order or payment is created. In live mode the Medusa cart is reused and OFBiz OrderAttribute is written back after checkout.",
  realOrderNote: "Attribution will be written to the order through the live cart checkout.",
  continueShopping: "Back to live",
  bagEmptyTitle: "Your bag is empty",
  bagEmptyHint: "Pick live-only products from the live cart below",
  goPick: "Browse deals",
  decreaseQty: "Decrease quantity",
  increaseQty: "Increase quantity",
  remove: "Remove",
  totalDemo: "Total (demo prices)",
  addingToCart: "Adding to cart…",
  checkoutCount: "Checkout ({n})",
  mockNoPayment: "The MOCK prototype does not initiate real payment",
  realCheckoutNote:
    "Items are added to the existing cart and checkout opens; attribution is written with the order",

  // 状态徽章
  status_LS_SCHEDULED: "Scheduled",
  status_LS_LIVE: "LIVE",
  status_LS_ENDED: "Ended",
  status_LS_CANCELLED: "Cancelled",
  status_LR_SETUP: "Setup",
  status_LR_READY: "Ready",
  status_LR_LIVE: "LIVE",
  status_LR_DISABLED: "Disabled",
  unknownStatus: "Unknown",

  // AI 标识
  aiBadge: "AI Host",
  aiBadgeTitle: "This session is presented by an artificial-intelligence virtual host",

  // 价格
  priceQuote: "Quote",
} as const

export type LiveI18nKey = keyof typeof enDict

const zhDict: Record<LiveI18nKey, string> = {
  plaza: "广场",
  online: "{n} 在线",
  connecting: "实时连接中",
  sseConnectedTitle: "SSE 实时连接",
  pollingTitle: "轮询兜底中",
  clipThisSession: "本场切片",
  clipTitle: "查看本场已发布切片",
  share: "分享",
  shareTitle: "复制带直播间与邀请来源的分享链接",
  aiBadgeFallback: "AI 虚拟主播讲解中",
  replay: "观看回放",
  liveBag: "直播袋",

  minorNotice:
    "未成年人请在监护人陪同下观看，本直播间禁止未成年人打赏或大额消费；请勿在弹幕中透露手机号、身份证号等个人敏感信息。",

  engineLip: "CarpAI MCP 驱动 · 口型随讲解语音实时驱动",
  engineVideo: "CarpAI MCP 驱动 · AI 主播视频循环 · 语音字幕实时同步",
  engineStatic: "CarpAI MCP 驱动 · 静态形象，语音讲解与字幕实时同步",

  viewsPeak: "{views} 观看 · 峰值 {peak}",

  cueTagTALK: "讲解",
  cueTagPRODUCT_CARD: "商品卡",
  cueTagCOUPON: "发券",
  explainingProduct: "正在讲解 {id}",
  ttsListenTitle: "用本地 TTS 朗读当前讲解词",
  ttsPlaying: "播放中",
  ttsListen: "听讲解",

  avatarSection: "主播形象选择",
  avatarGroupPhoto: "真人照片",
  avatarGroupRobot: "虚拟机器人",
  avatarAiGenerated: "AI 生成",
  avatarStoreAsset: "店铺素材",
  avatarStaticBadge: "静态",
  avatarSideProfileTitle: "{name}（侧脸素材，静态展示）",

  badgeExplaining: "讲解中",
  badgeInCart: "小黄车",
  statClicks: "点击 {n}",
  statOrders: "成交 {n}",
  statQuotaLeft: "配额剩余 {n}",
  addToCart: "加入购物车",
  refreshCue: "刷新讲解",

  cartMark: "车",
  cartTitle: "小黄车 · {n} 件直播专享品",
  cartItemMeta: "{id} · 点击 {n}",

  scriptTitle: "讲解脚本（CUE 编排）",
  mockNotice:
    "原型模式：弹幕由本地 MOCK 机器人即时应答，下单为模拟闭环；接入 OFBiz 真实服务后，问答由 CarpAI MCP 编排并实时查询价格库存（计划 T10），交易归因见 T8/T17。",

  chatTitle: "互动弹幕",
  voiceOnTitle: "关闭 AI 语音播报",
  voiceOffTitle: "开启 AI 语音播报（本地 TTS）",
  voiceOnLabel: "AI 语音 开",
  voiceOffLabel: "AI 语音 关",
  messageCount: "{n} 条",
  chatEmpty: "还没有弹幕，来问小C 商品价格 / 库存 / 发货吧",
  roleHost: "主播",
  roleViewer: "观众",
  readReplyTitle: "朗读这条回复",
  sending: "发送中…",
  sendFailed: "发送失败",
  inputPlaceholder: "向 AI 主播提问…（Enter 发送）",
  inputEndedPlaceholder: "直播已结束",
  send: "发送",
  couponFallback: "直播间优惠券 {code} 已发放",

  languageSwitchLabel: "直播语言",
  languageAuto: "自动",

  addedToBag: "已加入直播袋：{name}",
  shareCopied: "分享链接已复制（含直播间与邀请来源）",
  copySharePrompt: "复制分享链接",

  bagDialogLabel: "直播购物袋",
  close: "关闭",
  closeDrawer: "关闭抽屉",
  bagTitle: "直播购物袋",
  orderSuccessTitle: "原型下单成功",
  orderNoLabel: "订单号",
  attributionCarried: "已携带直播归因：",
  mockOrderNote:
    "当前为 MOCK 原型：未产生真实订单与支付；真实模式下会复用 Medusa 购物车并在下单后回写 OFBiz OrderAttribute。",
  realOrderNote: "归因将随真实购物车结算写入订单。",
  continueShopping: "继续逛直播",
  bagEmptyTitle: "购物袋还是空的",
  bagEmptyHint: "在下方小黄车选择直播间专享商品",
  goPick: "去选品",
  decreaseQty: "减少数量",
  increaseQty: "增加数量",
  remove: "移除",
  totalDemo: "合计（演示价）",
  addingToCart: "正在加入购物车…",
  checkoutCount: "去结算（{n} 件）",
  mockNoPayment: "MOCK 原型不会发起真实支付",
  realCheckoutNote: "将加入现有购物车并跳转结算，归因随单写入",

  status_LS_SCHEDULED: "预告中",
  status_LS_LIVE: "直播中",
  status_LS_ENDED: "已结束",
  status_LS_CANCELLED: "已取消",
  status_LR_SETUP: "筹备中",
  status_LR_READY: "待开播",
  status_LR_LIVE: "直播中",
  status_LR_DISABLED: "已停用",
  unknownStatus: "未知状态",

  aiBadge: "AI 虚拟主播",
  aiBadgeTitle: "该直播间由人工智能虚拟主播提供讲解",

  priceQuote: "询价",
}

// 法语（fr-FR）机器初翻，工业术语待母语/业务审核（方案 §13/§14 质量门禁）
const frDict: Record<LiveI18nKey, string> = {
  plaza: "Plaza",
  online: "{n} en ligne",
  connecting: "Connexion…",
  sseConnectedTitle: "Connexion temps réel SSE",
  pollingTitle: "Repli sur l'interrogation périodique",
  clipThisSession: "Clips",
  clipTitle: "Voir les clips publiés de cette session",
  share: "Partager",
  shareTitle: "Copier le lien de partage avec session et source d'invitation",
  aiBadgeFallback: "Hôte virtuel IA en direct",
  replay: "Voir le replay",
  liveBag: "Panier live",

  minorNotice:
    "Les mineurs doivent regarder accompagnés d'un tuteur. Les pourboires et dépenses importantes par des mineurs sont interdits. Veuillez ne pas divulguer dans le chat de données sensibles telles que numéro de téléphone ou numéro de carte d'identité.",

  engineLip: "Propulsé par CarpAI MCP · synchronisation labiale pilotée par la voix en direct",
  engineVideo: "Propulsé par CarpAI MCP · vidéo en boucle de l'hôte IA · voix et sous-titres synchronisés",
  engineStatic: "Propulsé par CarpAI MCP · avatar statique, narration vocale et sous-titres synchronisés",

  viewsPeak: "{views} vues · pic {peak}",

  cueTagTALK: "Présentation",
  cueTagPRODUCT_CARD: "Produit",
  cueTagCOUPON: "Coupon",
  explainingProduct: "Présentation de {id}",
  ttsListenTitle: "Lire à haute voix le texte du cue actuel",
  ttsPlaying: "Lecture",
  ttsListen: "Écouter",

  avatarSection: "Sélection de l'avatar de l'hôte",
  avatarGroupPhoto: "Photos",
  avatarGroupRobot: "Robots IA",
  avatarAiGenerated: "Généré par IA",
  avatarStoreAsset: "Visuel boutique",
  avatarStaticBadge: "Statique",
  avatarSideProfileTitle: "{name} (visuel de profil latéral, affichage statique)",

  badgeExplaining: "En présentation",
  badgeInCart: "Au panier",
  statClicks: "Clics {n}",
  statOrders: "Commandes {n}",
  statQuotaLeft: "Quota restant {n}",
  addToCart: "Ajouter au panier",
  refreshCue: "Actualiser le cue",

  cartMark: "PAN",
  cartTitle: "Panier live · {n} offres exclusives du direct",
  cartItemMeta: "{id} · {n} clics",

  scriptTitle: "Conduite du direct (playlist CUE)",
  mockNotice:
    "Mode prototype : les réponses du chat sont générées instantanément par l'agent MOCK local et la commande est simulée. Une fois le service OFBiz connecté, les questions/réponses sont orchestrées par CarpAI MCP avec requête de prix et stock en temps réel (T10 prévu) ; l'attribution de commande est couverte par T8/T17.",

  chatTitle: "Chat en direct",
  voiceOnTitle: "Désactiver la lecture vocale IA",
  voiceOffTitle: "Activer la lecture vocale IA (TTS local)",
  voiceOnLabel: "Voix IA activée",
  voiceOffLabel: "Voix IA coupée",
  messageCount: "{n} msg",
  chatEmpty: "Aucun message pour l'instant — demandez à Xiao C le prix, le stock ou la livraison",
  roleHost: "Hôte",
  roleViewer: "Spectateur",
  readReplyTitle: "Lire cette réponse à haute voix",
  sending: "Envoi…",
  sendFailed: "Échec de l'envoi",
  inputPlaceholder: "Demandez à l'hôte IA… (Entrée pour envoyer)",
  inputEndedPlaceholder: "Direct terminé",
  send: "Envoyer",
  couponFallback: "Coupon live {code} émis",

  languageSwitchLabel: "Langue du direct",
  languageAuto: "Auto",

  addedToBag: "Ajouté au panier live : {name}",
  shareCopied: "Lien de partage copié (avec session et source d'invitation)",
  copySharePrompt: "Copier le lien de partage",

  bagDialogLabel: "Panier d'achat live",
  close: "Fermer",
  closeDrawer: "Fermer le panneau",
  bagTitle: "Panier d'achat live",
  orderSuccessTitle: "Commande de prototype passée",
  orderNoLabel: "N° de commande",
  attributionCarried: "Attribution live jointe :",
  mockOrderNote:
    "Prototype MOCK : aucune commande ni aucun paiement réels ne sont créés. En mode réel, le panier Medusa est réutilisé et l'OrderAttribute OFBiz est écrit après le paiement.",
  realOrderNote: "L'attribution sera écrite sur la commande via le paiement du panier live.",
  continueShopping: "Retour au direct",
  bagEmptyTitle: "Votre panier est vide",
  bagEmptyHint: "Choisissez des produits exclusifs dans le panier live ci-dessous",
  goPick: "Parcourir les offres",
  decreaseQty: "Diminuer la quantité",
  increaseQty: "Augmenter la quantité",
  remove: "Retirer",
  totalDemo: "Total (prix de démonstration)",
  addingToCart: "Ajout au panier…",
  checkoutCount: "Payer ({n})",
  mockNoPayment: "Le prototype MOCK ne déclenche aucun paiement réel",
  realCheckoutNote:
    "Les articles sont ajoutés au panier existant et le paiement s'ouvre ; l'attribution est écrite avec la commande",

  status_LS_SCHEDULED: "Programmé",
  status_LS_LIVE: "EN DIRECT",
  status_LS_ENDED: "Terminé",
  status_LS_CANCELLED: "Annulé",
  status_LR_SETUP: "Préparation",
  status_LR_READY: "Prêt",
  status_LR_LIVE: "EN DIRECT",
  status_LR_DISABLED: "Désactivé",
  unknownStatus: "Inconnu",

  aiBadge: "Hôte IA",
  aiBadgeTitle: "Cette session est présentée par un hôte virtuel à intelligence artificielle",

  priceQuote: "Sur devis",
}

// 俄语（ru-RU）机器初翻，工业术语待母语/业务审核（方案 §13/§14 质量门禁）
const ruDict: Record<LiveI18nKey, string> = {
  plaza: "Площадка",
  online: "{n} в сети",
  connecting: "Подключение…",
  sseConnectedTitle: "SSE-соединение в реальном времени",
  pollingTitle: "Резервный опрос активен",
  clipThisSession: "Клипы",
  clipTitle: "Смотреть опубликованные клипы этой сессии",
  share: "Поделиться",
  shareTitle: "Скопировать ссылку с сессией и источником приглашения",
  aiBadgeFallback: "Ведущий ИИ в эфире",
  replay: "Смотреть запись",
  liveBag: "Корзина эфира",

  minorNotice:
    "Несовершеннолетним рекомендуется смотреть эфир вместе с опекуном. Чаевые и крупные траты несовершеннолетних запрещены. Не сообщайте в чате персональные данные: номер телефона, удостоверение личности и т. п.",

  engineLip: "На движке CarpAI MCP · губы синхронизируются с речью в реальном времени",
  engineVideo: "На движке CarpAI MCP · зацикленное видео ведущего ИИ · речь и субтитры синхронизированы",
  engineStatic: "На движке CarpAI MCP · статичный аватар, речевое сопровождение и синхронные субтитры",

  viewsPeak: "{views} просмотров · пик {peak}",

  cueTagTALK: "Рассказ",
  cueTagPRODUCT_CARD: "Товар",
  cueTagCOUPON: "Купон",
  explainingProduct: "Сейчас показываем {id}",
  ttsListenTitle: "Озвучить текущий текст реплики",
  ttsPlaying: "Воспроизведение",
  ttsListen: "Слушать",

  avatarSection: "Выбор аватара ведущего",
  avatarGroupPhoto: "Фото",
  avatarGroupRobot: "ИИ-роботы",
  avatarAiGenerated: "Создано ИИ",
  avatarStoreAsset: "Материал магазина",
  avatarStaticBadge: "Статичный",
  avatarSideProfileTitle: "{name} (боковой профиль, статичный показ)",

  badgeExplaining: "В эфире",
  badgeInCart: "В корзине",
  statClicks: "Клики {n}",
  statOrders: "Заказы {n}",
  statQuotaLeft: "Остаток квоты {n}",
  addToCart: "В корзину",
  refreshCue: "Обновить реплику",

  cartMark: "КОР",
  cartTitle: "Корзина эфира · {n} товаров по спеццене",
  cartItemMeta: "{id} · кликов {n}",

  scriptTitle: "Сценарий эфира (список CUE)",
  mockNotice:
    "Режим прототипа: сообщения в чате мгновенно обрабатываются локальным MOCK-агентом, заказ имитируется. После подключения сервиса OFBiz вопросы и ответы организует CarpAI MCP с реальными запросами цены и остатков (план T10); атрибуция заказа покрывается задачами T8/T17.",

  chatTitle: "Чат эфира",
  voiceOnTitle: "Выключить голосовое озвучивание ИИ",
  voiceOffTitle: "Включить голосовое озвучивание ИИ (локальный TTS)",
  voiceOnLabel: "Голос ИИ вкл",
  voiceOffLabel: "Голос ИИ выкл",
  messageCount: "{n} сообщ.",
  chatEmpty: "Сообщений пока нет — спросите Сяо C о цене, остатках или доставке",
  roleHost: "Ведущий",
  roleViewer: "Зритель",
  readReplyTitle: "Озвучить этот ответ",
  sending: "Отправка…",
  sendFailed: "Не удалось отправить",
  inputPlaceholder: "Спросите ведущего ИИ… (Enter для отправки)",
  inputEndedPlaceholder: "Эфир завершён",
  send: "Отправить",
  couponFallback: "Купон эфира {code} выдан",

  languageSwitchLabel: "Язык эфира",
  languageAuto: "Авто",

  addedToBag: "Добавлено в корзину эфира: {name}",
  shareCopied: "Ссылка скопирована (с сессией и источником приглашения)",
  copySharePrompt: "Скопировать ссылку",

  bagDialogLabel: "Корзина покупок эфира",
  close: "Закрыть",
  closeDrawer: "Закрыть панель",
  bagTitle: "Корзина покупок эфира",
  orderSuccessTitle: "Заказ прототипа создан",
  orderNoLabel: "№ заказа",
  attributionCarried: "Атрибуция эфира приложена:",
  mockOrderNote:
    "MOCK-прототип: реальный заказ и оплата не создаются. В боевом режиме переиспользуется корзина Medusa, а после оплаты записывается OFBiz OrderAttribute.",
  realOrderNote: "Атрибуция будет записана в заказ при оформлении через корзину эфира.",
  continueShopping: "Вернуться в эфир",
  bagEmptyTitle: "Корзина пуста",
  bagEmptyHint: "Выберите товары по спецценам в корзине эфира ниже",
  goPick: "К товарам",
  decreaseQty: "Уменьшить количество",
  increaseQty: "Увеличить количество",
  remove: "Удалить",
  totalDemo: "Итого (демо-цены)",
  addingToCart: "Добавление в корзину…",
  checkoutCount: "Оформить ({n})",
  mockNoPayment: "MOCK-прототип не выполняет реальных платежей",
  realCheckoutNote:
    "Товары добавляются в текущую корзину и открывается оформление; атрибуция записывается вместе с заказом",

  status_LS_SCHEDULED: "Запланирован",
  status_LS_LIVE: "В ЭФИРЕ",
  status_LS_ENDED: "Завершён",
  status_LS_CANCELLED: "Отменён",
  status_LR_SETUP: "Подготовка",
  status_LR_READY: "Готов",
  status_LR_LIVE: "В ЭФИРЕ",
  status_LR_DISABLED: "Отключён",
  unknownStatus: "Неизвестно",

  aiBadge: "ИИ-ведущий",
  aiBadgeTitle: "Эта сессия проводится виртуальным ведущим на искусственном интеллекте",

  priceQuote: "По запросу",
}

const dictionaries: Record<LiveLocale, Record<LiveI18nKey, string>> = {
  "zh-CN": zhDict,
  "en-US": enDict as unknown as Record<LiveI18nKey, string>,
  "fr-FR": frDict,
  "ru-RU": ruDict,
  "vi-VN": viDict,
  "th-TH": thDict,
  "km-KH": kmDict,
  "lo-LA": loDict,
  "de-DE": deDict,
  "my-MM": myDict,
  ar: arDict,
  sw: swDict,
  kk: kkDict,
  ky: kyDict,
  tg: tgDict,
  tk: tkDict,
  uz: uzDict,
  az: azDict,
  mn: mnDict,
  hy: hyDict,
  fa: faDict,
}

export type TranslateVars = Record<string, string | number>

/** 翻译并替换 {name} 插值；缺 key 时回退 key 本身，保证 UI 不白屏。 */
export function translate(
  locale: LiveLocale,
  key: LiveI18nKey | string,
  vars?: TranslateVars
): string {
  const dict = dictionaries[locale] ?? dictionaries[DEFAULT_LIVE_LOCALE]
  const template = dict[key as LiveI18nKey] ?? dictionaries[DEFAULT_LIVE_LOCALE][key as LiveI18nKey] ?? key
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  )
}
