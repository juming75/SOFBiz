import type { LiveI18nKey } from "../dictionaries"

/**
 * 越南语（vi-VN）字典 —— 2026-12-28 东南亚扩展切片。
 * 机器初翻，工业品/直播术语待越南语母语业务审核（方案 §15 质量门禁）。
 */
export const viDict: Record<LiveI18nKey, string> = {
  plaza: "Sảnh",
  online: "{n} đang xem",
  connecting: "Đang kết nối…",
  sseConnectedTitle: "Kết nối thời gian thực SSE",
  pollingTitle: "Đang dùng chế độ dò tìm dự phòng",
  clipThisSession: "Clip",
  clipTitle: "Xem clip đã xuất bản của phiên này",
  share: "Chia sẻ",
  shareTitle: "Sao chép liên kết kèm phiên live và nguồn lời mời",
  aiBadgeFallback: "MC ảo AI đang phát",
  replay: "Xem lại",
  liveBag: "Giỏ live",

  minorNotice:
    "Người chưa thành niên hãy xem cùng người giám hộ. Nghiêm cấm tặng quà hoặc chi tiêu lớn bởi người chưa thành niên; vui lòng không tiết lộ thông tin nhạy cảm như số điện thoại, số CCCD/CMND trong khung chat.",

  engineLip: "Vận hành bằng CarpAI MCP · khẩu hình theo giọng đọc trực tiếp",
  engineVideo: "Vận hành bằng CarpAI MCP · video MC AI lặp vòng · giọng nói và phụ đề đồng bộ",
  engineStatic: "Vận hành bằng CarpAI MCP · avatar tĩnh với lời bình bằng giọng nói và phụ đề đồng bộ",

  viewsPeak: "{views} lượt xem · đỉnh {peak}",

  cueTagTALK: "Giới thiệu",
  cueTagPRODUCT_CARD: "Sản phẩm",
  cueTagCOUPON: "Mã giảm giá",
  explainingProduct: "Đang giới thiệu {id}",
  ttsListenTitle: "Đọc to lời dẫn hiện tại",
  ttsPlaying: "Đang phát",
  ttsListen: "Nghe",

  avatarSection: "Chọn avatar MC",
  avatarGroupPhoto: "Ảnh thật",
  avatarGroupRobot: "Robot AI",
  avatarAiGenerated: "AI tạo",
  avatarStoreAsset: "Tài liệu cửa hàng",
  avatarStaticBadge: "Tĩnh",
  avatarSideProfileTitle: "{name} (ảnh góc nghiêng, hiển thị tĩnh)",

  badgeExplaining: "Đang lên sóng",
  badgeInCart: "Trong giỏ",
  statClicks: "Lượt nhấn {n}",
  statOrders: "Đơn hàng {n}",
  statQuotaLeft: "Hạn mức còn {n}",
  addToCart: "Thêm vào giỏ",
  refreshCue: "Làm mới lời dẫn",

  cartMark: "GIỎ",
  cartTitle: "Giỏ live · {n} ưu đãi chỉ có trong live",
  cartItemMeta: "{id} · {n} lượt nhấn",

  scriptTitle: "Kịch bản live (danh sách CUE)",
  mockNotice:
    "Chế độ mẫu: tin nhắn chat do agent MOCK cục bộ phản hồi tức thì và đơn hàng được mô phỏng. Khi kết nối dịch vụ OFBiz, hỏi đáp do CarpAI MCP điều phối với truy vấn giá và tồn kho thời gian thực (kế hoạch T10); ghi nhận đơn hàng thuộc T8/T17.",

  chatTitle: "Chat live",
  voiceOnTitle: "Tắt đọc giọng nói AI",
  voiceOffTitle: "Bật đọc giọng nói AI (TTS cục bộ)",
  voiceOnLabel: "Giọng AI Bật",
  voiceOffLabel: "Giọng AI Tắt",
  messageCount: "{n} tin",
  chatEmpty: "Chưa có tin nhắn — hãy hỏi Xiao C về giá, tồn kho hoặc giao hàng",
  roleHost: "MC",
  roleViewer: "Khán giả",
  readReplyTitle: "Đọc to phản hồi này",
  sending: "Đang gửi…",
  sendFailed: "Gửi thất bại",
  inputPlaceholder: "Hỏi MC AI… (Enter để gửi)",
  inputEndedPlaceholder: "Live đã kết thúc",
  send: "Gửi",
  couponFallback: "Đã phát mã giảm giá live {code}",

  languageSwitchLabel: "Ngôn ngữ live",
  languageAuto: "Tự động",

  addedToBag: "Đã thêm vào giỏ live: {name}",
  shareCopied: "Đã sao chép liên kết chia sẻ (kèm phiên live và nguồn lời mời)",
  copySharePrompt: "Sao chép liên kết chia sẻ",

  bagDialogLabel: "Giỏ mua hàng live",
  close: "Đóng",
  closeDrawer: "Đóng bảng",
  bagTitle: "Giỏ mua hàng live",
  orderSuccessTitle: "Đã đặt đơn mẫu",
  orderNoLabel: "Số đơn",
  attributionCarried: "Đã gắn thông tin attribution live:",
  mockOrderNote:
    "Bản mẫu MOCK: không tạo đơn hàng và thanh toán thật. Ở chế độ thật sẽ dùng lại giỏ Medusa và ghi OFBiz OrderAttribute sau khi thanh toán.",
  realOrderNote: "Attribution sẽ được ghi vào đơn qua thanh toán giỏ live.",
  continueShopping: "Tiếp tục xem live",
  bagEmptyTitle: "Giỏ đang trống",
  bagEmptyHint: "Chọn sản phẩm ưu đãi trong giỏ live bên dưới",
  goPick: "Xem ưu đãi",
  decreaseQty: "Giảm số lượng",
  increaseQty: "Tăng số lượng",
  remove: "Xóa",
  totalDemo: "Tổng (giá demo)",
  addingToCart: "Đang thêm vào giỏ…",
  checkoutCount: "Thanh toán ({n})",
  mockNoPayment: "Bản mẫu MOCK không thực hiện thanh toán thật",
  realCheckoutNote:
    "Sản phẩm được thêm vào giỏ hiện có và mở trang thanh toán; attribution được ghi cùng đơn hàng",

  status_LS_SCHEDULED: "Đã lên lịch",
  status_LS_LIVE: "ĐANG LIVE",
  status_LS_ENDED: "Đã kết thúc",
  status_LS_CANCELLED: "Đã hủy",
  status_LR_SETUP: "Chuẩn bị",
  status_LR_READY: "Sẵn sàng",
  status_LR_LIVE: "ĐANG LIVE",
  status_LR_DISABLED: "Đã tắt",
  unknownStatus: "Không rõ",

  aiBadge: "MC AI",
  aiBadgeTitle: "Phiên này do MC ảo trí tuệ nhân tạo dẫn dắt",

  priceQuote: "Báo giá",
}
