# Comfyui-Formless

面向 ComfyUI 的轻量、原生风格图像与工作流增强节点包（菜单分组名：`Formless`），基于 ComfyUI 自带的 `torch`、`NumPy`、`Pillow` 实现，零额外重依赖，适配通用显卡与现代 ComfyUI 前端。

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/veryanen/Comfyui-Formless.git
```

重启 ComfyUI 并按 `Ctrl + Shift + R` 强制刷新浏览器即可。

## 节点分类一览

### `Formless / 输入输出`
- **加载图片与画布预处理 (`H3ExactCanvas`)**：原生风格交互式画布编辑器，支持丝滑无卡顿扩边/裁剪拖拽、鼠标滚轮缩放、在扩边框内自由拖动原图位置、旋转对齐、内置遮罩编辑与像素级精确几何输出。
- **保存图像 (`H3ExactSaveImage`)**：多线程对比并自动保存画质最高、体积最小的格式（支持自动无损 WebP/PNG、自动高画质 WebP/JPG），支持自定义保存路径与系统文件夹选择弹窗。
- **图像对比 (`H3ExactImageCompare`)**：双图渐隐/渐现滑块对比，支持在节点框内鼠标滚轮以光标为中心缩放查看细节。

### `Formless / 超分放大`
- **VOSR 2.0 极速超分 (`H3ExactVOSR2Upscale`)**：单节点整合模型加载与超分，自动发现本地及共享模型目录，内置通用多显卡显存自适应策略、分块并行与色彩对齐加速。
- **浮点放大 (`H3ExactFloatScale`)**：按浮点倍率与尺寸对齐倍数进行高精度放大。

### `Formless / 遮罩`
- **扩图智能裁剪 (`H3ExactOutpaintCrop`)**：一键分析扩边遮罩、保留设定比例的原图上下文、自动钳制采样长边并对齐至 32 倍数，直连 `遮罩裁剪恢复` 实现零误差回贴（专为 Qwen 2.1 等极速扩图流程设计）。
- **遮罩分析 (`H3ExactMaskAnalyze`)**：分析遮罩边界框、尺寸与中心坐标，支持四向百分比扩缩。
- **遮罩裁剪 (`H3ExactMaskCrop`)**：按遮罩与四向扩展系数裁剪图像/遮罩并输出接缝记录。
- **遮罩裁剪恢复 (`H3ExactMaskRestore`)**：依据接缝记录将生成结果羽化、保色对齐并 100% 锁死原图像素回贴至原画布。

### `Formless / 分块处理`
- **图像分块 (`H3ExactTileSplit`)**：按目标像素预算与重叠宽度自动切分大图并记录分块方案。
- **分块拼接 (`H3ExactTileJoin`)**：按分块记录无缝羽化拼接并支持保色校正。

### `Formless / 编辑修复`
- **编辑保护 (`H3ExactEditProtect`)**：在采样过程中保护未编辑区域特征与潜变量一致性。
- **恢复原图像素 (`H3ExactRestore`)**：将未编辑区域精确恢复为原图像素，支持羽化与全图去偏色。
- **编辑保色 (`H3ExactKeepTone`)**：基于参考图进行色调/亮度校正，防止编辑后偏色。

### 额外集成
- 顶部菜单栏集成 **释放显存 / 释放内存** 快捷清理工具（源自 QuickFree），不额外增加画布节点。

## 许可协议

详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。
