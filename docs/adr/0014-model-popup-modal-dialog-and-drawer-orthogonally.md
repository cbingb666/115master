# Popup 与 Modal 表达交互行为，Dialog 与 Drawer 表达表面语义

`@115master/ui` 将 Popup 定义为非模态临时交互表面，将 Modal 定义为阻断外部操作并进入严格 LIFO Stack 的行为容器；Dialog 表达确认、输入、选择等结构化任务，Drawer 表达从边缘进入的无业务结构表面。概念上 Dialog 与 Drawer 不等同于 Modal；公共受控组件和 Modal 服务为统一产品交互默认组合 Modal 行为，明确允许外部交互的临时内容进入 Popup 域而不进入 Modal Stack。UI 以 Popup Host 和 Modal Host 分别协调两个交互域，命令式 Modal 条目直接由 Modal Host 承载；新 Modal 进入前，Host 先将当前栈顶退场并挂起，栈顶关闭后再恢复父 Modal，因此任意时刻只有一个 Modal 位于原生 top layer。响应式 presentation、焦点、关闭、手势、断点切换和这套挂起／恢复时序都留在 UI 内部；相比把四者建模为互斥组件或让应用在 Dialog/Drawer 间按断点分支，这避免了语义混淆、重复栈和调用方响应式知识，同时保留 Tooltip、Toast 与 HUD 等非交互反馈的独立生命周期。
