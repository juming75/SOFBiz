import type { LiveI18nKey } from "../dictionaries"

/**
 * 高棉语/柬埔寨语（km-KH）字典 —— 2026-12-28 东南亚扩展切片。
 * 机器初翻，工业品/直播术语待高棉语母语业务审核（方案 §15 质量门禁）。
 * 字体依赖 Windows/浏览器 Khmer 字形（Khmer UI / Leelawadee 等），CDP 截图目检。
 */
export const kmDict: Record<LiveI18nKey, string> = {
  plaza: "ផ្លាហ្សា",
  online: "{n} នាក់កំពុងមើល",
  connecting: "កំពុងភ្ជាប់…",
  sseConnectedTitle: "ការតភ្ជាប់ផ្ទាល់ SSE",
  pollingTitle: "កំពុងប្រើការសួរយកទិន្នន័យជំនួស",
  clipThisSession: "ឃ្លីប",
  clipTitle: "មើលឃ្លីបដែលបានផ្សាយរបស់សម័យនេះ",
  share: "ចែករំលែក",
  shareTitle: "ចម្លងតំណចែករំលែកដែលភ្ជាប់សម័យ និងប្រភពការអញ្ជើញ",
  aiBadgeFallback: "ពិធីករនិម្មិត AI កំពុងផ្សាយ",
  replay: "មើលឡើងវិញ",
  liveBag: "កន្ត្រកផ្សាយផ្ទាល់",

  minorNotice:
    "អ្នកមិនទាន់គ្រប់អាយុគួរមើលជាមួយអាណាព្យាបាល។ ហាមការផ្តល់ទិព្វ ឬការចំណាយច្រើនដោយអ្នកមិនទាន់គ្រប់អាយុ ហើយសូមកុំបញ្ចេញព័ត៌មានផ្ទាល់ខ្លួនរសើប ដូចជាលេខទូរសព្ទ ឬលេខអត្តសញ្ញាណប័ណ្ណនៅក្នុងជជែក។",

  engineLip: "ដំណើរការដោយ CarpAI MCP · ចលនាមាត់តាមសំឡេងនិទានផ្ទាល់",
  engineVideo: "ដំណើរការដោយ CarpAI MCP · វីដេអូពិធីករ AI ចាក់រង្វិល · សំឡេង និងចំណងជើងត្រូវគ្នា",
  engineStatic: "ដំណើរការដោយ CarpAI MCP · អាវ៉ាតាថេរជាមួយការនិទានជាសំឡេង និងចំណងជើងសមកាល",

  viewsPeak: "ចូលមើល {views} · កំពូល {peak}",

  cueTagTALK: "ការណែនាំ",
  cueTagPRODUCT_CARD: "ផលិតផល",
  cueTagCOUPON: "គូប៉ុង",
  explainingProduct: "កំពុងណែនាំ {id}",
  ttsListenTitle: "អានអត្ថបទគយបច្ចុប្បន្នឱ្យឮ",
  ttsPlaying: "កំពុងចាក់",
  ttsListen: "ស្តាប់",

  avatarSection: "ជ្រើសរើសអាវ៉ាតាពិធីករ",
  avatarGroupPhoto: "រូបថតពិត",
  avatarGroupRobot: "មនុស្សយន្ត AI",
  avatarAiGenerated: "បង្កើតដោយ AI",
  avatarStoreAsset: "សម្ភារៈហាង",
  avatarStaticBadge: "ថេរ",
  avatarSideProfileTitle: "{name} (រូបទម្រង់ចំហៀង បង្ហាញថេរ)",

  badgeExplaining: "កំពុងផ្សាយ",
  badgeInCart: "នៅក្នុងកន្ត្រក",
  statClicks: "ចុច {n}",
  statOrders: "ការបញ្ជាទិញ {n}",
  statQuotaLeft: "កូតានៅសល់ {n}",
  addToCart: "ដាក់ក្នុងកន្ត្រក",
  refreshCue: "ផ្ទុកគយឡើងវិញ",

  cartMark: "កន្ត្រក",
  cartTitle: "កន្ត្រកផ្ទាល់ · ទំនិញពិសេសសម្រាប់ការផ្សាយ {n}",
  cartItemMeta: "{id} · ចុច {n}",

  scriptTitle: "ស្គ្រីបផ្សាយផ្ទាល់ (បញ្ជី CUE)",
  mockNotice:
    "របៀបគំរូ៖ សារជជែកត្រូវបានឆ្លើយភ្លាមៗដោយភ្នាក់ងារ MOCK ក្នុងម៉ាស៊ីន ហើយការបញ្ជាទិញត្រូវបានក្លែងធ្វើ។ នៅពេលភ្ជាប់សេវា OFBiz សំណួរ-ចម្លើយត្រូវបានរៀបចំដោយ CarpAI MCP ជាមួយការសួរតម្លៃ និងស្តុកផ្ទាល់ (ផែនការ T10)；ការកំណត់ប្រភពការបញ្ជាទិញគ្របដណ្តប់ដោយ T8/T17។",

  chatTitle: "ជជែកផ្ទាល់",
  voiceOnTitle: "បិទការអានសំឡេង AI",
  voiceOffTitle: "បើកការអានសំឡេង AI (TTS ក្នុងម៉ាស៊ីន)",
  voiceOnLabel: "សំឡេង AI បើក",
  voiceOffLabel: "សំឡេង AI បិទ",
  messageCount: "{n} សារ",
  chatEmpty: "មិនទាន់មានសារ — សួរ Xiao C អំពីតម្លៃ ស្តុក ឬការដឹកជញ្ជូន",
  roleHost: "ពិធីករ",
  roleViewer: "អ្នកមើល",
  readReplyTitle: "អានចម្លើយនេះឱ្យឮ",
  sending: "កំពុងផ្ញើ…",
  sendFailed: "ផ្ញើបរាជ័យ",
  inputPlaceholder: "សួរពិធីករ AI… (Enter ដើម្បីផ្ញើ)",
  inputEndedPlaceholder: "ការផ្សាយបានបញ្ចប់",
  send: "ផ្ញើ",
  couponFallback: "បានចេញគូប៉ុងផ្ទាល់ {code}",

  languageSwitchLabel: "ភាសាផ្សាយផ្ទាល់",
  languageAuto: "ស្វ័យប្រវត្តិ",

  addedToBag: "បានបន្ថែមទៅកន្ត្រកផ្ទាល់៖ {name}",
  shareCopied: "បានចម្លងតំណចែករំលែក (ភ្ជាប់សម័យ និងប្រភពអញ្ជើញ)",
  copySharePrompt: "ចម្លងតំណចែករំលែក",

  bagDialogLabel: "កន្ត្រកទិញទំនិញផ្ទាល់",
  close: "បិទ",
  closeDrawer: "បិទផ្ទាំង",
  bagTitle: "កន្ត្រកទិញទំនិញផ្ទាល់",
  orderSuccessTitle: "បានដាក់ការបញ្ជាទិញគំរូ",
  orderNoLabel: "លេខបញ្ជាទិញ",
  attributionCarried: "បានភ្ជាប់ព័ត៌មានប្រភពផ្សាយផ្ទាល់៖",
  mockOrderNote:
    "គំរូ MOCK៖ មិនបង្កើតការបញ្ជាទិញ និងការទូទាត់ពិតទេ។ នៅរបៀបពិត ប្រើកន្ត្រក Medusa ឡើងវិញ ហើយសរសេរ OFBiz OrderAttribute បន្ទាប់ពីទូទាត់។",
  realOrderNote: "ការកំណត់ប្រភពនឹងត្រូវបានសរសេរទៅការបញ្ជាទិញតាមរយៈការទូទាត់កន្ត្រកផ្ទាល់។",
  continueShopping: "ត្រឡប់ទៅមើលផ្សាយ",
  bagEmptyTitle: "កន្ត្រកទទេ",
  bagEmptyHint: "ជ្រើសទំនិញពិសេសពីកន្ត្រកផ្ទាល់ខាងក្រោម",
  goPick: "មើលការផ្តល់ជូន",
  decreaseQty: "បន្ថយបរិមាណ",
  increaseQty: "បង្កើនបរិមាណ",
  remove: "ដកចេញ",
  totalDemo: "សរុប (តម្លៃសាកល្បង)",
  addingToCart: "កំពុងបន្ថែមកន្ត្រក…",
  checkoutCount: "ទូទាត់ ({n})",
  mockNoPayment: "គំរូ MOCK មិនធ្វើការទូទាត់ពិតទេ",
  realCheckoutNote:
    "ទំនិញត្រូវបានបន្ថែមទៅកន្ត្រកបច្ចុប្បន្ន ហើយបើកការទូទាត់；ការកំណត់ប្រភពត្រូវបានកត់ត្រាជាមួយការបញ្ជាទិញ",

  status_LS_SCHEDULED: "បានកំណត់ពេល",
  status_LS_LIVE: "ផ្ទាល់",
  status_LS_ENDED: "បញ្ចប់",
  status_LS_CANCELLED: "បានលុបចោល",
  status_LR_SETUP: "កំពុងរៀបចំ",
  status_LR_READY: "រួចរាល់",
  status_LR_LIVE: "ផ្ទាល់",
  status_LR_DISABLED: "បានបិទ",
  unknownStatus: "មិនស្គាល់",

  aiBadge: "ពិធីករ AI",
  aiBadgeTitle: "សម័យនេះដឹកនាំដោយពិធីករនិម្មិតបញ្ញាសិប្បនិម្មិត",

  priceQuote: "ស្នើសម្រង់តម្លៃ",
}
