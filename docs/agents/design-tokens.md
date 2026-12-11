# 主题与动效的运行边界

- 核对浮层实际挂载点的 `data-theme` 祖先和层叠上下文。Teleport 不传递锚点的 CSS 继承链，原生 Dialog 在顶层。先检查 Host、CSS 层与变量作用域。
- 主题派生值在每个主题边界重新计算，见 [forms.css](../../packages/ui/src/styles/forms.css)。跨组件语义由 UI 维护，应用适配留在局部。变更时同步检查消费者与 Stories，覆盖亮暗、嵌套主题、媒体和浮层。
- 应用持久化动效偏好，ShadowRoot 用 `bindMotionRoot` 同步并在销毁时解绑。切换偏好时保持焦点、最终状态和操作能力。减少动效仍需保留清晰的加载反馈，包括 `Progress` 的加载循环。
