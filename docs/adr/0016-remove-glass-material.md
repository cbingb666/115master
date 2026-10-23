# 全站采用不透明表面，移除 Glass 材质

所有界面停止使用透景背景、背景模糊与内侧高光。移除公共 `glass.css`、`--ui-glass-*` Token、Glass Story 与 Button、Pill 的 `glass-*` 变体，不保留兼容别名；所有应用消费者与文档同步迁移，避免旧入口继续生成另一套视觉语言。

`@115master/ui` 继续统一拥有表面的背景、边框与阴影。`ui-surface-panel` 与 `ui-surface-floating` 沿用 [ADR-0015](0015-separate-overlay-surfaces-from-glass.md) 的不透明主题中性表面；媒体 `overlay` 改用不透明深色白字 `ui-surface-overlay`，在视频、封面和明暗主题下保持稳定对比度。每个表面仍拥有自己的实际 `--ui-surface-bg` 与 `--ui-surface-border`，内部渐变与分隔线跟随该表面。遮罩继续使用独立的 `--ui-modal-backdrop`；显示隐藏动画、背景羽化和行为状态的透明度不承担透景材质职责。

操作按钮使用既有标准变体，以 `ghost / soft / solid` 表达操作层级。Pill 的 `variant` 收敛为 `plain / soft / floating`，FloatingDock 收敛为 `plain / floating` 且默认 `floating`；两者的 `floating` 使用公共不透明悬浮表面。SelectionHeader 不再提供材质变体，退出操作统一使用 `soft`、全选操作使用 `ghost`，承载表面由页面拥有。播放器常驻控制组、状态提示、登录卡片、Toast 与应用浮动操作同样迁移，不保留媒体或持久控件的 Glass 例外。

本决策取代 ADR-0015 中保留 Glass 控件和媒体材质的选择，并移除 [ADR-0003](0003-ui-owns-public-style-pipeline.md) 中首版 `glass.css` 样式模块。公共样式管线、包边界、表面连续性、Popup 与 Modal 行为、几何与可访问性约束继续由原层拥有。相比只调低模糊或覆盖背景，这会收窄公开变体和 Token 契约，但能移除透景配方及其嵌套滤镜规则，让应用和 UI Foundation 共享一致的不透明表面。
