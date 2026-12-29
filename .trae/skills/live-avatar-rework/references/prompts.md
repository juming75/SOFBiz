# 主播形象生成提示词模板（经 robot-001 返工实测）

占位符用 `〈...〉` 表示，调用前替换。所有提示词用英文长句写效果最稳；`GenerateImage` 的 `image_size` 固定 `square`（成品 1920×1920 JPG）。每个模板都保留「负面约束」段落，模型对显式 NOT 响应明显。

## 1. 服装/方向候选（一次并行 2–3 张）

用途：用户只否定旧效果、方向不明时，先给 3 个服装/风格候选。把 `〈服装段〉` 整段替换为不同方案（如 A 露肩丝缎礼服 / B 哑光西装 + 丝质内搭 / C 丝绒西装），其余保持一致，保证候选之间只有服装差异、便于用户决策。

```text
High-end 3D virtual female AI anchor, ultra-detailed premium game-CG metahuman render, square front-facing bust portrait, head and shoulders centered, looking straight into camera with a gentle warm closed-lip smile.

FACE (critical): soft round-oval face with full plump cheeks and youthful collagen volume, softly rounded short chin with a smooth gentle jawline; the chin must be ROUNDED and slightly short, absolutely NOT pointed, NOT a sharp V-line, NOT a narrow hollow influencer face. Smooth fair skin with subtle realistic texture.
EYEBROWS: 〈眉形，如 soft light-brown misty straight brows with a relaxed gentle arch〉.
EYES: warm dark-brown eyes, refined soft eyeliner with slightly lifted outer tails, long natural lashes.
LIPS: full lips in elegant 〈唇色，如 rosewood brick-rose〉 lipstick with a soft defined cupid's bow.

HAIR (critical): 〈发色，如 deep dark chocolate chestnut brown — rich dark brown, not light caramel〉, long thick glossy hair with an elegant SIDE PART slightly off-center, high lifted fluffy crown with volume, large loose glossy Hollywood S-curls and big soft waves from cheek level down to the ends, hair flowing over both shoulders well past the chest; tidy salon-blowout look with smooth defined wave clumps; NO 〈按源头图追加，如 tight fine curls, middle part, flat crown〉.

EARS AND JEWELRY: both ears are natural normal human ears with correct realistic anatomy, symmetric, neither pointed nor deformed; 〈二选一：NO earrings, no necklace, no jewelry of any kind, completely bare ears / one tiny discreet black AI ear-cuff on the right ear, slim and proportional, no bulky blob〉.

OUTFIT: 〈服装段：颜色+面料+领口+版型+风格，如 elegant off-shoulder haute-couture gown in champagne-ivory silk satin, soft folded draped neckline sitting neatly just below the shoulders, bare collarbones, expensive smooth fabric with gentle sheen, classy and feminine, no neon strips, no blazer〉.

BACKGROUND: clean muted 〈背景色，如 dusty-rose and warm greige〉 soft studio backdrop like a luxury portrait photoshoot, flattering soft key light, delicate rim light on the hair, shallow depth of field, polished magazine portrait quality.
No text, no watermark, no logo.
```

服装段候选示例（同一人物/发型/脸型约束下替换）：

- A 原款还原：`elegant off-shoulder haute-couture gown in champagne-ivory silk satin, soft folded draped neckline just below the shoulders, bare elegant collarbones and shoulders, expensive smooth fabric with a gentle sheen, classy and feminine, minimal detailing, no neon light strips, no blazer, no futuristic uniform`
- B 高级职业：`tailored matte ivory white blazer over a deep navy silk inner top, clean modern lapels, only one thin silver line detail (no glowing neon strips), premium wool-satin fabric, professional TV anchor styling`
- C 奢华质感：`peacock-blue deep teal velvet blazer with satin lapels over a champagne silk top, one small cyan enamel brooch, warm deep-brown luxury studio background, rich fabric depth`

## 2. 融合精修（用户选定大方向后收敛缺陷）

用户典型反馈是「要 X 的发型 + Y 的下巴」「耳朵也要修」。融合版提示词在模板 1 基础上：

- 把用户选中版本的优点全部写成肯定句；
- 把该版本暴露的具体缺陷写成强负面约束。本轮实测有效的追加句：
  - 收飞丝：`smooth controlled waves, NO stray flying hairs, NO wind-blown horizontal strands, NO frizzy halo`
  - 去弹簧圈：`NO tight ringlets, NO O-shaped circular curls, NO spring-like spiral curls at the ends — only loose open flowing S-waves with soft tapered ends`
  - 去刘海（还原原图）：`the forehead is FULLY EXPOSED with NO bangs, NO fringe, NO wispy hairs falling over the forehead; the front section is smoothly swept across and tucked behind the ear`
  - 耳朵正常化：`both ears natural normal human ears with correct anatomy (helix, antihelix, concha, rounded earlobe), symmetric and smoothly formed; neither ear is pointed, elf-like or deformed`
  - 去耳麦：`completely BARE ears — NO earpiece, NO earbuds, NO headphones, NO headset, NO earrings, NO piercings`
  - 保留小耳挂（用户坚持要设备感时）：`ONE tiny elegant matte-black AI ear-cuff headset: a slim small curved clip hugging the lower ear with a tiny discreet speaker piece fitting neatly inside the concha, minimalist premium design, small and proportional, smooth rounded surfaces, perfectly fitted without covering or distorting ear anatomy; no cable, no boom mic, no bulky blob, no oversized earbud`

一次可并行两张（如「无耳麦版」vs「精致耳挂版」），让用户做最后二选一/三选一；选项描述里写清各自取舍（如「脸最圆但有空气刘海」vs「发型最还原但下巴略收」）。

## 3. 定稿图自检清单（Read 目检，不过不交付用户）

- 下巴是圆润/圆中略收，还是模型惯性的 V 形尖脸；
- 分缝（深偏分/中分）、颅顶高度、卷度（宽松 S 卷/细密小卷/O 形圈）、刘海有无是否与源头图一致；
- 双耳是否完整、对称、解剖正常；耳麦是否为精致小件而非黑块；
- 首饰是否按要求全部去除；
- 服装颜色/面料/领口/荧光条等土味元素是否消除；
- 背景色调与直播间深色 UI 是否协调（暖棕背景可能与蓝青组不统一，需在选项中说明）；
- 右下角「AI生成」水印存在（这是合规标识，不是缺陷，不要要求模型去除）。

## 4. 图生说话循环视频（GenerateVideo）

- 工具参数：`image_paths=[定稿图绝对路径]`、`file_path=<avatars>\<id>-talk-vN`（无扩展名）、`resolution="720p"`、`ratio="1:1"`、`duration=5`。
- 提示词模板（中文即可，模型对中文导演指令遵循良好；`<图片1>` 是位置引用，必须在 prompt 中显式提及）：

```text
以 <图片1> 为唯一人物与画面基准，让这位写实 3D 虚拟主播产生自然的说话循环视频。严格保持 <图片1> 的所有外观特征不变：〈逐字复述定稿红线，例如：圆润饱满的鹅蛋脸与短而圆润的下巴（不得变尖、不得变成 V 形脸）、深巧克力棕色深偏分高颅顶无刘海宽松大 S 卷长发（不得变成弹簧小圈）、双耳为正常人类耳朵且完全裸露（没有耳麦、耳机、耳环）、香槟象牙白丝缎露肩礼服、灰粉暖灰虚化棚拍背景、右下角原有标识保持不动〉。

镜头固定不动，正面胸像构图与景别和 <图片1> 完全一致，人物不发生位移、不切换场景。表演：她正对镜头亲切自然地连续说话，嘴唇按自然语速清晰开合（张口、抿唇、微笑唇形连续变化），配合轻微点头、偶尔自然眨眼与细微呼吸起伏，表情温柔自信；动作幅度小而克制，头发与服装仅随头部微动自然轻摆，不要甩头、不要抬手、不要手势进入画面、不要转动身体。

结尾姿态、表情与嘴型回到接近开头的状态，使视频可无缝循环播放。写实高端游戏 CG 质感，皮肤、发丝细节与柔和棚拍光保持与 <图片1> 一致。无语音、无背景音乐、无字幕、无任何新增文字或标志。
```

- 视频模型已知偏差（验收时如实记录、不伪装成完全一致）：动态中脸型可能比静帧略收窄；固定「持续讲话」循环与实时 TTS 仅为氛围级同步，不是逐音素对齐；语音停顿时嘴仍会动。逐讲解词精准对口型是后续 Wav2Lip 预生成路线，不在本 skill 范围。

## 5. 缓存版本号约定

- 同名替换 `<id>.jpg` / `<id>-talk.mp4` 后，在 `avatars.ts` 两个 URL 同时挂 `?v=YYYYMMDDrN`（`rN` 为当天第 N 次返工）。
- query 只用于破缓存：Next 静态服务、`<img>`、canvas `Image`、`videoSrc` 的同源 `<video>` 均正常支持；不要把版本号写进磁盘文件名（文件名保持 `<id>.jpg` / `<id>-talk.mp4` 稳定）。
- CDP 脚本每次启动全新 Edge 上下文，但 dev server/浏览器磁盘缓存仍可能命中旧同名资源，版本号是最可靠的破缓存手段。

## 6. 眼部精修专项（robot-001 v3 实测）

适用：用户认为 AI 重绘的眼睛不如真人源头图（典型差异：原图细长杏眼 + 锐利上挑黑眼线 + 深黑虹膜 + 眼神光，文生图默认给圆大柔和 CG 娃娃眼 + 棕虹膜）。

能力边界（先告诉用户，避免错误预期）：

- `GenerateImage` 无参考图/图生图参数，只能用文字强化眼妆。
- `GenerateVideo` 传真人照片做参考会触发 `code=2001 video security check failed`（反深度伪造），不要尝试裁剪眼部规避。
- sharp 像素移植只适合源图 ≥1024px、角度/光影接近的素材；低清源（如 621×541、眼宽约 55px）放大到 1920 形象（缩放约 2.9×）必发虚并放大暗部，自检不过就放弃。

纯文生图眼部强约束段落（放在 prompt 的 `EYES (most important...)` 位置，并与脸型/发型/服装约束并存）：

```text
EYES (most important feature, match a glamorous real female anchor): elegant elongated narrow almond eyes with horizontally long shape and slightly lifted outer corners, absolutely NOT round oversized doll eyes; sharp refined jet-black winged eyeliner with a clear sharp flick at each outer corner, dark brown-black irises (not light amber brown) with bright crisp catchlights, long separated upper eyelashes, delicate lower lash line with soft smoky taupe-pink shading, defined double-eyelid crease, direct confident gentle gaze.
```

反向词按候选风格调整：浓猫眼保留 `clear sharp flick / dramatic`；克制通勤版把 `sharp` 降为 `thin elegant wing`，并在其余段落显式锁定「发型/服装/脸型与当前定稿完全一致」，否则模型会在强化眼妆时连带改发型（实测浓眼线候选被改成中分浓密卷）。

视频提示词追加锁眼句（图生视频会淡化浓妆）：

```text
严格保持 <图片1> 的眼睛：细长杏眼、双眼外眼角大幅上挑的锐利黑色猫眼眼线（尖锐清晰飞尾）、浓密卷翘睫毛、棕色虹膜与明亮眼神光；眨眼与说话后必须恢复完全相同的眼型、猫眼飞尾与浓眼线，不得变成圆眼、淡眼线或其他眼妆。
```

验收时除嘴型帧外，必须看 3× 眼部裁剪，确认飞尾/虹膜颜色在视频动态帧中保留；CDP 的 mouth 裁剪本身就是面部区域，可直接用于眼部复核。
