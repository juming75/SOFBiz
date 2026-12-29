/**
 * 直播间可选主播形象库（P1 路线 A：主播静态图/视频 + 2D 口型方案）。
 *
 * 两组素材：
 * - photo：店铺/需求方提供的写实照片（host-001..004）；
 * - robot：根据四张照片用 AI 文生图重新生成的拟真 3D 虚拟数字人（robot-001..004），
 *   统一科技主播风格、正面闭嘴、无真人肖像权风险，右下角保留生成服务自带的「AI生成」标识。
 *
 * 嘴部驱动策略（2026-12-28 晚定稿）：
 * - 矢量口腔叠加（lipSync=true）已对全部内置形象弃用：在带精致闭合微笑唇的 AI 3D 形象
 *   与浓妆真人照上，任何锚点/羽化/尺寸都会形成“两张嘴/深色贴纸”。绘制代码与 ?mouthcal
 *   校准钩子保留在 live-photo-avatar-canvas.tsx，供唇色简洁的素材或嘴部分层模型使用。
 * - robot 组 4 个形象配置 talkVideoUrl：AI 图生视频的 5s 说话循环（720p/1:1，
 *   public/live/avatars/robot-00N-talk.mp4）。组件每帧把视频 drawImage 到同一个 canvas，
 *   captureStream→RTMP 推流契约不变；视频自带自然嘴型/眨眼/头部微动，属于“循环讲话”级
 *   配合（非逐音素同步），视频加载前以同名 .jpg 海报兜底。
 * - photo 组暂无说话视频，lipSync=false：静态原唇 + 呼吸微动 + 声波 + 实时字幕。
 *
 * 每个形象的嘴部锚点均由 CDP + ?mouthcal 逐张实机标定（2026-12-28），
 * 标定方法见 docs/research/poc/live-2d-video/DEPLOY-RUNBOOK.md 附录 C。
 * 新增店铺素材时：把图片放入 public/live/avatars/，用 calibrate-avatar.mjs
 * 标定后在此登记一条 preset；未登记的素材仍可用 URL 参数 ?avatar=&mx=&my= 临时调试。
 */

/** 形象分组：写实照片 / AI 生成的虚拟机器人主播 */
export type AvatarGroup = "photo" | "robot"

/** 0..1 比例的嘴部锚点（与 LivePhotoAvatarCanvas.PhotoMouthAnchor 结构兼容） */
export interface AvatarAnchor {
  /** 嘴中心横坐标，画布宽度比例 */
  x: number
  /** 唇缝纵坐标，画布高度比例 */
  y: number
  /** 嘴部整体缩放（宽高同时） */
  scale?: number
  /** 嘴裂宽度独立缩放 */
  scaleX?: number
  /** 口腔开合高度独立缩放 */
  scaleY?: number
}

export interface LiveAvatarPreset {
  id: string
  /** 分组（切换条按组渲染） */
  group: AvatarGroup
  /** 切换条与舞台标题展示名 */
  displayName: string
  /** 缩略图 / canvas 素材地址（同源 public 路径） */
  url: string
  /**
   * 可选的说话循环视频（AI 图生视频）。配置后舞台优先以 video 循环帧经 canvas
   * drawImage 渲染（保留 captureStream→RTMP 契约），不再叠加矢量嘴。
   */
  talkVideoUrl?: string
  /** 该素材专用嘴部锚点（仅 lipSync=true 的矢量叠加模式使用） */
  anchor: AvatarAnchor
  /**
   * 是否叠加 Canvas 矢量实时口型。正面、原唇简洁的素材可设 true；
   * 已带精致微笑唇的 AI 3D 形象 / 大角度侧脸 / 原图嘴已张开的素材设 false，
   * 保留素材原唇，仅以语音 + 字幕 + 声波表达讲解状态（或改用 talkVideoUrl）。
   */
  lipSync: boolean
  /** 备注（构图、版权、驱动方式等），不直接渲染 */
  note?: string
}

export const AVATAR_GROUP_LABELS: Record<AvatarGroup, string> = {
  photo: "真人照片",
  robot: "虚拟机器人",
}

export const LIVE_AVATAR_PRESETS: LiveAvatarPreset[] = [
  // ---------------- 真人照片组（需求方提供） ----------------
  {
    id: "host-001",
    group: "photo",
    displayName: "小C · 工业品导购主播",
    url: "/live/avatars/host-001.png",
    anchor: { x: 0.5, y: 0.59, scaleX: 1.85, scaleY: 1.05 },
    lipSync: false,
    note: "写实亲和女主播，621x541，正面；浓妆红唇上矢量口腔叠加仍有贴纸感，如反馈不佳可改静态",
  },
  {
    id: "host-002",
    group: "photo",
    displayName: "小蓝 · 职业装导购主播",
    url: "/live/avatars/host-002.png",
    anchor: { x: 0.5, y: 0.59, scaleX: 2.05, scaleY: 1.0 },
    lipSync: false,
    note: "写实职业装女主播（蓝西装+白丝巾），573x471，正面",
  },
  {
    id: "host-003",
    group: "photo",
    displayName: "小夏 · 3D 主播（静态）",
    url: "/live/avatars/host-003.png",
    anchor: { x: 0.63, y: 0.615, scaleX: 1.3, scaleY: 0.95 },
    lipSync: false,
    note: "3D 风短发女孩，262x340，3/4 侧脸且原图嘴微张，正面口型叠加不贴合，按静态形象使用",
  },
  {
    id: "host-004",
    group: "photo",
    displayName: "阿哲 · 男性主播",
    url: "/live/avatars/host-004.png",
    anchor: { x: 0.6, y: 0.64, scaleX: 2.1, scaleY: 1.0 },
    lipSync: false,
    note: "写实男性形象，253x273，微侧微笑；该素材为特定真人肖像，商用前必须取得授权或改用 robot-004",
  },

  // ---------------- 虚拟机器人组（依据上方四张照片 AI 生成，1920x1920） ----------------
  // 说明：robot 素材原生嘴型精致，矢量口腔叠加观感差，默认静态（lipSync:false）；
  // 自然说话动作优先用 talkVideoUrl 的 AI 说话循环视频（生成并验收后填入）。
  {
    id: "robot-001",
    group: "robot",
    displayName: "小C-R · 虚拟3D主播",
    // v=20261228r3：眼睛精修 D1（猫眼眼线）返工后用查询串破除同名 jpg/mp4 的浏览器与 CDP 缓存
    url: "/live/avatars/robot-001.jpg?v=20261228r3",
    talkVideoUrl: "/live/avatars/robot-001-talk.mp4?v=20261228r3",
    anchor: { x: 0.5, y: 0.52, scaleX: 1.42, scaleY: 1.5 },
    lipSync: false,
    note: "2026-12-28 返工 v3（眼睛精修，用户定稿 D1）：v2 的圆大 CG 眼不如 host-001 原图的细长杏眼/锐利上挑黑眼线/眼神光；宿主 GenerateImage 仅支持文生图，双参考融合与原图直接图生视频两次均被视频安全审核 code=2001 拦截（真人照片反深度伪造管控，不做裁剪规避），本地 sharp 眼部像素移植因原图眼部仅约 55px、放大 2.9x 后发虚且下睑暗部变成黑眼圈/暗晕而自检否决；最终在纯文生图通道按原图眼妆强化（细长杏眼、眼尾大幅上挑的锐利黑色猫眼飞尾、浓睫毛、棕虹膜眼神光）生成 D1，用户选定（同时接受 D1 的深棕略偏分高颅顶浓密大波浪）。说话动作由 robot-001-talk.mp4（v3 图生视频，?v=20261228r3）驱动，右下角保留 AI 生成水印；v2（3c 柔和圆眼）图与视频留档 docs/research/poc/live-2d-video/robot-001-v2-3c-20261228.jpg、robot-001-talk-v2-20261228.mp4",
  },
  {
    id: "robot-002",
    group: "robot",
    displayName: "小蓝-R · 虚拟3D主播",
    url: "/live/avatars/robot-002.jpg",
    talkVideoUrl: "/live/avatars/robot-002-talk.mp4",
    anchor: { x: 0.5, y: 0.53, scaleX: 1.52, scaleY: 1.48 },
    lipSync: false,
    note: "依据 host-002 文生图重绘：长直深棕发，深蓝西装+白色蝴蝶结丝巾+青色光边+AI耳麦；说话动作由 robot-002-talk.mp4 AI 说话循环视频驱动",
  },
  {
    id: "robot-003",
    group: "robot",
    displayName: "小夏-R · 虚拟3D主播",
    url: "/live/avatars/robot-003.jpg",
    talkVideoUrl: "/live/avatars/robot-003-talk.mp4",
    anchor: { x: 0.5, y: 0.6, scaleX: 1.2, scaleY: 1.42 },
    lipSync: false,
    note: "依据 host-003 文生图重绘：盘发+空气刘海，正面构图（修正原照片 3/4 侧脸问题），深蓝/白科技制服+AI耳麦；说话动作由 robot-003-talk.mp4 AI 说话循环视频驱动",
  },
  {
    id: "robot-004",
    group: "robot",
    displayName: "阿哲-R · 虚拟3D主播",
    url: "/live/avatars/robot-004.jpg",
    talkVideoUrl: "/live/avatars/robot-004-talk.mp4",
    anchor: { x: 0.5, y: 0.625, scaleX: 1.62, scaleY: 1.52 },
    lipSync: false,
    note: "依据 host-004 文生图重绘的原创虚构男性（不指向任何真人/明星），黑色短发，黑/深蓝科技高领+青色光边+AI耳麦；说话动作由 robot-004-talk.mp4 AI 说话循环视频驱动，可替代有肖像权风险的 host-004",
  },
]

export const DEFAULT_AVATAR_PRESET_ID = "host-001"

/** 按 avatarUrl 匹配预置形象，匹配不到时返回默认形象 */
export function resolveAvatarPreset(avatarUrl?: string | null): LiveAvatarPreset {
  if (avatarUrl) {
    const hit = LIVE_AVATAR_PRESETS.find((p) => p.url === avatarUrl)
    if (hit) return hit
  }
  return (
    LIVE_AVATAR_PRESETS.find((p) => p.id === DEFAULT_AVATAR_PRESET_ID) ??
    LIVE_AVATAR_PRESETS[0]
  )
}
