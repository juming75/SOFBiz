/**
 * 中亚五国语言（kk/ky/tg/tk/uz）演示内容译文 —— 2026-12-29 第八轮切片。
 * 按稳定 ID 提供 CUE/商品/历史弹幕译文；与 content-sw.ts 同构。
 * 文字体系按现网主力文字：kk/ky/tg 西里尔，tk/uz 拉丁。
 * 均为机器初翻，工业品术语与正式表达待母语/业务审核（方案 §20）。
 */
import type { LiveLocale } from "./locale"

type TextMap = Record<string, string>
type LocaleTextMap = Partial<Record<LiveLocale, TextMap>>

export const CA_CUE_TEXT: LocaleTextMap = {
  kk: {
    "LIVE-CUE-9001":
      "CarpAI өнеркәсіптік тауарларының тірі эфиріне қош келдіңіз. Мен сіздің ЖИ виртуалды жүргізушіңіз Xiao C. Бүгінгі эфирде гофрланған қораптар, кабельдер мен болат табақтар таныстырылады. Эфир кезінде тапсырыс беріп, тек эфирге арналған баға мен шектеулі купондарға ие болыңыз.",
    "LIVE-CUE-9002":
      "Бірінші тауар: A немесе B гофры бар, жинақтау мен сығуға төзімді CTN-001 гофрланған қорап. Бүгінгі эфир бағасы данасына 2.35 CNY; қорда 1,200 дана бар. Бұл эфир себетіндегі №1 сілтеме.",
    "LIVE-CUE-9003":
      "Келесісі — 2 мен 12 мм аралығындағы Shagang зауытының сертификатымен жеткізілетін Q235B STL-001 ыстықтай илемделген болат табақ. Теориялық салмағы бойынша бағасы 1 кг үшін 3.95 CNY. Көлемді тапсырысқа баға сұрап, эфир себетіндегі №2 сілтеме арқылы хабарласыңыз.",
    "LIVE-CUE-9004":
      "Тек эфирге арналған купон енді берілді: 5,000 CNY-ден асатын тапсырысқа 200 CNY жеңілдік, тек осы эфирде жарамды. Экрандағы купон пакетін басып алыңыз — жеңілдік төлем кезінде өздігінен қолданылады.",
  },
  ky: {
    "LIVE-CUE-9001":
      "CarpAI өнөр жай товарларынын тирүү эфирине кош келиңиз. Мен сиздин ЖИ виртуалдык алып баруучуңуз Xiao C. Бүгүнкү эфирде гофрланган кутулар, кабелдер жана болат барактар тааныштырылат. Эфир учурунда буйрутма берип, эфирге гана тиешелүү баа менен чектелген купондорго ээ болуңуз.",
    "LIVE-CUE-9002":
      "Биринчи товар: A же B гофры бар, тизүүгө жана кысууга туруштук берген CTN-001 гофрланган куту. Бүгүнкү эфир баасы даанасына 2.35 CNY; кампада 1,200 даана бар. Бул эфир себетиндеги №1 шилтеме.",
    "LIVE-CUE-9003":
      "Кийинкиси — 2ден 12 ммге чейинки калыңдыктагы Shagang заводдук күбөлүгү менен жеткирилген Q235B STL-001 ысык прокатталган болат барак. Теориялык салмагы боюнча баасы 1 кг үчүн 3.95 CNY. Жаппай буйрутмага баа сурап, эфир себетиндеги №2 шилтеме аркылуу кайрылыңыз.",
    "LIVE-CUE-9004":
      "Эфирге гана арналган купон азыр берилди: 5,000 CNY ашкан буйрутмага 200 CNY арзандатуу, ушул эфирде гана жарактуу. Экрандагы купон топтомун басып алыңыз — арзандатуу төлөөдө өзүнөн өзү колдонулат.",
  },
  tg: {
    "LIVE-CUE-9001":
      "Ба пахши молҳои саноатии CarpAI хуш омадед. Ман мизбони маҷозии ЗҲ-и шумо Xiao C мебошам. Дар пахши имрӯза қуттиҳои картони мавҷдор, кабелҳо ва варақаҳои пӯлодӣ муаррифӣ мешаванд. Ҳангоми пахш фармоиш диҳед, то ба нархҳои махсуси пахш ва купонҳои маҳдуд дастрас шавед.",
    "LIVE-CUE-9002":
      "Молҳои аввал: қуттии картони мавҷдори CTN-001 бо интихоби мавҷи A ё B, устувор бар зидди фишор ва осеб. Нархи пахши имрӯза барои ҳар дона 2.35 CNY; дар захира 1,200 дона мавҷуд аст. Ин пайванди №1 дар сабади пахш аст.",
    "LIVE-CUE-9003":
      "Баъдӣ варақаи пӯлодии Q235B STL-001 бо ғафсии аз 2 то 12 мм, бо шаҳодатномаи корхонаи Shagang. Нарх аз рӯи вазни назариявӣ барои 1 кг 3.95 CNY. Барои фармоиши оммавӣ нарх пурсед ва тавассути пайванди №2 дар сабади пахш муроҷиат кунед.",
    "LIVE-CUE-9004":
      "Купони махсуси пахш ҳоло дода шуд: барои фармоишҳои зиёда аз 5,000 CNY 200 CNY тахфиф, танҳо дар ин пахш эътибор дорад. Бастаи купонро дар экран пахш карда гиред — тахфиф ҳангоми пардохт худкор татбиқ мешавад.",
  },
  tk: {
    "LIVE-CUE-9001":
      "CarpAI senagat harytlarynyň ýaýlymyna hoş geldiňiz. Men siziň AI wirtual alyp baryjyňyz Xiao C. Şu günki ýaýlymda gasly karton gutular, kabeller we polat listler tanyşdyrylýar. Ýaýlym wagtynda sargyt edip, diňe ýaýlyma mahsus bahalara we çäkli kuponlara eýe boluň.",
    "LIVE-CUE-9002":
      "Birinji haryt: A ýa-da B gasly, üýşürmäge we basyşa çydamly CTN-001 gasly karton gutu. Şu günki ýaýlym bahasy bir düwmesi üçin 2.35 CNY; ammarda 1,200 düwme bar. Bu ýaýlym sebedindäki №1 baglanyşyk.",
    "LIVE-CUE-9003":
      "Indikisi — 2 bilen 12 mm aralygyndaky galyňlykda, Shagang zawod şahadatnamasy bilen ugradylýan Q235B STL-001 gyzgyn togalanan polat list. Nazary agram boýunça bahasy 1 kg üçin 3.95 CNY. Köp mukdarly sargyt üçin baha soraň we ýaýlym sebedindäki №2 baglanyşyk arkaly habarlaşyň.",
    "LIVE-CUE-9004":
      "Diňe ýaýlyma mahsus kupon indi berildi: 5,000 CNY-den ýokary sargytlara 200 CNY arzanladyş, diňe şu ýaýlymda ýaramly. Ekrandaky kupon bukjasyny basyp alyň — arzanladyş töleg wagtynda özüňden özi ulanylar.",
  },
  uz: {
    "LIVE-CUE-9001":
      "CarpAI sanoat mahsulotlarining jonli efiriga xush kelibsiz. Men sizning sunʼiy intellekt virtual boshlovchingiz Xiao C. Bugungi efirda gofrir qutilar, kabellar va po‘lat listlar tanishtiriladi. Efir davomida buyurtma berib, efirga xos narxlar va cheklangan kuponlarga ega bo‘ling.",
    "LIVE-CUE-9002":
      "Birinchi mahsulot: A yoki B gofri bilan, yig‘ish va bosishga chidamli CTN-001 gofrir quti. Bugungi efir narxi donasi uchun 2.35 CNY; omborda 1,200 dona mavjud. Bu efir savatidagi №1 havola.",
    "LIVE-CUE-9003":
      "Keyingisi — 2 dan 12 mm gacha qalinlikdagi, Shagang zavod sertifikati bilan yetkaziladigan Q235B STL-001 issiq prokatlangan po‘lat list. Nazariy vazn bo‘yicha narxi 1 kg uchun 3.95 CNY. Ommaviy buyurtma uchun narx so‘rang va efir savatidagi №2 havola orqali murojaat qiling.",
    "LIVE-CUE-9004":
      "Efirga xos kupon hozir berildi: 5,000 CNY dan ortiq buyurtmalarga 200 CNY chegirma, faqat shu efirda amal qiladi. Ekrandagi kupon paketini bosing va oling — chegirma to‘lovda avtomatik qo‘llanadi.",
  },
}

export const CA_PRODUCT_NAME_TEXT: LocaleTextMap = {
  kk: {
    "CTN-001": "CTN-001 гофрланған қорап (A/B гофр таңдауы)",
    "STL-001": "Q235B STL-001 ыстықтай илемделген болат табақ (2–12 мм)",
    "CBL-001": "CBL-001 мыстан жасалған қуат кабелі (метрмен сатылады)",
  },
  ky: {
    "CTN-001": "CTN-001 гофрланган куту (A/B гофр тандоосу)",
    "STL-001": "Q235B STL-001 ысык прокатталган болат барак (2–12 мм)",
    "CBL-001": "CBL-001 жез электр кабели (метр менен сатылат)",
  },
  tg: {
    "CTN-001": "Қуттии картони мавҷдори CTN-001 (интихоби мавҷи A/B)",
    "STL-001": "Варақаи пӯлодии Q235B STL-001 бо прокати гарм (2–12 мм)",
    "CBL-001": "Кабели барқии мисии CBL-001 (ба метр фурӯхта мешавад)",
  },
  tk: {
    "CTN-001": "CTN-001 gasly karton gutu (A/B gas saýlamasy)",
    "STL-001": "Q235B STL-001 gyzgyn togalanan polat list (2–12 mm)",
    "CBL-001": "CBL-001 mis elektr kabeli (metr boýunça satylýar)",
  },
  uz: {
    "CTN-001": "CTN-001 gofrir quti (A/B gofr tanlovi)",
    "STL-001": "Q235B STL-001 issiq prokatlangan po‘lat list (2–12 mm)",
    "CBL-001": "CBL-001 mis elektr kabeli (metrga sotiladi)",
  },
}

export const CA_MESSAGE_TEXT: LocaleTextMap = {
  kk: {
    "LIVE-MSG-9001": "CTN-001 үшін ең төменгі тапсырыс саны (MOQ) қанша?",
    "LIVE-MSG-9002":
      "Қош келдіңіз! CTN-001 үлгі ретінде бір данадан бастап алынады; 1,000 дана және одан көп көлемді тапсырысқа тек эфирге арналған данасына 2.35 CNY бағасы қолданылады. Арнайы гофр немесе логотип басып шығару үшін рәсімдеу кезінде ескертпе қалдырыңыз немесе тұтынушыларға қызмет көрсетуге хабарласыңыз. (Жауап ЖИ виртуалды жүргізушісімен жасалды)",
    "LIVE-MSG-9003": "STL-001-ді бүгін жіберуге бола ма?",
    "LIVE-MSG-9004":
      "STL-001-дің кәдімгі қалыңдықтары қорда бар және Shagang зауытының сертификатымен жіберіледі. Сағат 15:00-ге дейін расталған тапсырыстар әдетте 48 сағат ішінде жіберіледі; нақты жеткізу мерзімі жұмыс тапсырысында расталады. (Жауап ЖИ виртуалды жүргізушісімен жасалды)",
    "LIVE-MSG-9005": "Эфир купоны: 5,000 CNY асатын тапсырысқа 200 CNY жеңілдік — қазір алыңыз",
  },
  ky: {
    "LIVE-MSG-9001": "CTN-001 үчүн эң аз буйрутма саны (MOQ) канча?",
    "LIVE-MSG-9002":
      "Кош келиңиз! CTN-001 үлгү үчүн бир даанадан баштап алынат; 1,000 даана жана андан көп жаппай буйрутмага эфирге гана тиешелүү даанасына 2.35 CNY баасы колдонулат. Атайын гофр же логотип басып чыгаруу үчүн тариздөө учурунда эскертүү калтырыңыз же кардарларга кызмат көрсөтүүгө кайрылыңыз. (Жооп ЖИ виртуалдык алып баруучусу тарабынан түзүлдү)",
    "LIVE-MSG-9003": "STL-001ди бүгүн жөнөтсө болобу?",
    "LIVE-MSG-9004":
      "STL-001дин кадимки калыңдыктары кампада бар жана Shagang заводдук күбөлүгү менен жөнөтүлөт. Саат 15:00гө чейин ырасталган буйрутмалар адатта 48 саат ичинде жөнөтүлөт; так жеткирүү мөөнөтү жумуш буйрутмасында ырасталат. (Жооп ЖИ виртуалдык алып баруучусу тарабынан түзүлдү)",
    "LIVE-MSG-9005": "Эфир купону: 5,000 CNY ашкан буйрутмага 200 CNY арзандатуу — азыр алыңыз",
  },
  tg: {
    "LIVE-MSG-9001": "Миқдори ҳадди ақали фармоиш (MOQ) барои CTN-001 чанд аст?",
    "LIVE-MSG-9002":
      "Хуш омадед! CTN-001 барои намуна аз як дона оғоз мешавад; барои фармоишҳои оммавии 1,000 дона ва бештар нархи махсуси пахш барои ҳар дона 2.35 CNY татбиқ мешавад. Барои мавҷи махсус ё чопи логотип ҳангоми тартибдиҳӣ қайд гузоред ё ба хидматрасонии муштариён муроҷиат кунед. (Ҷавоб аз ҷониби мизбони маҷозии ЗҲ тавлид шуд)",
    "LIVE-MSG-9003": "Оё STL-001-ро имрӯз фиристода метавонем?",
    "LIVE-MSG-9004":
      "Ғафсииҳои муқаррарии STL-001 дар захира мавҷуданд ва бо шаҳодатномаи корхонаи Shagang фиристода мешаванд. Фармоишҳое, ки то соати 15:00 тасдиқ мешаванд, одатан дар давоми 48 соат фиристода мешаванд; мӯҳлати дақиқи интиқол дар фармоиши корӣ тасдиқ мешавад. (Ҷавоб аз ҷониби мизбони маҷозии ЗҲ тавлид шуд)",
    "LIVE-MSG-9005": "Купони пахш: барои фармоиши зиёда аз 5,000 CNY 200 CNY тахфиф — ҳоло гиред",
  },
  tk: {
    "LIVE-MSG-9001": "CTN-001 üçin iň az sargyt mukdary (MOQ) näçe?",
    "LIVE-MSG-9002":
      "Hoş geldiňiz! CTN-001 nusga üçin bir düwmeden başlap alynýar; 1,000 düwme we ondan köp köp mukdarly sargytlara diňe ýaýlyma mahsus bir düwmesi üçin 2.35 CNY bahasy ulanylýar. Aýratyn gas ýa-da logo çap etmek üçin resmileşdirme wagtynda bellik goýuň ýa-da müşderilere hyzmat bölümine ýüz tutuň. (Jogap AI wirtual alyp baryjy tarapyndan döredildi)",
    "LIVE-MSG-9003": "STL-001-i şu gün ugradyp bolarmy?",
    "LIVE-MSG-9004":
      "STL-001-iň adaty galyňlyklary ammarda bar we Shagang zawod şahadatnamasy bilen ugradylýar. Sagat 15:00-a çenli tassyklanan sargytlar adatça 48 sagadyň içinde ugradylýar; takyk eltýän wagty iş sargydynda tassyklanýar. (Jogap AI wirtual alyp baryjy tarapyndan döredildi)",
    "LIVE-MSG-9005": "Ýaýlym kupony: 5,000 CNY-den ýokary sargytlara 200 CNY arzanladyş — indi alyň",
  },
  uz: {
    "LIVE-MSG-9001": "CTN-001 uchun eng kam buyurtma miqdori (MOQ) qancha?",
    "LIVE-MSG-9002":
      "Xush kelibsiz! CTN-001 namuna uchun bir donadan boshlab olinadi; 1,000 dona va undan ko‘p ommaviy buyurtmalarga efirga xos donasi uchun 2.35 CNY narxi qo‘llanadi. Maxsus gofr yoki logotip bosish uchun rasmiylashtirishda izoh qoldiring yoki mijozlarga xizmat ko‘rsatishga murojaat qiling. (Javob sunʼiy intellekt virtual boshlovchisi tomonidan yaratilgan)",
    "LIVE-MSG-9003": "STL-001 ni bugun jo‘natib bo‘ladimi?",
    "LIVE-MSG-9004":
      "STL-001 ning odatiy qalinliklari omborda mavjud va Shagang zavod sertifikati bilan jo‘natiladi. Soat 15:00 gacha tasdiqlangan buyurtmalar odatda 48 soat ichida jo‘natiladi; aniq yetkazib berish muddati ish buyurtmasida tasdiqlanadi. (Javob sunʼiy intellekt virtual boshlovchisi tomonidan yaratilgan)",
    "LIVE-MSG-9005": "Efir kuponi: 5,000 CNY dan ortiq buyurtmalarga 200 CNY chegirma — hozir oling",
  },
}
