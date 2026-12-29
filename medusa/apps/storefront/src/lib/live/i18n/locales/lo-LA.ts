import type { LiveI18nKey } from "../dictionaries"

/**
 * 老挝语（lo-LA）字典 —— 2026-12-28 东南亚扩展切片。
 * 机器初翻，工业品/直播术语待老挝语母语业务审核（方案 §15 质量门禁）。
 * 全部使用老挝文字符（U+0E80–U+0EFF），CDP 截图目检 Windows Lao UI 字形。
 */
export const loDict: Record<LiveI18nKey, string> = {
  plaza: "ລານສົດ",
  online: "{n} ຄົນກຳລັງເບິ່ງ",
  connecting: "ກຳລັງເຊື່ອມຕໍ່…",
  sseConnectedTitle: "ການເຊື່ອມຕໍ່ເວລາຈິງ SSE",
  pollingTitle: "ກຳລັງໃຊ້ການດຶງຂໍ້ມູນສຳຮອງ",
  clipThisSession: "ຄລິບ",
  clipTitle: "ເບິ່ງຄລິບທີ່ເຜີຍແຜ່ຂອງເຊດຊັນນີ້",
  share: "ແຊຣ໌",
  shareTitle: "ສຳເນົາລິ້ງແຊຣ໌ທີ່ແນບເຊດຊັນ ແລະ ແຫຼ່ງທີ່ມາຄຳເຊີນ",
  aiBadgeFallback: "ພິທີກອນ AI ກຳລັງຖ່າຍທອດສົດ",
  replay: "ເບິ່ງຍ້ອນຫຼັງ",
  liveBag: "ກະຕ່າສົດ",

  minorNotice:
    "ຜູ້ຍັງບໍ່ບັນລຸນິຕິພາວະຄວນເບິ່ງພ້ອມຜູ້ປົກຄອງ. ຫ້າມໃຫ້ທິບ ຫຼື ໃຊ້ຈ່າຍຈຳນວນຫຼາຍໂດຍຜູ້ຍັງບໍ່ບັນລຸນິຕິພາວະ ແລະ ກະລຸນາຢ່າເປີດເຜີຍຂໍ້ມູນສ່ວນຕົວທີ່ອ່ອນໄຫວ ເຊັ່ນ ເບີໂທລະສັບ ຫຼື ເລກບັດປະຈຳຕົວໃນແຊັດ.",

  engineLip: "ຂັບເຄື່ອນໂດຍ CarpAI MCP · ປາກຂະຫຍັບຕາມສຽງບັນຍາຍເວລາຈິງ",
  engineVideo: "ຂັບເຄື່ອນໂດຍ CarpAI MCP · ວິດີໂອພິທີກອນ AI ຫຼິ້ນວົນ · ສຽງ ແລະ ຊັບໄຕເຕິລກົງກັນ",
  engineStatic: "ຂັບເຄື່ອນໂດຍ CarpAI MCP · ອະວຕາຄົງທີ່ພ້ອມສຽງບັນຍາຍ ແລະ ຊັບໄຕເຕິລຊິງກັນ",

  viewsPeak: "{views} ວິວ · ສູງສຸດ {peak}",

  cueTagTALK: "ບັນຍາຍ",
  cueTagPRODUCT_CARD: "ສິນຄ້າ",
  cueTagCOUPON: "ຄູປອງ",
  explainingProduct: "ກຳລັງແນະນຳ {id}",
  ttsListenTitle: "ອ່ານຂໍ້ຄວາມຄິວປັດຈຸບັນອອກສຽງ",
  ttsPlaying: "ກຳລັງຫຼິ້ນ",
  ttsListen: "ຟັງ",

  avatarSection: "ເລືອກອະວຕາພິທີກອນ",
  avatarGroupPhoto: "ຮູບຈິງ",
  avatarGroupRobot: "ຫຸ່ນຍົນ AI",
  avatarAiGenerated: "ສ້າງໂດຍ AI",
  avatarStoreAsset: "ສື່ຂອງຮ້ານ",
  avatarStaticBadge: "ຄົງທີ່",
  avatarSideProfileTitle: "{name} (ຮູບດ້ານຂ້າງ ສະແດງແບບຄົງທີ່)",

  badgeExplaining: "ກຳລັງອອກອາກາດ",
  badgeInCart: "ໃນກະຕ່າ",
  statClicks: "ຄລິກ {n}",
  statOrders: "ຄຳສັ່ງຊື້ {n}",
  statQuotaLeft: "ໂຄຕ້າຄົງເຫຼືອ {n}",
  addToCart: "ເພີ່ມໃສ່ກະຕ່າ",
  refreshCue: "ໂຫຼດຄິວໃໝ່",

  cartMark: "ກະຕ່າ",
  cartTitle: "ກະຕ່າສົດ · ສິນຄ້າພິເສດສະເພາະໃນສົດ {n} ລາຍການ",
  cartItemMeta: "{id} · ຄລິກ {n}",

  scriptTitle: "ສະຄຣິບຖ່າຍທອດສົດ (ລາຍການ CUE)",
  mockNotice:
    "ໂໝດຕົ້ນແບບ: ຂໍ້ຄວາມແຊັດຕອບກັບທັນທີໂດຍເອເຈັນ MOCK ໃນເຄື່ອງ ແລະ ຄຳສັ່ງຊື້ຖືກຈຳລອງ. ເມື່ອເຊື່ອມຕໍ່ບໍລິການ OFBiz ການຖາມ-ຕອບຈະຖືກຈັດການໂດຍ CarpAI MCP ພ້ອມສອບຖາມລາຄາ ແລະ ສະຕັອກແບບເວລາຈິງ (ແຜນ T10); ການລະບຸແຫຼ່ງທີ່ມາຂອງຄຳສັ່ງຊື້ຢູ່ໃນ T8/T17.",

  chatTitle: "ແຊັດສົດ",
  voiceOnTitle: "ປິດການອ່ານສຽງ AI",
  voiceOffTitle: "ເປີດການອ່ານສຽງ AI (TTS ໃນເຄື່ອງ)",
  voiceOnLabel: "ສຽງ AI ເປີດ",
  voiceOffLabel: "ສຽງ AI ປິດ",
  messageCount: "{n} ຂໍ້ຄວາມ",
  chatEmpty: "ຍັງບໍ່ມີຂໍ້ຄວາມ — ລອງຖາມ Xiao C ກ່ຽວກັບລາຄາ ສະຕັອກ ຫຼື ການຈັດສົ່ງ",
  roleHost: "ພິທີກອນ",
  roleViewer: "ຜູ້ຊົມ",
  readReplyTitle: "ອ່ານຄຳຕອບນີ້ອອກສຽງ",
  sending: "ກຳລັງສົ່ງ…",
  sendFailed: "ສົ່ງບໍ່ສຳເລັດ",
  inputPlaceholder: "ຖາມພິທີກອນ AI… (Enter ເພື່ອສົ່ງ)",
  inputEndedPlaceholder: "ການຖ່າຍທອດສົດຈົບແລ້ວ",
  send: "ສົ່ງ",
  couponFallback: "ອອກຄູປອງສົດ {code} ແລ້ວ",

  languageSwitchLabel: "ພາສາຖ່າຍທອດສົດ",
  languageAuto: "ອັດຕະໂນມັດ",

  addedToBag: "ເພີ່ມໃສ່ກະຕ່າສົດແລ້ວ: {name}",
  shareCopied: "ສຳເນົາລິ້ງແຊຣ໌ແລ້ວ (ແນບເຊດຊັນ ແລະ ແຫຼ່ງທີ່ມາຄຳເຊີນ)",
  copySharePrompt: "ສຳເນົາລິ້ງແຊຣ໌",

  bagDialogLabel: "ກະຕ່າຊື້ເຄື່ອງສົດ",
  close: "ປິດ",
  closeDrawer: "ປິດແຜງ",
  bagTitle: "ກະຕ່າຊື້ເຄື່ອງສົດ",
  orderSuccessTitle: "ສັ່ງຊື້ຕົ້ນແບບແລ້ວ",
  orderNoLabel: "ເລກທີຄຳສັ່ງຊື້",
  attributionCarried: "ແນບຂໍ້ມູນການລະບຸແຫຼ່ງສົດແລ້ວ:",
  mockOrderNote:
    "ຕົ້ນແບບ MOCK: ບໍ່ສ້າງຄຳສັ່ງຊື້ ແລະ ການຊຳລະເງິນຈິງ. ໃນໂໝດຈິງຈະໃຊ້ກະຕ່າ Medusa ຄືນ ແລະ ຂຽນ OFBiz OrderAttribute ຫຼັງຊຳລະເງິນ.",
  realOrderNote: "ການລະບຸແຫຼ່ງທີ່ມາຈະຖືກຂຽນລົງຄຳສັ່ງຊື້ຜ່ານການຊຳລະເງິນກະຕ່າສົດ.",
  continueShopping: "ກັບໄປເບິ່ງສົດ",
  bagEmptyTitle: "ກະຕ່າຫວ່າງເປົ່າ",
  bagEmptyHint: "ເລືອກສິນຄ້າພິເສດຈາກກະຕ່າສົດດ້ານລຸ່ມ",
  goPick: "ເບິ່ງຂໍ້ສະເໜີ",
  decreaseQty: "ຫຼຸດຈຳນວນ",
  increaseQty: "ເພີ່ມຈຳນວນ",
  remove: "ເອົາອອກ",
  totalDemo: "ລວມ (ລາຄາສາທິດ)",
  addingToCart: "ກຳລັງເພີ່ມໃສ່ກະຕ່າ…",
  checkoutCount: "ຊຳລະເງິນ ({n})",
  mockNoPayment: "ຕົ້ນແບບ MOCK ບໍ່ເຮັດການຊຳລະເງິນຈິງ",
  realCheckoutNote:
    "ສິນຄ້າຖືກເພີ່ມໃສ່ກະຕ່າປັດຈຸບັນ ແລະ ເປີດໜ້າຊຳລະເງິນ; ການລະບຸແຫຼ່ງທີ່ມາຈະຖືກບັນທຶກພ້ອມຄຳສັ່ງຊື້",

  status_LS_SCHEDULED: "ກຳນົດເວລາ",
  status_LS_LIVE: "ສົດ",
  status_LS_ENDED: "ຈົບແລ້ວ",
  status_LS_CANCELLED: "ຍົກເລີກ",
  status_LR_SETUP: "ກຳລັງກະກຽມ",
  status_LR_READY: "ພ້ອມ",
  status_LR_LIVE: "ສົດ",
  status_LR_DISABLED: "ປິດໃຊ້ງານ",
  unknownStatus: "ບໍ່ຮູ້ຈັກ",

  aiBadge: "ພິທີກອນ AI",
  aiBadgeTitle: "ເຊດຊັນນີ້ດຳເນີນໂດຍພິທີກອນ virtual ປັນຍາປະດິດ",

  priceQuote: "ຂໍໃບສະເໜີລາຄາ",
}
