# 主题与动效

浮层异常先查实际挂载点的 `data-theme` 祖先、Host 和层叠上下文。跨组件语义归 UI，应用适配留在局部。改动时核对消费者和 Stories，覆盖嵌套主题、媒体与浮层。

应用负责持久化动效偏好。ShadowRoot 挂载时用 `bindMotionRoot` 同步，销毁时解绑。
