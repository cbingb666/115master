# 普通浮层使用不透明表面，与 Glass 控件分开

后续调整：本文保留 Button、Pill 与媒体场景 Glass 材质的选择由 [ADR-0016](0016-remove-glass-material.md) 取代；普通浮层、遮罩与所有权决策继续有效。以下保留原始决策。

`@115master/ui` 统一拥有普通浮层的背景、边界与阴影。Dialog、Drawer 与 Popup 的 `panel` 材质使用 `ui-surface-panel`；Popup 的 `floating` 材质、右键菜单、下拉菜单、Tooltip 与自绘菜单的真实承载表面使用 `ui-surface-floating`。两种表面默认均在暗色使用不透明 `base-200`、亮色使用不透明 `base-100`，以稳定的中性表面区分页面与浮层，使用轻描边与外阴影，不添加内侧高光或背景滤镜。公共 `--ui-surface-bg` 与 `--ui-surface-border` 表达实际承载色和边界，供 Dialog、NavigationStack 等内容结构的沉浸式渐变和分隔线使用。目录选择器等自带沉浸内容的表面可选择实际背景：文件浏览器以 `base-100` 承载主区、`base-200` 承载侧栏，仅声明实际背景，边界、阴影与渐变继续由公共层拥有。每个新嵌套表面重新采用主题默认背景，使父表面的局部选择只影响其自身内容与渐变。

Dialog 与 Drawer 的遮罩统一消费主题提供的公共 `--ui-modal-backdrop`，暗色为中性黑 `48%`、亮色为中性黑 `28%`。采用中性黑压暗背景，避免中性灰遮罩在暗色页面上泛白；遮罩的显示、过渡与嵌套协调仍由 Modal 行为拥有。

Popup 的 `material` API 保留 `floating / panel / overlay / none`；媒体 `overlay` 继续使用深色白字 Glass，`none` 继续由调用方拥有表面。Button、Pill 与播放器常驻控件的 Glass 材质保持独立。相比全局修改 Glass 或在各应用覆盖浮层，这增加了一组明确的表面语义，但能稳定普通浮层的明暗底色与视觉层级，同时避免改变控件状态材质和媒体场景对比度。本决策取代 [ADR-0004](0004-ui-owns-dialog-primitive-and-service.md) 中 Dialog 外壳采用 panel Glass 的视觉选择，不改变浮层行为、结构或生命周期的所有权。
