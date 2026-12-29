import type { LiveI18nKey } from "../dictionaries"

/**
 * 德语（de-DE）字典 —— 2026-12-29 第四轮欧洲市场切片。
 * 覆盖德国/奥地利/瑞士德语区；机器初翻（含人工术语核对），
 * 工业品/直播术语仍待德语母语及业务审核（方案 §16 质量门禁）。
 * 型号（CTN-/STL-/CBL-）、牌号 Q235B、单位与 CNY 金额结构保持不译。
 */
export const deDict: Record<LiveI18nKey, string> = {
  plaza: "Marktplatz",
  online: "{n} online",
  connecting: "Verbindung wird hergestellt…",
  sseConnectedTitle: "SSE-Echtzeitverbindung",
  pollingTitle: "Polling-Ersatzmodus aktiv",
  clipThisSession: "Clips",
  clipTitle: "Veröffentlichte Clips dieser Sitzung ansehen",
  share: "Teilen",
  shareTitle: "Freigabelink mit Sitzung und Einladungsquelle kopieren",
  aiBadgeFallback: "KI-Virtual-Host live",
  replay: "Aufzeichnung ansehen",
  liveBag: "Live-Tasche",

  minorNotice:
    "Minderjährige sollten die Sendung gemeinsam mit einer erziehungsberechtigten Person ansehen. Trinkgelder und hohe Ausgaben durch Minderjährige sind untersagt. Bitte geben Sie im Chat keine sensiblen persönlichen Daten wie Telefonnummer oder Ausweisnummer bekannt.",

  engineLip: "Bereitgestellt von CarpAI MCP · Lippenbewegungen live durch die Sprachausgabe gesteuert",
  engineVideo: "Bereitgestellt von CarpAI MCP · Endlosvideo des KI-Hosts · Sprache und Untertitel synchron",
  engineStatic: "Bereitgestellt von CarpAI MCP · statischer Avatar mit synchroner Sprachmoderation und Untertiteln",

  viewsPeak: "{views} Aufrufe · Höchstwert {peak}",

  cueTagTALK: "Moderation",
  cueTagPRODUCT_CARD: "Produkt",
  cueTagCOUPON: "Gutschein",
  explainingProduct: "Gerade vorgestellt: {id}",
  ttsListenTitle: "Aktuellen CUE-Text laut vorlesen",
  ttsPlaying: "Wird abgespielt",
  ttsListen: "Anhören",

  avatarSection: "Host-Avatar auswählen",
  avatarGroupPhoto: "Foto-Avatare",
  avatarGroupRobot: "KI-Roboter",
  avatarAiGenerated: "KI-generiert",
  avatarStoreAsset: "Shop-Asset",
  avatarStaticBadge: "Statisch",
  avatarSideProfileTitle: "{name} (Seitenprofil-Asset, statische Anzeige)",

  badgeExplaining: "On Air",
  badgeInCart: "Im Warenkorb",
  statClicks: "Klicks {n}",
  statOrders: "Bestellungen {n}",
  statQuotaLeft: "Verbleibendes Kontingent {n}",
  addToCart: "In den Warenkorb",
  refreshCue: "CUE aktualisieren",

  cartMark: "KORB",
  cartTitle: "Live-Warenkorb · {n} Live-exklusive Angebote",
  cartItemMeta: "{id} · {n} Klicks",

  scriptTitle: "Ablaufplan (CUE-Playlist)",
  mockNotice:
    "Prototypmodus: Chat-Antworten werden sofort vom lokalen MOCK-Agenten erzeugt, der Checkout ist simuliert. Nach Anbindung des OFBiz-Dienstes werden Fragen und Antworten von CarpAI MCP orchestriert und live Preis und Bestand abgefragt (geplant T10); die Bestellattribution wird über T8/T17 abgedeckt.",

  chatTitle: "Live-Chat",
  voiceOnTitle: "KI-Sprachwiedergabe ausschalten",
  voiceOffTitle: "KI-Sprachwiedergabe einschalten (lokale TTS)",
  voiceOnLabel: "KI-Stimme An",
  voiceOffLabel: "KI-Stimme Aus",
  messageCount: "{n} Nachrichten",
  chatEmpty: "Noch keine Nachrichten — frag Xiao C nach Preis, Bestand oder Versand",
  roleHost: "Host",
  roleViewer: "Zuschauer",
  readReplyTitle: "Diese Antwort vorlesen",
  sending: "Wird gesendet…",
  sendFailed: "Senden fehlgeschlagen",
  inputPlaceholder: "Frag den KI-Host… (Eingabetaste zum Senden)",
  inputEndedPlaceholder: "Stream beendet",
  send: "Senden",
  couponFallback: "Live-Gutschein {code} wurde ausgegeben",

  languageSwitchLabel: "Live-Sprache",
  languageAuto: "Automatisch",

  addedToBag: "Zur Live-Tasche hinzugefügt: {name}",
  shareCopied: "Freigabelink kopiert (mit Sitzung und Einladungsquelle)",
  copySharePrompt: "Freigabelink kopieren",

  bagDialogLabel: "Live-Einkaufstasche",
  close: "Schließen",
  closeDrawer: "Bereich schließen",
  bagTitle: "Live-Einkaufstasche",
  orderSuccessTitle: "Mock-Bestellung aufgegeben",
  orderNoLabel: "Bestellnr.",
  attributionCarried: "Live-Attribution übertragen:",
  mockOrderNote:
    "MOCK-Prototyp: Es werden keine echte Bestellung und keine echte Zahlung erzeugt. Im Live-Modus wird der Medusa-Warenkorb wiederverwendet und nach dem Checkout ein OFBiz OrderAttribute zurückgeschrieben.",
  realOrderNote: "Die Attribution wird beim Checkout über den Live-Warenkorb in die Bestellung geschrieben.",
  continueShopping: "Zurück zum Live-Stream",
  bagEmptyTitle: "Deine Tasche ist leer",
  bagEmptyHint: "Wähle Live-exklusive Produkte aus dem Live-Warenkorb unten",
  goPick: "Angebote ansehen",
  decreaseQty: "Menge verringern",
  increaseQty: "Menge erhöhen",
  remove: "Entfernen",
  totalDemo: "Gesamt (Demo-Preise)",
  addingToCart: "Wird in den Warenkorb gelegt…",
  checkoutCount: "Zur Kasse ({n})",
  mockNoPayment: "Der MOCK-Prototyp löst keine echte Zahlung aus",
  realCheckoutNote:
    "Artikel werden in den bestehenden Warenkorb gelegt und der Checkout geöffnet; die Attribution wird mit der Bestellung geschrieben",

  status_LS_SCHEDULED: "Geplant",
  status_LS_LIVE: "LIVE",
  status_LS_ENDED: "Beendet",
  status_LS_CANCELLED: "Abgebrochen",
  status_LR_SETUP: "Vorbereitung",
  status_LR_READY: "Bereit",
  status_LR_LIVE: "LIVE",
  status_LR_DISABLED: "Deaktiviert",
  unknownStatus: "Unbekannt",

  aiBadge: "KI-Host",
  aiBadgeTitle: "Diese Sitzung wird von einem virtuellen Host mit künstlicher Intelligenz moderiert",

  priceQuote: "Preis auf Anfrage",
}
