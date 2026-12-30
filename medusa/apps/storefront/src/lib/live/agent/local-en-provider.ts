import "server-only"
import { localizedProductName } from "../i18n/content"

/**
 * 英语本地确定性应答 Provider（阶段 1 切片，仅 mock/离线演示）。
 *
 * 设计取舍：阶段 1 不改 OFBiz carpaiLiveRobotReply 契约，真实模式的英语问答
 * （live_guide_reply(locale) + 翻译管线）属于阶段 2；mock 模式下若仍走中文
 * 本地 RAG，英语观众会收到中文回复，语言跟随闭环无法演示。因此这里提供与
 * local-rag-provider 同层级的轻量英文规则应答，数据全部取自本轮 state
 * （商品价格/库存、券 actionPayload），不臆造库存与价格。
 */
import type { LiveAgentInput, LiveAgentProviderResult } from "./types"

interface ProductLike {
  productId?: string
  productName?: string | null
  livePrice?: string | null
  originalPrice?: string | null
  currencyUomId?: string | null
  stockQuota?: number | null
  stockSold?: number | null
}

function money(value: string | number | null | undefined, currency = "CNY"): string {
  const n = typeof value === "string" ? Number(value) : value
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "quote on request"
  const code = currency === "CNY" ? "CNY" : currency
  return `${code} ${Number(n).toFixed(2)}`
}

/**
 * 仅按观众「提问中」出现的型号或品类关键词定位商品。
 * familyId 为该关键词族对应的默认商品 ID（CTN-001/STL-001/CBL-001）。
 * 教训：不能用商品名做无条件 haystack 匹配，否则每个品类都会因自身商品名恒命中，
 * 使多品类路由退化为永远返回列表第一个商品。
 */
function findProduct(
  input: LiveAgentInput,
  keywords: string[],
  familyId: string
): ProductLike | null {
  const q = input.question.toLowerCase()
  const products = (input.state.products ?? []) as ProductLike[]
  // 1) 提问中显式给出完整型号（如 STL-001）时，以型号为准（最高优先级）
  const explicit = products.find((p) => p.productId && q.includes(p.productId.toLowerCase()))
  if (explicit) return explicit
  // 2) 提问中出现该品类族关键词：返回族商品；state 缺失时返回 null 走通用话术
  if (keywords.some((k) => q.includes(k.toLowerCase()))) {
    return products.find((p) => p.productId === familyId) ?? null
  }
  return null
}

function findCoupon(input: LiveAgentInput): { code?: string; threshold?: number; discount?: number } | null {
  const cue = input.state.cues?.find((c) => c.cueType === "COUPON" && c.actionPayload)
  if (!cue?.actionPayload) return null
  try {
    const payload = JSON.parse(cue.actionPayload) as {
      couponCode?: string
      thresholdAmount?: number
      discountAmount?: number
    }
    return {
      code: payload.couponCode,
      threshold: payload.thresholdAmount,
      discount: payload.discountAmount,
    }
  } catch {
    return null
  }
}

function productBrief(p: ProductLike): string {
  // 运行时 state 里的商品名是中文种子权威值，英语兜底回复统一取 i18n 英文名，避免中英混排
  const name = localizedProductName(
    p as Parameters<typeof localizedProductName>[0],
    "en-US"
  ) || p.productId || "the product"
  const price = money(p.livePrice, p.currencyUomId ?? "CNY")
  const left =
    p.stockQuota != null
      ? Math.max(0, Number(p.stockQuota) - Number(p.stockSold ?? 0))
      : null
  return `${name} is currently live at ${price}${left != null ? `, with ${left} units of quota remaining` : ""}`
}

/**
 * 生成英文确定性回复（不含 AI 披露后缀；由 agent/index 统一追加）。
 */
export function localEnglishReply(input: LiveAgentInput): LiveAgentProviderResult {
  const q = input.question.toLowerCase()

  // 关键词同时覆盖英/中/法/俄/越/泰/柬/老/德/缅/阿：非英语观众的自由提问按决策走英语应答，
  // 但意图与商品识别必须听懂各语种原词，避免全部掉进通用兜底。
  const carton = findProduct(input, [
    "ctn", "carton", "corrugated", "box", "flute", "纸箱",
    "boîte", "boite", "emballage", "cannelure",
    "картон", "короб", "гофр", "упаков",
    // vi / th / km / lo 品类词
    "thùng", "carton sóng", "hộp", "giấy",
    "กล่อง", "ลูกฟูก", "กระดาษ",
    "ប្រអប់", "ក្រដាស",
    "ກ່ອງ", "ກະດາດ", "ລູກຟູກ",
    // de 品类词（Karton/Wellpappe/Faltkarton/Schachtel/Verpackung/Welle）
    "karton", "wellpappe", "wellkarton", "faltkarton", "schachtel", "verpackung", "welle",
    // my 品类词（ကတ်ထူပုံး/လှိုင်းကတ်ထူ/ပုံး/ထုပ်ပိုး/လှိုင်း）
    "ကတ်ထူပုံး", "လှိုင်းကတ်ထူ", "ပုံး", "ထုပ်ပိုး", "လှိုင်း",
    // ar 品类词（كرتون/صندوق/مموج/ورق مقوى/تغليف/تموج）
    "كرتون", "صندوق", "مموج", "ورق مقوى", "تغليف", "تموج",
    // sw 品类词（katoni/masanduku/boksi/papiri）
    "katoni", "masanduku", "sanduku", "boksi", "papiri",
    // 中亚五语品类词（西里尔 kk/ky/tg + 拉丁 tk/uz）
    "қорап", "гофр", "қаптама", "куту", "таңгак", "қуттӣ", "мавҷ", "бастабандӣ",
    "gutu", "gasly", "gaplama", "quti", "gofr", "qadoqlash",
    // 第九轮品类词（az 拉丁 / mn 西里尔 / hy 亚美尼亚 / fa 波斯）
    "karton qutusu", "corrugated", "qutu", "гофрлан картон", "картон",
    "կարտոնե արկղ", "գոֆր", "carton package", "جعبه", "کارتن", "مقوا",
  ], "CTN-001")
  const steel = findProduct(input, [
    "stl", "steel", "plate", "sheet", "coil", "钢板",
    "tôle", "tole", "acier", "plaque",
    "сталь", "стальной", "лист",
    "thép", "tấm",
    "เหล็ก", "แผ่น",
    "ដែក", "បន្ទះ",
    "ເຫຼັກ", "ແຜ່ນ",
    // de 品类词（Stahl/Stahlblech/Blech/warmgewalzt）
    "stahl", "stahlblech", "blech", "warmgewalzt",
    // my 品类词（သံမဏိ/သံမဏိပြား/သံပြား/ပူလိပ်/ပြား）
    "သံမဏိ", "သံမဏိပြား", "သံပြား", "ပူလိပ်", "ပြား",
    // ar 品类词（حديد/فولاذ/صاج/لوح صلب/مدرفل）
    "حديد", "فولاذ", "صاج", "لوح صلب", "مدرفل",
    // sw 品类词（chuma/plate/steelei/bati）
    "chuma", "plate", "steelei", "bati",
    // 中亚五语品类词
    "болат", "табақ", "илемделген", "барак", "прокат", "пӯлод", "варақа",
    "polat", "list", "togalanan", "po‘lat", "prokat",
    // 第九轮品类词
    "polat lövhə", "qara metal", "ганз", "پولاد", "فولاد", "ورق",
  ], "STL-001")
  const cable = findProduct(input, [
    "cbl", "cable", "wire", "copper", "电缆",
    "câble", "fil", "cuivre",
    "кабель", "провод", "медн",
    "cáp", "dây điện", "đồng",
    "สายเคเบิล", "สายไฟ", "ทองแดง",
    "ខ្សែកាប", "ខ្សែភ្លើង", "ទង់ដែង",
    "ສາຍເຄເບິນ", "ສາຍໄຟ", "ທອງແດງ",
    // de 品类词（Kabel/Kupfer/Leitung/Draht）
    "kabel", "kupfer", "leitung", "draht",
    // my 品类词（ကေဘယ်/ကြိုး/ကြေးနီ/ဝါယာ）
    "ကေဘယ်", "ကြိုး", "ကြေးနီ", "ဝါယာ",
    // ar 品类词（كابل/كبل/سلك/نحاس）
    "كابل", "كبل", "سلك", "نحاس",
    // sw 品类词（kebo/waya/coppa/shaba）
    "kebo", "waya", "coppa", "shaba",
    // 中亚五语品类词
    "кабель", "сым", "мыс", "зым", "жез", "кабел", "сим", "мис",
    "kabel", "sim", "mis",
    // 第九轮品类词
    "kabel", "naqil", "кабель", "зэс", "կաբել", "سیم",
  ], "CBL-001")
  const product = carton ?? steel ?? cable ?? null
  const productId = product?.productId ?? (carton ? "CTN-001" : steel ? "STL-001" : cable ? "CBL-001" : null)

  // 问候（英/法/俄/越/泰/柬/老/德/缅/阿/斯瓦希里/中亚五语）
  // 注意：JS \b 对西里尔/泰/高棉/老挝/缅甸/阿拉伯字母按非单词字符处理，故用非锚定子串匹配
  if (/(^|[^a-z])(hi|hello|hey|bonjour|salut|bonsoir|привет|здравствуй|здравствуйте|добрый|xin chào|chào|สวัสดี|សួស្តី|ສະບາຍດີ|hallo|guten tag|guten morgen|guten abend|moin|servus|မင်္ဂလာပါ|ဟယ်လို|مرحبا|مرحبًا|السلام عليكم|أهلا|اهلا|habari|jambo|halo|mambo|shikamoo|сәлем|саламатсыз|қайырлы күн|салам|саламатсызбы|жакшы күн|салом|хуш омадед|hoş geldiňiz|assalomu alaykum|salom|xush kelibsiz|salam|salam azərbaycan|şad olun|šum širde|sdoyotis|բարև|բարի օր|سلام|درود)/.test(q)) {
    return {
      text:
        "Hello! Welcome to the CarpAI industrial supplies live room. You can ask me about carton specs and MOQ, steel plate thickness and mill certificates, or cable pricing and shipping.",
      productId: null,
    }
  }

  // 券/优惠（英/法/俄/中/越/泰/柬/老/德/缅/阿/斯瓦希里/中亚五语/第九轮）
  if (/(coupon|discount|promo|voucher|deal|offer|券|优惠|remise|réduction|reduction|купон|скидк|промокод|акци|mã giảm giá|khuyến mãi|ส่วนลด|คูปอง|โปรโมชัน|គូប៉ុង|បញ្ចុះតម្លៃ|ສ່ວນຫຼຸດ|ຄູປອງ|gutschein|rabatt|aktionscode|sonderangebot|aktion|ကူပွန်|လျှော့စျေး|ပရိုမို|ဘောက်ချာ|قسيمة|كوبون|خصم|تخفيض|عرض ترويجي|vocha|punguzo|kupon|ofaa|matoleo|жеңілдік|арзандатуу|тахфиф|arzanladyş|chegirma|endirim|хөнгөлөлт|զեղչ|تخفیف|کوپن)/.test(q)) {
    const coupon = findCoupon(input)
    if (coupon?.threshold != null && coupon.discount != null) {
      return {
        text: `A live-only coupon is available now: ${money(coupon.discount)} off orders over ${money(coupon.threshold)}.${coupon.code ? ` Use code ${coupon.code} or tap the coupon pack on screen.` : " Tap the coupon pack on screen to claim it."} The discount is applied automatically at checkout.`,
        productId: null,
      }
    }
    return {
      text:
        "We release limited-time live coupons during the stream. Tap the coupon pack in the player when it appears, and the discount will be applied automatically at checkout.",
      productId: null,
    }
  }

  // 发货/库存/到货（英/法/俄/中/越/泰/柬/老/德/缅/阿/斯瓦希里/中亚五语/第九轮）
  if (/(ship|delivery|dispatch|arrive|lead ?time|stock|available|inventory|when can|发货|库存|livraison|expédi|expedi|délai|delai|disponible|доставк|отправ|склад|наличи|срок|giao hàng|vận chuyển|tồn kho|จัดส่ง|ขนส่ง|สต็อก|ដឹកជញ្ជូន|ស្តុក|ຈັດສົ່ງ|ຂົນສົ່ງ|ສະຕັອກ|versand|lieferung|liefern|lieferzeit|lager|verfügbar|verfuegbar|bestand|vorrätig|vorratig|ပို့ဆောင်|ပို့နိုင်|သယ်ယူ|စတော့|ရရှိနိုင်|ပစ္စည်းလက်ကျန်|ရောက်ရှိ|شحن|توصيل|تسليم|مخزون|متوفر|متاح|إرسال|ارسال|usafirishaji|usafiri|kuwasilisha|hisa|maghala|poa inapatikana|wapi|bidi|жеткізу|жіберу|қор|қолжетімді|жеткирүү|жөнөтүү|кампалык|inalchkana|интиқол|фиристодан|захира|мавҷуд|елтилген|угатылды|eltmek|ugratmak|ammarda|barmy|yetkazib berish|jo‘natish|omborda|mavjud|çatdırılma|göndərmə|хүргэлт|илгээх|առաքում|ارسال|حمل و نقل)/.test(q)) {
    if (steel || /steel|plate|stl|钢板|tôle|tole|acier|сталь|стальной|лист|thép|เหล็ก|ដែក|ເຫຼັກ|stahl|blech|သံမဏိ|သံပြား|ပူလိပ်|حديد|فولاذ|صاج|chuma|steelei|bati|болат|табақ|пӯлод|варақа|polat|po‘lat|polat|ganiz|պողպատ|پولاد|فولاد|ورق فولادی/.test(q)) {
      return {
        text:
          "Regular thicknesses of STL-001 Q235B steel plate are in stock and ship with the Shagang mill test certificate. Orders confirmed before 15:00 are typically dispatched within 48 hours; the exact transit time is confirmed on the work order.",
        productId: "STL-001",
      }
    }
    if (cable || /cable|wire|cbl|电缆|câble|cable électrique|кабель|провод|cáp|สายเคเบิล|ខ្សែកាប|ສາຍເຄເບິນ|kabel|kupfer|ကေဘယ်|ကြိုး|ကြေးနီ|كابل|كبل|سلك|نحاس|kebo|waya|coppa|shaba|кабель|сым|кабел|мыс|мис|сым|kabel|зэс|կաբել|کابل|سیم/.test(q)) {
      return {
        text:
          "CBL-001 copper power cable is cut to length by the meter and regular specifications are in stock. Dispatch is usually arranged within 48 hours after order confirmation; bulk reels may need a short lead time, which we will confirm before payment.",
        productId: "CBL-001",
      }
    }
    if (carton || /carton|box|ctn|纸箱|boîte|boite|картон|короб|thùng|กล่อง|ប្រអប់|ກ່ອງ|karton|wellpappe|schachtel|ကတ်ထူပုံး|ပုံး|လှိုင်း|كرتون|صندوق|مموج|katoni|sanduku|boksi|papiri|қорап|куту|қуттӣ|гофр|gofr|gutu|quti|qutu|картон|carton|արկղ|کارتن|جعبه|مقوا/.test(q)) {
      return {
        text:
          "CTN-001 corrugated cartons are in stock in A/B flute options. Standard sizes ship within 48 hours; custom printing or special dimensions are produced to order — please share dimensions and quantity for a lead-time quote.",
        productId: "CTN-001",
      }
    }
    return {
      text:
        "Most live-room items in standard specifications are in stock and dispatched within 48 hours after confirmation. Share the product ID and quantity you need, and I can check availability and the estimated delivery window for you.",
      productId: null,
    }
  }

  // 起订量/MOQ/定制（英/法/俄/中/越/泰/柬/老/德/缅/阿/斯瓦希里/中亚五语/第九轮）
  if (/(moq|minimum|order quantity|bulk|wholesale|custom|print|logo|flute|dimension|起订|定制|印刷|quantité|commande minimum|gros|personnalis|impression|dimension|минимальн|опт|парти|печать|индивидуальн|размер|số lượng tối thiểu|đơn lớn|in ấn|ขั้นต่ำ|สั่งซื้อล็อต|พิมพ์โลโก้|បរិមាណអប្បបរមា|ការបញ្ជាទិញធំ|បោះពុម្ព|ຂັ້ນຕ່ຳ|ສັ່ງຊື້ລັອດ|ພິມໂລໂກ້|mindestbestellmenge|mindestmenge|großbestellung|grossbestellung|großhandel|grosshandel|staffelpreis|großmenge|grossmenge|individuell|bedruck|wellenprofil|abmessung|stückzahl|အနည်းဆုံးမှာယူမှု|အနည်းဆုံးအရေအတွက်|အစုလိုက်မှာယူ|လက်ကား|စိတ်ကြိုက်|ပုံနှိပ်|လိုဂို|الحد الأدنى للطلب|حد أدنى|كمية الطلب|طلب كبير|جملة|طباعة|شعار|مخصص|kiasi cha chini|maagizo|forodha|kukubalika|chapa|ukubwa|kilomita|wingi|jumla|binafasi|kubuni|ең төменгі|көлемді тапсырыс|логотип басу|өлшем|эң аз|жаппай буйрутма|өлчөм|ҳадди ақал|оммавӣ|чопи логотип|андоза|iň az sargyt|köp mukdarly|logo çapyň|ölçeg|eng kam buyurtma|ommaviy buyurtma|logotip bosish|o‘lcham|miqdar|захиалгын тоо|քանակ|مقدار|حداقل سفارش|طرح|چاپ)/.test(q)) {
    if (carton) {
      return {
        text:
          "For CTN-001 RSC cartons, single pieces are available for samples; the live-only bulk price applies from 1,000 pieces. A-flute and B-flute are optional, and custom dimensions or flexo printing can be ordered with a confirmed drawing. Tell me the length, width, height and quantity for an exact quote.",
        productId: "CTN-001",
      }
    }
    return {
      text:
        "MOQ varies by product: cartons support sample orders with bulk pricing from 1,000 pieces, steel plate is quoted by theoretical weight and supports batch price locking, and cable is sold by the meter. Send the product ID, specs and target quantity and I will confirm the MOQ and bulk price.",
      productId,
    }
  }

  // 价格/报价（英/法/俄/中/越/泰/柬/老/德/缅/阿/斯瓦希里/中亚五语/第九轮）
  if (/(price|cost|how much|quote|rate|pricing|多少钱|价格|报价|prix|coût|cout|combien|devis|tarif|цена|цену|стоимост|сколько|расценк|прайс|giá|báo giá|bao nhiêu tiền|ราคา|เท่าไหร่|ใบเสนอราคา|តម្លៃ|សម្រង់តម្លៃ|ລາຄາ|ເທົ່າໃດ|ໃບສະເໜີລາຄາ|preis|kosten|wie viel|wieviel|kostenvoranschlag|tarif|ဈေးနှုန်း|စျေးနှုန်း|ဘယ်လောက်|ကိုးကားချက်|ဈေး|ကုန်ကျစရိတ်|سعر|السعر|كم سعر|بكم|تسعيرة|عرض سعر|تكلفة|bei|gharima|salio|ngapi|kiasi|dhamana|tohara|bei gani|kwa bei|wapi bei|баға|құны|қанша тұрады|баа|нарк|канча|нарх|қандо|bahasy|qancha|narxi|qanday narxda|qiymət|үнэ|գին|قیمت|چند در|به چه قیمت)/.test(q)) {
    if (product) {
      return {
        text: `${productBrief(product)}. Tap the live cart link for details, or tell me the quantity and delivery city for a landed quote.`,
        productId: product.productId ?? productId,
      }
    }
    return {
      text:
        "Live prices are shown on the pinned product card and in the live cart. Tell me the product ID (for example CTN-001, STL-001 or CBL-001) and quantity, and I will quote unit price, bulk discount and estimated shipping.",
      productId: null,
    }
  }

  // 规格/参数（兜底到具体商品）
  if (carton) {
    return {
      text:
        "CTN-001 is an RSC standard slotted corrugated carton with A/B flute options, stable stacking and bursting strength, suitable for e-commerce and industrial parts packing. Share your required dimensions and weight, and I can recommend the flute and board grammage.",
      productId: "CTN-001",
    }
  }
  if (steel) {
    return {
      text:
        "STL-001 is Q235B hot-rolled steel plate, 2–12 mm thick, supplied with the Shagang mill test certificate and quoted by theoretical weight. Tell me thickness, width, length and tonnage for a batch quote.",
      productId: "STL-001",
    }
  }
  if (cable) {
    return {
      text:
        "CBL-001 is a national-standard copper-core power cable sold by the meter. Tell me the model, cross-section and total length; I can confirm ampacity, price and reel packing.",
      productId: "CBL-001",
    }
  }

  // 通用兜底（确定性，不伪造数据）
  return {
    text:
      "Thanks for your question. I can help with live prices, MOQ, specifications, stock and shipping for CTN-001 cartons, STL-001 steel plate and CBL-001 cable. Please send the product ID and your requirement (specs, quantity, destination), or ask about today's coupon.",
    productId: null,
  }
}
