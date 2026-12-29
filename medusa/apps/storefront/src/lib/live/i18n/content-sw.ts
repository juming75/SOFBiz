/**
 * 斯瓦希里语（sw，东非/坦桑尼亚/肯尼亚）演示内容译文 —— 2026-12-29 第七轮切片。
 * 与 content-sea.ts/content-my.ts/content-ar.ts 同构：按稳定 ID 提供 CUE/商品/历史弹幕译文。
 * 均为机器初翻，工业品术语与斯瓦希里语正式表达待母语/业务审核（方案 §19）。
 */
import type { LiveLocale } from "./locale"

type TextMap = Record<string, string>
type LocaleTextMap = Partial<Record<LiveLocale, TextMap>>

export const SW_CUE_TEXT: LocaleTextMap = {
  sw: {
    "LIVE-CUE-9001":
      "Karibuni kwenye ukumbi wa matangazo ya moja kwa moja wa bidhaa za viwandani wa CarpAI. Mimi ni mwenyeji pepe wa AI Xiao C. Katika kipindi cha leo tunatoa katoni za karatasi mabati, nyaya za umeme na mabati ya chuma. Agizeni wakati wa matangazo ili kupata bei za kipekee za moja kwa moja na vocha za muda limited.",
    "LIVE-CUE-9002":
      "Bidhaa ya kwanza: sanduku la CTN-001 la karatasi mabati la kawaida, lenye chaguo la wimbi A au B, na nguvu ya kutosha ya kushika na kulinda. Bei ya matangazo ya leo ni 2.35 CNY kwa kila kipande; hisa vipande 1,200 vinapatikana. Hii ni kiungo nambari 1 kwenye kikasha cha moja kwa moja.",
    "LIVE-CUE-9003":
      "Ifuatayo ni bati ya chuma ya Q235B STL-001 iliyovingirishwa moto, yenye unene kutoka 2 hadi 12 mm. Nyenzo ya Shagang yenye cheti cha kiwanda, na bei kwa uzani wa kinadharia 3.95 CNY kwa kg. Weka bei kwa maagizo ya wingi; naulizeni moja kwa moja kupitia kiungo nambari 2 kwenye kikasha.",
    "LIVE-CUE-9004":
      "Vocha ya kipekee ya moja kwa moja imetolewa sasa: punguzo la 200 CNY kwa maagizo yanayozidi 5,000 CNY, halali kwa kipindi hiki pekee. Bofya kifurushi cha vocha kwenye skrini ili kuichukua — punguzo litatumika kiotomatiki wakati wa malipo.",
  },
}

export const SW_PRODUCT_NAME_TEXT: LocaleTextMap = {
  sw: {
    "CTN-001": "Sanduku la karatasi mabati CTN-001 (chaguo la wimbi A/B)",
    "STL-001": "Bati la chuma lililovingirishwa moto Q235B STL-001 (2–12 mm)",
    "CBL-001": "Keble la umeme la shaba la kiwango cha kitaifa CBL-001 (linauzwa kwa mita)",
  },
}

export const SW_MESSAGE_TEXT: LocaleTextMap = {
  sw: {
    "LIVE-MSG-9001": "Kiasi cha chini kabisa (MOQ) cha CTN-001 ni kipi?",
    "LIVE-MSG-9002":
      "Karibu! CTN-001 inapatikana kwa kipande kimoja kwa sampuli; maagizo makubwa ya vipande 1,000 na zaidi hupata bei ya kipekee ya 2.35 CNY kwa kipande. Kwa wimbi maalum au uchapishaji wa nembo, acha maelezo wakati wa malipo au wasiliana na huduma ya wateja. (Jibu lililotengenezwa na akili bandia)",
    "LIVE-MSG-9003": "Je, STL-001 inaweza kusafirishwa leo?",
    "LIVE-MSG-9004":
      "Unene wa kawaida wa STL-001 unapatikana kwenye hisa na husafirishwa pamoja na cheti cha kiwanda cha Shagang. Maagizo yanayothibitishwa kabla ya saa 15:00 kwa kawaida husafirishwa ndani ya saa 48; muda halisi wa usafirishaji unathibitishwa kwenye agizo la kazi. (Jibu lililotengenezwa na akili bandia)",
    "LIVE-MSG-9005": "Vocha ya moja kwa moja: punguzo la 200 CNY kwa maagizo zaidi ya 5,000 CNY — ichukue sasa",
  },
}
