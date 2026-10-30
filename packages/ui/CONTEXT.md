# @115master/ui

面向 115Master 各应用的 UI 基础上下文。它定义可复用的视觉语义与交互契约，不承载任何应用专属集成。

设计与实现遵循 [UI/UX 设计原则](../../docs/agents/ui-ux-principles.md)；本 Context 持有术语与公共契约。

## Language

**UI 基础包**：
应用无关的视觉基础与 UI 契约集合；不能依赖 Monkey 的挂载节点、路由、GM API 或业务文案。
_Avoid_: Monkey 组件仓库、共享组件堆

**Design Token**：
为视觉决策命名的语义值，是主题、组件与材质共享视觉语言的最小单位。
_Avoid_: 魔法数、样式常量

**Motion Token**：
由 `--ui-ease-*` 公共 Token 承载的动效意图；standard 处理轻量状态变化，enter / exit 处理进入与退出，move 处理结构性几何变化，settle 处理快速抵达终点的反馈，snap 处理轻微越界回弹的吸附落位，linear 处理匀速过程。调用方按交互语义选择，不依赖数学曲线族、硬编码 timing function 或局部别名。
_Avoid_: Sine / Quint / Expo 命名、裸 cubic-bezier、应用曲线表、Token 适配层

**公共 Token**：
供应用、组件与材质共同消费的稳定语义值；已有语义直接沿用 daisyUI，只为缺失概念扩展 UI 命名空间。
_Avoid_: Token 别名、重复语义变量

**内部 Token**：
组件或材质内部的适配值，不构成消费方可以依赖的公共契约。
_Avoid_: 公共变量、主题 Token

**Token 提升**：
当局部视觉值出现第二个真实消费者或形成跨组件语义时，将其提升为公共 Token。
_Avoid_: 预设 Token、完整 Token 表

**层叠尺度**：
由 `--ui-z-*` 公共 Token 与同名 `ui-z-*` 工具类承载的全局 z-index 语义序列，分组件内（under/raised/cover）、页面（elevated/dropdown/header/fab/scrim/sheet）、全局浮层（host/progress/menu/toast/tooltip/dnd/watermark）三段；progress 有意低于浮层，非交互 watermark 位于普通文档最高层，Modal 走原生 top layer 不参与本尺度。
_Avoid_: 裸数值 z-index、组件私自定义层级

**浮层表面**：
由 UI Foundation 统一拥有的不透明表面。`ui-surface-panel` 用于 Dialog、Drawer 与 Popup 的 `panel` 材质；`ui-surface-floating` 用于 Popup 的 `floating` 材质、右键菜单、下拉菜单、Tooltip、浮动控件容器与自绘菜单的实际承载表面。两者默认均在暗色使用 `base-200`、亮色使用 `base-100`，统一轻边框与外阴影，不使用内侧高光或背景滤镜。媒体 `overlay` 使用不透明深色白字 `ui-surface-overlay`，在视频和封面等背景上保持稳定对比度。公共 `--ui-surface-bg` 与 `--ui-surface-border` 分别表达实际承载色和边界；内部渐变、标题栏与操作区分隔线随承载表面取值。目录选择器等自带沉浸内容的表面可声明实际背景，例如文件浏览器主区选择 `base-100`、侧栏使用 `base-200`；仍复用公共材质，不另写边框、阴影或渐变。新嵌套表面重新采用主题默认背景，父表面的局部选择只供其内容与渐变继承。
_Avoid_: Glass、透景材质、应用重复材质配方、菜单与控件共用材质覆盖

**表面连续性**：
同一界面区域在状态切换中保留唯一、连续的承载表面，仅让其内容与几何平滑变化，避免背景层数在过渡中改变。
_Avoid_: 表面交叉淡化、重复承载表面

**基础 Story**：
在 UI Storybook 中独立证明公共 token、材质或组件契约的 hermetic 场景。
_Avoid_: 应用 Story、集成演示

**父 Canvas**：
父 Story 在 Storybook 中供浏览和人工操作的初始场景；拥有唯一的 render、args 与 fixture，不自动执行会点击、输入、提交、移动焦点或改变可观察状态的交互。
_Avoid_: 测试后 Canvas、自动演示

**显式 Story 测试**：
以 `<Story>.test()` 附着到父 Story、只从 Manager 或包级浏览器测试入口运行的交互契约；与父 Canvas 共享场景，通过公开可观察结果证明行为。
_Avoid_: 状态改变型 play、平行测试 Story

**Storybook 测试矩阵**：
按所有权区分的真实浏览器门；UI 证明公共组件、主题与平台交互契约，Monkey 证明应用集成，不重复 UI 的基础矩阵。具体环境、命令与执行范围统一见[验证平台](../../docs/agents/verification.md#验证范围)。
_Avoid_: Manager 完整矩阵、Monkey 基础矩阵

**集成 Story**：
在应用 Storybook 中证明 UI 基础与应用组件、状态或运行环境正确组合的场景。
_Avoid_: 组件基础 Story、重复 Story

**Tooltip**：
在锚点获得悬停或键盘焦点时显示的非交互补充说明；内容不能承载完成任务所必需的信息或操作。实际内容表面统一使用浮层表面的 `floating` 配色与边界。
_Avoid_: Popover、菜单、可点击提示

**Context Menu**：
由坐标与受控 open 状态驱动的临时操作表面；统一负责 Popup Host、视口避让、滚动锁定、焦点循环、关闭语义与材质选择，默认使用 floating，媒体场景可选择 overlay；标准数据驱动操作使用 Action Menu，自定义菜单项内容由应用通过 slot 提供。
_Avoid_: 应用挂载节点、业务 Action 模型、页面内定位逻辑

**Action Menu**：
由应用无关的动作描述分组驱动、内部组合 Context Menu 的标准操作表面；统一负责菜单项语义、显隐、禁用态、语义色、前导内容、尾部提示、空组折叠、分隔线与选中关闭，调用方拥有业务动作和受控 open 状态。
_Avoid_: Monkey IconValue、业务 Action 继承、页面专属菜单渲染

**Headless DnD**：
应用无关的 Pointer Events 拖拽模块；DndRoot 拥有会话与跟随层，DndSource 负责激活阈值、payload 惰性求值和 click 抑制，DndTarget 负责命中、接收判断与投放，DndMonitor 只公开会话是否活跃。调用方通过 slot 保留真实 DOM，并拥有 payload、预览内容和领域投放规则。
_Avoid_: 文件拖拽适配、业务 payload 类型、应用挂载节点

**Responsive Menu**：
由锚点触发、按公共 sm 断点选择桌面 Popup Menu 或移动端 Modal Drawer 的临时操作表面；统一负责 Popup Host、Modal Host、定位、焦点、关闭语义，以及实际承载浮层表面的菜单圆角。桌面外壳圆角由 Popup 拥有，普通菜单项圆角上限为 `8px`；标题和菜单项内容由应用提供。
_Avoid_: App Modal Adapter、应用挂载节点、业务 Action 模型

**Responsive Panel**：
由锚点触发、按公共 sm 断点选择桌面非模态 Popup 或移动端 Modal Drawer 的临时复合交互表面；统一负责定位、焦点、关闭语义与标题，调用方拥有内容布局、控件语义以及完成时机。
_Avoid_: Responsive Menu、菜单项语义、业务面板

**Popup**：
位于原界面之上的非模态临时交互表面；可以锚定元素或视口坐标，不使外部内容 inert，也不进入原生 top layer。`material` 保留 `floating / panel / overlay / none`：`floating` 与 `panel` 使用对应的不透明中性浮层表面，`overlay` 使用不透明媒体深色白字表面，`none` 由调用方拥有表面。使用可见材质时，Popup 自身拥有紧凑语义圆角，大屏（`sm` 起）上限为 `12px`、紧凑视口上限为 `16px`；`none` 不强制表面几何。
_Avoid_: Modal、Tooltip、Toast、泛指所有浮层

**Popup Host**：
位于当前主题作用域内、供交互 Popup 脱离裁切上下文并共享关闭与焦点顺序的协调域。
_Avoid_: `#my-app`、Tooltip 容器

**Popup Stack**：
同一 Popup Host 内按实际打开顺序形成的非模态交互表面集合；栈顶优先处理 Escape 与外部点击。启用外部点击关闭时，首次点击只关闭栈顶 Popup，消耗按下、抬起和点击事件，不触发下层控件或关闭父 Modal；后续点击正常生效。Popup 不使页面 inert，也不加入 Modal Stack。
_Avoid_: Modal Stack、Tooltip 列表、Toast 队列

**公共 UI 契约**：
由包根命名导出、允许消费方稳定依赖的组件、样式模块、交互模块、服务与类型集合；组件包括 ActionMenu、Button、Input、Textarea、Pill、FloatingDock、Image、Empty、Progress、Pagination、SelectionHeader、StatusFeedback、Tooltip、ContextMenu、ResponsiveMenu、ResponsivePanel、DndRoot、DndSource、DndTarget、DndMonitor、Watermark、Header、HeaderStart、HeaderEnd、Popup、PopupHost、Modal、ModalHost、Dialog、DialogHeader、Drawer 与 NavigationStack，样式模块包括 Scrollbar，交互模块包括 useCollectionSelection、usePopupMonitor、useModalMonitor 与 useModalAdapter，服务固定为 createModalService 与 useModal，并公开与这些契约直接对应的 Props、尺寸、文案集、加载器、选项、结果、关闭原因、服务实例和句柄类型。内部 Popup Root、Modal Root、共享 Surface 实现、DnD provide/use、默认单例与内部文件路径不属于契约。
_Avoid_: 深层导入、默认导出

`useModalAdapter` 通过 `ModalAdapterEntry` 将外部渲染的阻塞表面接入共享 Modal Stack，要求祖先提供 `ModalHost`；UI 拥有栈、挂起恢复与焦点协调，调用方拥有外部表面的渲染和关闭实现。它是底层交互契约，应用路由与历史集成仍属于 Monkey。

**UI Namespace**：
UI 包所有非 daisyUI 类、CSS 变量与 data attribute 共享的 `ui` 前缀，用于隔离宿主页面级联。
_Avoid_: 无前缀类、`app-*`

**公共样式入口**：
由 UI 基础包提供的完整视觉基础入口；应用在其上追加专属样式，不重新定义共享主题或组件基础。
_Avoid_: 应用主题入口、重复 Tailwind 配置

**可编译样式入口**：
保留 Tailwind 与 daisyUI 指令、由消费方构建链统一处理的公共样式产物。
_Avoid_: 预编译 Tailwind bundle、应用插件配置

**Theme**：
将同一组语义 token 映射为 light 或 dark 视觉取值的命名模式；应用显式选择优先于系统偏好。
_Avoid_: dark class、应用颜色表

**最小迁移**：
以最小的完整组件集合切换所有权；集合内实现、测试、stories 与消费入口一起迁移，不以减少改动文件数为目标。
_Avoid_: 转发壳迁移、少改文件

**Modal**：
使外部内容暂时不可交互、要求用户先处理当前流程的行为容器；它协调焦点、蒙层、关闭与生命周期，但不规定内部采用 Dialog 或 Drawer 形态。Dialog 与 Drawer 的蒙层共享主题提供的公共 `--ui-modal-backdrop`，暗色为中性黑 `48%`、亮色为中性黑 `28%`，压暗背景而不抬亮暗色页面。
_Avoid_: Dialog、Drawer、Popup、全局 Modal 管理器

**Dialog**：
带标题、内容与操作结构的任务表面，适合命令、确认、输入、选择或聚焦流程；公共受控组件与 Modal 服务默认组合 Modal 行为、`panel` 浮层表面和沉浸式头尾渐变，按标题、描述与操作区的实际高度自动预留内容空间，紧凑视口内部呈现为 bottom sheet。头尾渐变随实际 `--ui-surface-bg` 取值。`immersive=false` 恢复普通布局；`inset=false` 将滚动与留白交给自带布局的内容。自定义沉浸式头部通过 Dialog Header 组合，不复用内部结构类；非阻塞临时交互使用 Popup 组合对应内容。
_Avoid_: Modal、Drawer、Modal 服务、路由弹窗

**Dialog Header**：
Dialog 内自定义沉浸式头部的公共组合表面；统一拥有紧凑视口手柄安全区、吸附定位、层叠顺序与顶部羽化，调用方只提供标题、导航或工具内容。
_Avoid_: 页面 Header、应用渐变、`.ui-dialog__top` 深层样式复用

**Drawer**：
从视口边缘进入且不预设业务结构的表面，适合保留原页面上下文并承载调用方自己的完整内容；外壳使用 `panel` 浮层表面。概念上不必然阻断页面，但公共受控组件与 Modal 服务默认组合 Modal 行为，非阻塞边缘内容不进入 Modal Stack。
_Avoid_: Modal、持久侧栏、Dialog

**Modal Host**：
单个 Vue 应用内所有 Modal 的共享协调域；一个 Modal 只属于一个 Host，一个 Host 对应一条严格后进先出的 Modal Stack，并承载命令式 Modal 条目。Host 在新栈顶进入前串行退场并挂起父表面，在栈顶关闭后恢复父表面，调用方不协调这些过渡。
_Avoid_: 全局 Modal 管理器、Dialog Host、Popup Host

**Modal Stack**：
同一 Modal Host 内按实际打开顺序形成的阻塞流程集合；栈顶独占原生 top layer、交互与蒙层，祖先保留状态但处于挂起状态。新栈顶只在父表面完成退场后进入，关闭后反向恢复父表面，普通关闭严格按后进先出结算，焦点沿打开链返回。
_Avoid_: Navigation Stack、Popup Stack、调用方层级

**Navigation Stack**：
应用无关、由状态驱动且不拥有 Popup 或 Modal 的内容导航栈；统一标题栏、安全区、内容滚动、返回与关闭意图和方向感知转场。调用方选择 Popup、Dialog 或 Drawer 语义，并拥有页面标识、层级、导航状态、业务内容与本地化文案；`size` 为 `sm / md`，默认 `md` 保持标准布局，`sm` 用于紧凑浮层，标题为 14px、头部图标为 18px，内容与 actions 上下留白为 8px、左右为 16px；标题栏按钮上下留白为 4px、左右为 8px，使头部图标与内容的左右对齐线一致，返回和关闭操作保留 36px 点击区，普通标题栏按钮通过 4px 透明边框将状态底色内缩为 28px，底色圆角为 8px；标题栏最小高度为 44px 加顶部安全区及分隔线。`showHeader` 默认为 `true`；设为 `false` 时隐藏整个标题栏及其占位，关闭由外层表面负责。紧凑模式的内容按滚动视口可用宽度布局，滚动条单独占位，不侵占内容右侧留白。固定高度表面可通过 `fill` 让内容区占满剩余空间，`immersive` 则让标题栏以渐变保护的浮动表面覆盖在连续滚动内容上，按所选尺寸预留标题栏空间；底部 actions 仍由外层 Dialog 或 Drawer 拥有。
可通过公共 CSS 变量 `--ui-navigation-stack-content-inset-block` 设置滚动视口外侧的上下间隔（默认 `0px`），使长内容滚动时仍与头部和底部操作区保持距离；该间隔不改变页面内部的左右留白。
`edgeFade` 默认为 `false`；启用后仅对仍有可滚动内容的边缘显示透明渐隐，到达顶部或底部时取消对应边缘的渐隐，无需滚动时完整内容保持清晰。滚动、页面切换和内容或视口尺寸变化都会同步端点，不覆盖头部或底部操作区。公共 CSS 变量 `--ui-navigation-stack-content-fade-size` 控制渐隐范围，默认 `1rem`。
_Avoid_: Modal Stack、设置面板、路由容器、模态外壳

**Modal 服务**：
由 UI 基础包提供的应用无关命令式协调层，将配置对象形式的 alert、confirm、prompt、自定义 Dialog 或显式 Drawer 流程转换为同一 Modal Stack 中的条目。Dialog 流程默认采用沉浸式布局、自动内容留白与主次分明的操作按钮（确认 solid、取消 ghost），遵循公共 Dialog 的 `immersive` 和 `inset` 选项；确认按钮默认使用 primary，可通过 `confirmColor` 指定语义色（如删除操作使用 error）。
Prompt 的 `inputClass` 作用于完整 Input 字段表面或原生 Textarea，供单次调用调整布局或使用应用样式；不改变输入、焦点、校验与提交语义，缺省时保留默认字段样式。
_Avoid_: Popup 服务、Dialog Host、路由弹窗服务

**Modal 服务实例**：
由工厂为一个应用、Story 或测试创建的独立命令式 Modal 状态与操作集合；它由对应 Modal Host 承载。
_Avoid_: 全局 Modal、共享容器 fallback

**App Modal Adapter**：
由应用包装 Modal 服务实例的集成层，为配置对象增加路由历史等应用能力。
_Avoid_: UI Modal 服务、router-aware Modal

**Dialog 文案集**：
应用在创建 Modal 服务实例时提供的默认操作与提示文案，可由单次调用覆盖。
_Avoid_: UI 内置中文、UI 内置英文

**Dialog Outcome**：
命令式 Dialog 结束时的正常结果；确认、提交或取消由返回值区分，取消不属于异常。
_Avoid_: 取消异常、关闭 reject

**Dialog Close Reason**：
描述自定义 Dialog 结束路径的结构化原因，用于应用适配和可观察生命周期；Escape 与蒙层关闭分别记录为 escape 与 backdrop，且在 pending 期间不响应。
_Avoid_: 关闭布尔值、DOM 事件猜测

**Dialog Enter Confirmation**：
命令式 Dialog 默认将弹窗内的 Enter 解释为确认，即使焦点位于取消按钮；单次调用可通过 `confirmOnEnter: false` 关闭。输入法组合输入不触发确认，多行文本与可编辑区域保留 Enter 编辑语义。
_Avoid_: 页面级 Enter 监听、取消按钮抢占默认确认

**Dialog Transition**：
由 CSS 状态驱动的打开与关闭过程；opened 和 closed 在真实过渡结束后结算，并以计算样式时长作安全兜底，减少动态效果偏好下立即完成。
_Avoid_: 固定延时销毁、动画猜时

**Dialog Renderable**：
命令式 Dialog 配置可接受的静态文本、Vue 节点或响应式渲染函数。
_Avoid_: Component 特判、任意 content

**Prompt Dialog**：
Modal 服务提供的单字段 Dialog 输入流程；输入具备可见或辅助技术可读的标签与必填错误。启用 `confirmOnEnter` 时，单行 Enter 提交，多行 Enter 换行且 Ctrl/Cmd+Enter 提交；关闭后仅保留按钮确认。首批契约只支持原生输入约束，复杂校验与多字段表单使用自定义 Dialog。
_Avoid_: 静默校验、通用表单引擎

**Button**：
始终以原生按钮语义执行动作的控件；视觉变体只改变外观，不承担导航。操作层级使用现有标准变体表达，不提供 Glass 变体。
_Avoid_: 链接按钮、router button

**Input**：
保留原生单行文本输入语义的公共控件；统一 light / dark 表面、尺寸与焦点、错误、禁用反馈，不使用阴影或背景滤镜。`variant` 为 `default / plain`，默认 `default` 使用不透明表面；`plain` 用于外层已有表面与轮廓的嵌入场景，背景透明、边缘平直，无静态边框和外扩焦点环，聚焦仅显示底部强调线。默认填满容器；`size` 为 `xs / sm / md / lg / xl`，默认 `md`，高度分别为 `24 / 32 / 40 / 48 / 56px`，与同尺寸 Button 对齐。`shape` 为 `default / pill`，默认 `default`，控制 default 变体的外形；`prefix / suffix` slots 承载调用方的装饰或动作，调用方选择能容纳于字段内的按钮尺寸。`class / style` 作用于组合外层，其余原生属性与事件透传到 input；支持 `v-model` 与 `value / onInput`。调用方拥有可访问名称、校验文案及 `aria-invalid / aria-describedby`。公开 `InputProps / InputSize / InputShape / InputVariant / InputHandle`，句柄提供原生 `element` 与 `focus / select`。
_Avoid_: daisyUI 输入类组合、内置搜索业务、表单校验引擎、DOM 查询句柄

**Textarea**：
与 Input 默认变体共享不透明表面、尺寸密度及状态反馈的原生多行文本控件；不提供 plain 变体。默认尺寸 `md`，默认填满容器，`rows` 决定初始行数，一行时与同尺寸 Input / Button 对齐，Enter 保留换行语义。属性、事件及 `class / style` 均作用于原生 textarea，支持 `v-model` 与 `value / onInput`；调用方拥有行数、布局、可访问名称和校验文案。公开 `TextareaProps / TextareaSize / TextareaHandle`，句柄提供原生 `element` 与 `focus / select`。
_Avoid_: 富文本编辑器、自动提交、内置表单校验、应用独立输入材质

**Progress**：
固定在视口顶缘、由 active 状态驱动的页面级 indeterminate 加载反馈；只承担不占布局的视觉提示，调用方仍负责为内容区域声明 busy 语义。
_Avoid_: 确定进度条、布局内进度、业务加载状态

**Empty**：
应用无关的居中空状态占位；展示调用方提供的字符串说明，支持标准尺寸、装饰图片、可隐藏的视觉区以及操作内容，图标通过 slot 注入。
_Avoid_: 应用图标 registry、内置业务文案、集合状态管理、错误与加载反馈

**Pagination**：
应用无关的受控分页导航；统一响应式页码布局、跳页输入与每页数量选择，调用方拥有当前状态、总数、本地化文案及状态变更。`variant` 为 `ghost / solid`，默认 `ghost` 由调用方提供承载表面；`solid` 将控件收拢到同一个无边框、无阴影的中性实心表面，当前页通过相邻色阶和字重标记。
_Avoid_: Pill 表面、数据请求、查询状态、内置业务文案、应用分页 store

**StatusFeedback**：
应用无关的居中语义状态反馈；展示调用方提供的字符串消息，支持 status、标准尺寸以及由 callback 与 label 成对配置的重试、关闭和详情操作，图标通过 slot 注入。
_Avoid_: Error 对象格式化、播放器错误码解释、剪贴板或弹窗副作用、应用图标注册表、内置业务文案、应用状态管理

**SelectionHeader**：
应用无关的选择模式页面头部；展示调用方提供的选中数量与退出文案，按回调提供带淡入淡出过渡的全选操作，并由调用方通过 allSelected 控制其隐藏。操作默认靠左，`align="end"` 时整组放在头部右侧。退出按钮统一使用 `soft`，全选按钮统一使用 `ghost`；承载表面由页面拥有，不再提供材质变体。图标通过 slots 注入，不管理选择状态。
_Avoid_: 选择状态管理、应用图标 registry、内置本地化文案、业务操作集合

**Collection Selection**：
应用无关的集合选择交互模块；调用方通过一个 selection adapter 提供集合状态，并提供条目、稳定键、容器与默认激活行为。模块统一管理 Shift/Ctrl 多选、长按、框选、边缘自动滚动、右键选择与键盘快捷键，所有选择变更都写回同一个 adapter。
_Avoid_: 文件或标签业务状态、复选框 DOM 查询、调用方手写选择手势、应用级框选样式

**Pill**：
呈现胶囊几何的信息、组合布局或导航容器；不执行按钮动作。`variant` 为 `plain / soft / floating`，`floating` 使用公共不透明悬浮表面。
_Avoid_: 胶囊按钮、Badge

**FloatingDock**：
由 `contentKey` 驱动显隐与内容身份的连续表面；`variant` 为 `plain / floating`，默认 `floating` 使用公共不透明悬浮表面，页面已有承载表面时使用 `plain`。统一负责表面进入退出、内容切换与 ResizeObserver 尺寸过渡，页面负责定位、对齐和背景羽化；`plain` 下表面也由页面拥有。
_Avoid_: 页面底栏定位器、业务操作栏、表面交叉淡化

**Header**：
应用无关的吸附式页面头部外壳；随根滚动渐显衬底，并通过 HeaderStart 与 HeaderEnd 组合可收缩主内容和不收缩尾部操作。应用拥有业务内容，并可通过 `--ui-header-offset` 与 `--ui-header-gutter` 调整页面集成几何。
_Avoid_: 业务导航栏、路由头部、应用间距变量

**Image**：
应用无关的图片状态容器；管理原生图片与注入式 loader 的加载、过期请求中止、资源释放、懒加载、骨架和错误回退。调用方拥有尺寸、替代文本、图片来源适配与自定义回退。
_Avoid_: GM 请求、Referer、缓存与压缩策略、业务图片来源、图片预览器、应用图标 registry

**Watermark**：
在内容区域上方重复铺陈文本身份标记的装饰性组件；不拦截内容交互或进入无障碍树，只用于降低随意传播意愿，不构成数据保护边界。
_Avoid_: 权限控制、数字版权管理、可交互遮罩

**Scrollbar**：
基于浏览器原生滚动行为的沉浸式滚动条样式模块；通过 `scrollbar(size)` 一次获得基础类与 `xs / sm / md / lg / xl` 尺寸类，可作用于单个滚动容器或整个子树；统一负责透明轨道、沿滚动轴的容器安全内缩、主题对比度与悬停／拖动状态，不改写原生滚动交互。默认轨道首尾各内缩 `0.5rem`，拥有悬浮头尾内容的容器可通过 `--ui-scrollbar-track-inset-start / end` 覆盖；沉浸式 Dialog 自动使用实际头尾高度，滑块长度仍由浏览器按内容比例计算。
_Avoid_: 业务包装容器、全局无选择器滚动条、自定义拖拽滚动实现

`scrollbar(size, 'native')` 使用标准 CSS 的原生绘制路径，让滑块可独立于主线程的虚拟列表渲染更新；`xs / sm / md` 映射为 `thin`，`lg / xl` 使用系统默认宽度，轨道几何由浏览器拥有，不支持自定义首尾内缩。默认 `styled` 保留既有精确尺寸与轨道内缩；不支持标准属性的浏览器仍使用既有样式。
