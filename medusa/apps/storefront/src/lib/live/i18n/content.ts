/**
 * 直播演示内容的前端多语映射（阶段 1 切片 + fr/ru 市场扩展）。
 *
 * 阶段 1 不改 OFBiz/Medusa 契约：cueText/productName/历史弹幕仍是中文权威数据，
 * 这里仅按稳定 ID（scriptCueId/productId/liveMessageId）提供外语演示译文，
 * 命中则按当前 locale 展示，未命中回退原文。
 * en-US 为母语审核口径；fr-FR/ru-RU 为机器初翻，待业务/母语审核（方案 §14）；
 * de-DE 为机器初翻加人工术语核对，仍待德语母语/工业品业务审核（方案 §16）；
 * my-MM 为机器初翻，缅甸文术语/shaping/分词待母语与业务审核（方案 §17）；
 * ar 为机器初翻，阿拉伯语术语/数字格式/RTL 镜像待母语与业务审核（方案 §18）；
 * sw 为机器初翻，斯瓦希里语（东非/坦桑尼亚）术语待母语与工业品业务审核（方案 §19）；
 * kk/ky/tg/tk/uz 为机器初翻，中亚五国工业术语与文字体系适配待母语与业务审核（方案 §20）；
 * az/mn/hy/fa 为机器初翻，第九轮小语种术语、fa 波斯数字/RTL 镜像待母语与业务审核（方案 §21）。
 * 阶段 2 契约化后，译文改由 CarpaiLiveCueI18n / 商品多语字段 / 翻译服务下发，
 * 本文件可作为离线 mock 语料保留。
 */
import type { LiveCue, LiveMessage, LiveProduct } from "../types"
import type { LiveLocale } from "./locale"
import {
  SEA_CUE_TEXT,
  SEA_MESSAGE_TEXT,
  SEA_PRODUCT_NAME_TEXT,
} from "./content-sea"
import {
  MY_CUE_TEXT,
  MY_MESSAGE_TEXT,
  MY_PRODUCT_NAME_TEXT,
} from "./content-my"
import {
  AR_CUE_TEXT,
  AR_MESSAGE_TEXT,
  AR_PRODUCT_NAME_TEXT,
} from "./content-ar"
import {
  SW_CUE_TEXT,
  SW_MESSAGE_TEXT,
  SW_PRODUCT_NAME_TEXT,
} from "./content-sw"
import {
  CA_CUE_TEXT,
  CA_MESSAGE_TEXT,
  CA_PRODUCT_NAME_TEXT,
} from "./content-ca"
import {
  R4_CUE_TEXT,
  R4_MESSAGE_TEXT,
  R4_PRODUCT_NAME_TEXT,
} from "./content-r4"

type TextMap = Record<string, string>

/** LIVE-SES-9001 演示场次 4 条 CUE 的外语讲解词（工业术语参考方案附录 B） */
const CUE_TEXT: Partial<Record<LiveLocale, TextMap>> = {
  "en-US": {
    "LIVE-CUE-9001":
      "Welcome to the CarpAI industrial supplies live room. I'm your AI host Xiao C. Today's sessions cover corrugated cartons, cables and steel plates. Order during the stream for live-only prices, and grab limited-time instant coupons.",
    "LIVE-CUE-9002":
      "First up, CTN-001 RSC slotted corrugated cartons, with A-flute or B-flute options and reliable stacking and bursting strength. Today's live price is CNY 2.35 each; 1,200 units are in stock. That's link No.1 in the live cart.",
    "LIVE-CUE-9003":
      "Next, STL-001 Q235B hot-rolled steel plate, thickness from 2 to 12 mm. Shagang material with mill test certificate, theoretical-weight quote CNY 3.95 per kg. Lock the price on bulk orders; ask us directly through link No.2 in the live cart.",
    "LIVE-CUE-9004":
      "A live-only coupon is dropping now: CNY 200 off orders over CNY 5,000, valid for this session only. Tap the coupon pack on screen to claim it — the discount is applied automatically at checkout.",
  },
  "fr-FR": {
    "LIVE-CUE-9001":
      "Bienvenue dans la salle de diffusion CarpAI de fournitures industrielles. Je suis votre hôte IA Xiao C. Aujourd'hui : cartons ondulés, câbles et tôles d'acier. Commandez pendant le direct pour des prix exclusifs et saisissez nos coupons à durée limitée.",
    "LIVE-CUE-9002":
      "Premier produit : les cartons à fentes standard CTN-001 en carton ondulé, avec cannelure A ou B et une résistance d'empilage et d'éclatement fiable. Prix du direct : 2,35 CNY pièce ; 1 200 unités en stock. C'est le lien n°1 dans le panier du direct.",
    "LIVE-CUE-9003":
      "Ensuite, la tôle d'acier laminée à chaud Q235B STL-001, épaisseur de 2 à 12 mm. Matériau Shagang avec certificat d'usine, prix au poids théorique 3,95 CNY par kg. Verrouillez le prix des lots ; contactez-nous via le lien n°2 du panier du direct.",
    "LIVE-CUE-9004":
      "Un coupon exclusif au direct arrive maintenant : 200 CNY de remise dès 5 000 CNY d'achat, valable uniquement pour cette session. Touchez le pack de coupons à l'écran pour le réclamer ; la remise est appliquée automatiquement au paiement.",
  },
  "ru-RU": {
    "LIVE-CUE-9001":
      "Добро пожаловать в прямой эфир CarpAI промышленных товаров. Я — виртуальный ведущий Сяо C. Сегодня в программе гофрокороба, кабель и стальной лист. Заказывайте во время эфира по специальным ценам и забирайте ограниченные купоны.",
    "LIVE-CUE-9002":
      "Первый товар: CTN-001 — стандартный четырёхклапанный гофрокороб, профили A/B, надёжная прочность при штабелировании и разрыве. Цена эфира — 2,35 юаня за штуку; на складе 1200 единиц. Это ссылка №1 в корзине прямого эфира.",
    "LIVE-CUE-9003":
      "Далее — горячекатаный стальной лист STL-001 Q235B, толщина от 2 до 12 мм. Материал Shagang с заводским сертификатом, цена по теоретическому весу — 3,95 юаня/кг. Фиксируйте цену на оптовые партии через ссылку №2 в корзине эфира.",
    "LIVE-CUE-9004":
      "Сейчас появится купон только для эфира: скидка 200 юаней при заказе от 5000 юаней, действует только в этой сессии. Нажмите на пакет купонов на экране, чтобы получить его; скидка применится автоматически при оформлении.",
  },
  "de-DE": {
    "LIVE-CUE-9001":
      "Willkommen im Live-Raum für Industriebedarf von CarpAI. Ich bin dein KI-Host Xiao C. In der heutigen Sendung geht es um Wellpappkartons, Kabel und Stahlbleche. Bestelle während des Streams für Live-exklusive Preise und sichere dir zeitlich begrenzte Gutscheine.",
    "LIVE-CUE-9002":
      "Erstes Produkt: der standardgeschlitzte Wellpappkarton CTN-001 mit A- oder B-Welle, zuverlässiger Stapelfestigkeit und Berstfestigkeit. Der heutige Live-Preis beträgt 2,35 CNY pro Stück; 1.200 Stück sind auf Lager. Das ist Link Nr. 1 im Live-Warenkorb.",
    "LIVE-CUE-9003":
      "Weiter mit dem warmgewalzten Stahlblech Q235B STL-001, Dicke 2 bis 12 mm. Shagang-Material mit Werkszeugnis, Preis nach theoretischem Gewicht 3,95 CNY/kg. Preisabsicherung für Großbestellungen; frag uns direkt über Link Nr. 2 im Live-Warenkorb.",
    "LIVE-CUE-9004":
      "Ein Live-exklusiver Gutschein startet jetzt: 200 CNY Rabatt ab einem Bestellwert von 5.000 CNY, nur für diese Sitzung gültig. Tippe auf das Gutscheinpaket auf dem Bildschirm, um ihn einzulösen — der Rabatt wird an der Kasse automatisch abgezogen.",
  },
  ...SEA_CUE_TEXT,
  ...MY_CUE_TEXT,
  ...AR_CUE_TEXT,
  ...SW_CUE_TEXT,
  ...CA_CUE_TEXT,
  ...R4_CUE_TEXT,
}

/** 演示商品外语名（与中文种子 CTN/STL/CBL 对应） */
const PRODUCT_NAME_TEXT: Partial<Record<LiveLocale, TextMap>> = {
  "en-US": {
    "CTN-001": "CTN-001 RSC Corrugated Carton (A/B Flute Optional)",
    "STL-001": "STL-001 Q235B Hot-Rolled Steel Plate (2–12 mm)",
    "CBL-001": "CBL-001 National-Standard Copper Power Cable (per meter)",
  },
  "fr-FR": {
    "CTN-001": "Carton ondulé à fentes CTN-001 (cannelure A/B au choix)",
    "STL-001": "Tôle d'acier laminée à chaud Q235B STL-001 (2–12 mm)",
    "CBL-001": "Câble électrique en cuivre conforme CBL-001 (au mètre)",
  },
  "ru-RU": {
    "CTN-001": "Гофрокороб CTN-001 четырёхклапанный (профиль A/B на выбор)",
    "STL-001": "Горячекатаный стальной лист STL-001 Q235B (2–12 мм)",
    "CBL-001": "Медный силовой кабель национального стандарта CBL-001 (за метр)",
  },
  "de-DE": {
    "CTN-001": "CTN-001 Standard-Wellpappkarton mit Schlitz (A/B-Welle wählbar)",
    "STL-001": "STL-001 Warmgewalztes Stahlblech Q235B (2–12 mm)",
    "CBL-001": "CBL-001 Kupfer-Starkstromkabel nach Nationalstandard (meterweise)",
  },
  ...SEA_PRODUCT_NAME_TEXT,
  ...MY_PRODUCT_NAME_TEXT,
  ...AR_PRODUCT_NAME_TEXT,
  ...SW_PRODUCT_NAME_TEXT,
  ...CA_PRODUCT_NAME_TEXT,
  ...R4_PRODUCT_NAME_TEXT,
}

/** 演示场次历史弹幕（含两条合规 AI 回复与系统券消息）的外语译文 */
const MESSAGE_TEXT: Partial<Record<LiveLocale, TextMap>> = {
  "en-US": {
    "LIVE-MSG-9001": "What is the MOQ for CTN-001?",
    "LIVE-MSG-9002":
      "Hi! CTN-001 is available from a single unit. Bulk orders of 1,000 pieces or more qualify for the live-only price of CNY 2.35 per piece. For custom flute profiles or printing, leave a note at checkout or contact customer service. (AI-generated reply)",
    "LIVE-MSG-9003": "Can STL-001 ship today?",
    "LIVE-MSG-9004":
      "Regular thicknesses of STL-001 are in stock and ship with the Shagang mill test certificate. Orders confirmed before 15:00 are typically dispatched within 48 hours; the exact transit time is confirmed on the work order. (AI-generated reply)",
    "LIVE-MSG-9005": "Live coupon: CNY 200 off orders over CNY 5,000 — claim now",
  },
  "fr-FR": {
    "LIVE-MSG-9001": "Quel est le MOQ pour CTN-001 ?",
    "LIVE-MSG-9002":
      "Bonjour ! CTN-001 est disponible à l'unité pour les échantillons ; le prix exclusif du direct de 2,35 CNY/pièce s'applique dès 1 000 pièces. Pour une cannelure personnalisée ou une impression, laissez une note au paiement ou contactez le service client. (Réponse générée par IA)",
    "LIVE-MSG-9003": "STL-001 peut-il être expédié aujourd'hui ?",
    "LIVE-MSG-9004":
      "Les épaisseurs courantes de STL-001 sont en stock et expédiées avec le certificat d'usine Shagang. Les commandes confirmées avant 15h sont généralement expédiées sous 48 h ; le délai de transit exact est confirmé sur l'ordre de travail. (Réponse générée par IA)",
    "LIVE-MSG-9005":
      "Coupon du direct : 200 CNY de remise dès 5 000 CNY d'achat — à saisir maintenant",
  },
  "ru-RU": {
    "LIVE-MSG-9001": "Какой минимальный заказ у CTN-001?",
    "LIVE-MSG-9002":
      "Здравствуйте! CTN-001 доступен поштучно для образцов; оптовая цена эфира 2,35 юаня/шт действует от 1000 штук. Для индивидуального профиля или печати оставьте комментарий при оформлении или свяжитесь с поддержкой. (Ответ создан ИИ)",
    "LIVE-MSG-9003": "Можно ли отправить STL-001 сегодня?",
    "LIVE-MSG-9004":
      "Ходовые толщины STL-001 есть на складе, отгрузка с заводским сертификатом Shagang. Заказы, подтверждённые до 15:00, обычно отправляются в течение 48 часов; точный срок доставки подтверждается в заказе на работу. (Ответ создан ИИ)",
    "LIVE-MSG-9005":
      "Купон эфира: скидка 200 юаней от заказа на 5000 юаней — получите сейчас",
  },
  "de-DE": {
    "LIVE-MSG-9001": "Wie hoch ist die Mindestbestellmenge für CTN-001?",
    "LIVE-MSG-9002":
      "Hallo! CTN-001 ist ab einem einzelnen Stück für Musterbestellungen erhältlich; Großbestellungen ab 1.000 Stück erhalten den Live-Preis von 2,35 CNY pro Stück. Für individuelle Wellenprofile oder Bedruckung hinterlasse beim Checkout eine Notiz oder kontaktiere den Kundendienst. (KI-generierte Antwort)",
    "LIVE-MSG-9003": "Kann STL-001 heute versendet werden?",
    "LIVE-MSG-9004":
      "Die gängigen Dicken von STL-001 sind auf Lager und werden zusammen mit dem Shagang-Werkszeugnis versendet. Bestellungen, die vor 15:00 Uhr bestätigt werden, werden in der Regel innerhalb von 48 Stunden versandt; die genaue Transportzeit wird auf dem Arbeitsauftrag bestätigt. (KI-generierte Antwort)",
    "LIVE-MSG-9005": "Live-Gutschein: 200 CNY Rabatt ab 5.000 CNY — jetzt einlösen",
  },
  ...SEA_MESSAGE_TEXT,
  ...MY_MESSAGE_TEXT,
  ...AR_MESSAGE_TEXT,
  ...SW_MESSAGE_TEXT,
  ...CA_MESSAGE_TEXT,
  ...R4_MESSAGE_TEXT,
}

function pick(map: Partial<Record<LiveLocale, TextMap>>, locale: LiveLocale, id?: string | null) {
  if (!id) return undefined
  return map[locale]?.[id]
}

export function localizedCueText(cue: LiveCue | null | undefined, locale: LiveLocale): string {
  if (!cue?.cueText) return ""
  return pick(CUE_TEXT, locale, cue.scriptCueId) ?? cue.cueText
}

export function localizedProductName(
  product: Pick<LiveProduct, "productId" | "productName"> | null | undefined,
  locale: LiveLocale
): string {
  if (!product) return ""
  const original = product.productName ?? product.productId
  return pick(PRODUCT_NAME_TEXT, locale, product.productId) ?? original
}

/**
 * 弹幕内容本地化。命中固定演示消息 ID 时整体替换（含 SYSTEM COUPON，
 * 因此调用方无需再对外语内容做 coupon JSON 解析）；未命中回退原始 content。
 */
export function localizedMessageContent(message: LiveMessage, locale: LiveLocale): string {
  return pick(MESSAGE_TEXT, locale, message.liveMessageId) ?? message.content
}
