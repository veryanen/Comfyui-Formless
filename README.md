# Formless Studio

面向 ComfyUI 的一体化暗夜翡翠 Pro Studio 创作节点套件（菜单分组与节点徽标：**`Formless Studio`**），整合并统一了图像画布预处理、智能扩图、无损最优保存、渐隐对比、VOSR 2.0 极速超分、大字体工作流标注以及 **MiniMax H3 全能导演工作台（OmniDirector 5 节点套件）**，全套 20 个节点采用完全一致的深邃暗夜翡翠 UI（`#091313` / `#050a0a` / `#38c9b8`）。

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/veryanen/Comfyui-Formless.git Formless-Studio
```

> 若此前安装过独立的 `Comfyui-Formless` 或 `ComfyUI-H3-OmniDirector`，请先移走或删除旧目录，避免节点与路由重复注册。重启 ComfyUI 并按 `Ctrl + Shift + R` 强制刷新浏览器即可生效。

## 节点分类一览（共 21 个节点）

### `Formless Studio / 输入输出`
- **加载图片与画布预处理 (`H3ExactCanvas`)**：暗夜翡翠交互式画布编辑器，支持零卡顿扩边/裁剪拖拽、鼠标滚轮缩放、扩边框内自由拖动原图、旋转对齐、内置遮罩编辑器与像素级精确输出。
- **保存图像 (`H3ExactSaveImage`)**：多线程对比并自动保存画质最高、体积最小的格式（自动无损 WebP/PNG、自动高画质 WebP/JPG），内置系统文件夹选择弹窗与实时监看预览卡。
- **图像对比 (`H3ExactImageCompare`)**：双图渐隐/渐现滑块对比，支持节点框内鼠标滚轮以光标为中心放大查看细节。

### `Formless Studio / 超分放大`
- **VOSR 2.0 极速超分 (`H3ExactVOSR2Upscale`)**：单节点整合模型加载与超分，自动发现本地与共享模型目录，内置通用多显卡显存自适应策略、分块并行与色彩对齐加速。
- **浮点放大 (`H3ExactFloatScale`)**：按浮点倍率与尺寸对齐倍数进行高精度放大。

### `Formless Studio / 遮罩`
- **扩图智能裁剪 (`H3ExactOutpaintCrop`)**：一键分析扩边遮罩、保留设定比例原图上下文、自动钳制采样长边并对齐至 32 倍数，直连 `遮罩裁剪恢复` 实现零误差回贴（专为 Qwen 2.1 等极速扩图设计）。
- **遮罩分析 (`H3ExactMaskAnalyze`)**：分析遮罩边界框、尺寸与中心坐标，支持四向百分比扩缩。
- **遮罩裁剪 (`H3ExactMaskCrop`)**：按遮罩与四向扩展系数裁剪图像/遮罩并输出接缝记录。
- **遮罩裁剪恢复 (`H3ExactMaskRestore`)**：依据接缝记录将生成结果羽化、保色对齐并 100% 锁死原图像素回贴至原画布。

### `Formless Studio / 分块处理`
- **图像分块 (`H3ExactTileSplit`)**：按目标像素预算与重叠宽度自动切分大图并记录分块方案。
- **分块拼接 (`H3ExactTileJoin`)**：按分块记录无缝羽化拼接并支持保色校正。

### `Formless Studio / 编辑修复`
- **编辑保护 (`H3ExactEditProtect`)**：在采样过程中保护未编辑区域特征与潜变量一致性。
- **恢复原图像素 (`H3ExactRestore`)**：将未编辑区域精确恢复为原图像素，支持羽化与全图去偏色。
- **编辑保色 (`H3ExactKeepTone`)**：基于参考图进行色调/亮度校正，防止编辑后偏色。

### `Formless Studio / 模型`
- **多 LoRA 加载器 (`H3ExactLoraLoader`)**：独立通用多 LoRA 堆栈节点，左进右出连接 `模型`（及可选 `CLIP`），暗夜翡翠卡片式列表支持动态 `＋ 添加 LoRA`、独立开关、滑块/直输权重（`-5.00 ~ 5.00`）、一键移除与实时刷新 `models/loras` 目录。

### `Formless Studio / 实用工具`
- **工作流标注 (`H3ExactNote`)**：暗夜翡翠大字体标注卡片（默认 `20px`、支持 `14–48px` 一键调字号、5 套工作室主题色、双击即编、支持 `# 标题` / `**加粗**` / `` `标签` `` / 列表 / 引用 / `节点①②③` 高亮）。
- **视频合并 (`H3ExactVideoMerge`)**：任意拖入/多选多段视频片段，支持拖拽排序、单段开关、智能适配异构分辨率/帧率/有声静音混拼、可选叠化/黑场转场或无损直拼，节点内「一键合并」直出并内嵌预览与下载。

### `Formless Studio / H3 导演工作台`
- **① H3 模型与 LoRA 管理器 (`H3ModelLoraHub`)**：4 分类任务自动模型切换（全能参考 / 首尾帧 / 数字人 / MV）、动态 `+/-` LoRA 槽位、显卡自适应档位与 TeaCache/Tela 加速管理。
- **② H3 全能媒体与参数工作台 (`H3OmniMediaSpecStudio`)**：统一多图/视频/音频上传与交互式裁切波形条、画面比例与专业翻唱合成（Seed-VC 锁音准换声线）。
- **③ H3 六段式导演提示词 (`H3SixPartDirectorPrompter`)**：内置 10+ 国内外多模态 VLM API 与本地离线模板，一键生成电影级六段式视频提示词。
- **④ H3 实时预览与无限续接采样 (`H3LivePreviewInfiniteSampler`)**：内嵌 TAEH3 实时动图监看窗、随时早停与零色偏闭环无限续接。
- **⑤ H3 故事板与无缝导出台 (`H3StoryboardExportHub`)**：胶片式故事板管理、片段衔接与无损原声混音导出。

### 顶部工具栏集成
- **释放显存 / 释放内存**：实时显存/内存占用色条与一键深度回收；
- **连线整理 / 正交走线 / 选中高亮 / 整链追踪**：支持第三方插件共存（自动兼容 `canvas.drawConnections` 覆写）。

## 内置示例工作流
- [workflows/H3_OmniDirector_5Node_Universal.json](workflows/H3_OmniDirector_5Node_Universal.json)
- [Formless-MiniMax-H3-ZH.json](Formless-MiniMax-H3-ZH.json)

## 许可协议

详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。
