# UI 编码规范

适用于 `packages/ui` 和各应用的 UI 实现。优先使用语义化 HTML 与平台原生交互，daisyUI 和 Tailwind CSS 用于视觉表达。

## 界面文案

以下原则也适用于面向用户的文档。

- 默认不添加页面介绍、副标题、功能说明和卡片描述；只有文案能帮助用户操作、理解状态或避免错误时才添加。
- 标题、标签已经表达的信息，不再用一句话复述。
- 不写“轻松”“高效”“一站式”“为您提供”等空泛宣传。
- 文案只描述用户可理解的功能、操作、结果与必要限制。不使用内部维护术语（如重构、兼容分支、组件封装、状态同步机制），不把实现细节、设计理由或开发状态写进产品页面；维护与实现细节写入代码注释或开发文档。
- 不为填满留白而添加文字；优先删除整句，而非只缩短。
- 保留必要的输入要求、错误恢复提示和重要操作后果。
- 交付前逐条检查：“删掉这段文字会影响使用吗？”不会就删。

## 表单控件

### Input / Textarea

- 普通单行文本与多行文本输入统一使用包根导出的 `Input` / `Textarea`。它们默认使用不透明的主题表面，统一明暗主题、焦点、错误与禁用反馈，不使用阴影或背景滤镜。调用方使用 utility 调整布局，不另建输入背景、边框或焦点样式。文件选择、复选框和范围滑块仍使用对应的原生控件。
- 表单表面使用公共 `--ui-field-surface`（暗色中性灰、亮色浅灰），不直接使用页面底色 `base-100`。`--ui-field-border`、`--ui-field-border-hover` 与 `--ui-field-muted` 统一边框、悬停与禁用/只读表面；快捷键录制等应用自有输入控件也复用这些 token。偏好设置的中性信息块与分组使用同一表面，主题选中、录制与冲突状态保留独立反馈。
- Monkey 中已有外层轮廓的设置卡片与弹窗表单可使用 `app-field-soft` 预设：在控件或组合容器上仅去除静态边框，底色沿用公共 `--ui-field-surface`，不随承载背景叠色。目录、上传位置与种子选择等原生按钮使用 `app-field-choice`，与 Input / Textarea 共用不透明字段底色，并统一启用态悬停与禁用态表面；禁用时不对整个按钮叠加透明度。聚焦、错误与录制反馈仍由原控件负责，不在各调用方重复定义色值。
- Input 的 `variant` 为 `default / plain`，默认 `default`。当面板头部等外层已经拥有表面和轮廓时，使用 `plain`：背景透明、平直边缘、无静态边框，聚焦仅显示底部强调线，不叠加外扩光环；尺寸、原生输入语义与前后缀保持一致。Textarea 继续使用默认表面，不提供此变体。
- 默认表面的焦点轮廓宽度为 `2px`，向内偏移 `2px`，完整落在字段范围内；字段贴着滚动容器边缘时无需添加用于容纳外扩光环的留白。
- 两者的 `size` 均为 `xs / sm / md / lg / xl`，默认 `md`。Input 的 `shape` 为 `default / pill`，默认 `default`；搜索等胶囊形场景使用 `shape="pill"`。
- Input 的 `class / style` 作用于包含前后缀的外层，其余原生属性与事件（例如 `id`、`name`、`type`、`required`、`maxlength`、`disabled`、`readonly`、ARIA 和键盘事件）透传到 input。Textarea 的属性、事件及 `class / style` 均作用于原生 textarea，`rows` 等原生属性保持有效。
- 支持 `v-model` / `modelValue` 与 `update:modelValue`，也支持 `value / onInput`。`v-model` 保留原生文本输入与输入法组合输入语义；Textarea 的 Enter 保留换行语义。
- 通过 Input 的 `prefix / suffix` slots 组合图标、单位或按钮。装饰内容添加 `aria-hidden="true"`；清空等动作、可访问名称及动作自身的禁用状态由调用方管理。slot 内的 Button 不会自动缩放，按下表选择尺寸。
- 每个控件必须通过关联的 `<label>` 或 `aria-label` 提供可访问名称。调用方提供校验文案，用 `aria-invalid="true"` 声明错误，并用 `aria-describedby` 关联说明或错误；不依赖 placeholder 代替标签。
- 命令式聚焦或选中使用公开的 `InputHandle / TextareaHandle`：`focus(options?)`、`select()`；需要原生校验或选择范围时使用句柄的 `element`。不要依赖组件内部 DOM 层级或私有类。

默认宽度为容器的 `100%`，短字段由调用方用 `w-20` 等 utility 或有宽度的容器约束；表单与搜索可以直接填满可用空间。Textarea 使用原生 `rows` 决定初始高度，尺寸控制文字和留白密度，不用固定高度覆盖行数语义。

| 尺寸 | 单行高度 | 字号 / 行高 | 水平留白 | 圆角上限 | Textarea 垂直留白 | suffix Button 最大尺寸 | 使用场景 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `xs` | 24px | 12 / 16px | 8px | 6px | 3px | 不放 Button | 行内编辑、简短值 |
| `sm` | 32px | 14 / 20px | 10px | 8px | 5px | `xs` | 紧凑数字字段、菜单过滤 |
| `md` | 40px | 16 / 24px | 12px | 10px | 7px | `xs` | 默认表单、工具栏搜索 |
| `lg` | 48px | 16 / 24px | 16px | 12px | 11px | `sm` | 登录、主要输入、触屏操作 |
| `xl` | 56px | 18 / 28px | 20px | 14px | 13px | `md` | 预留给突出的输入入口 |

表中的高度与同尺寸 Button 对齐；Textarea `rows="1"` 时同高，每增加一行增加对应行高。默认形状的圆角取表中上限与主题 `--radius-field` 的较小值；Input 默认变体只有显式 `shape="pill"` 才使用胶囊形，`plain` 保持平直边缘。

### Select

- 单选菜单默认使用原生 `<select>`。
- 使用 daisyUI 时组合 `select appearance-none`，保持操作系统原生选项下拉。参考 [daisyUI 原生下拉示例](https://daisyui.com/components/select/#using-os-native-style-for-the-options-dropdown)。
- 每个 `<select>` 必须通过 `<label>` 或 `aria-label` 提供可访问名称。
- 公共样式入口统一非 `select-ghost` 下拉框的表面、边框、焦点与禁用反馈，与 Input / Textarea 使用相同 token；调用方不添加 `bg-base-100` 等背景覆盖。
- 只有在原生控件无法满足交互需求时，才使用自定义下拉。

## 视觉层级

- 避免“边框主义”：优先通过留白、对齐、字号、字重和文字颜色建立分组与层级。连续列表、搜索结果和面板内的小分组默认采用开放式排版，不为每个条目添加完整边框或嵌套卡片；也不以逐项底色、阴影替代边框制造同样的盒状堆叠。
- 边框与分隔线必须有明确用途，例如区分独立浮层、标识输入区域或分开密集且易混淆的内容；已有间距和标题足以区分时不再叠加。沿用公共组件必要的表面边界，保留键盘焦点、选中、错误等状态反馈，不为追求无边框而降低可辨识性。
- 全站采用不透明主题表面，不使用 Glass、背景模糊、内侧高光或透景材质。Dialog、Drawer 与 Popup 的 `panel` 材质统一使用公共 `ui-surface-panel`；Popup 的 `floating` 材质、右键菜单、下拉菜单、Tooltip、浮动控件容器与自绘菜单的真实表面统一使用 `ui-surface-floating`。两种表面默认均为不透明中性底色，暗色使用 `base-200`、亮色使用 `base-100`，统一轻描边与外阴影。公共 `--ui-surface-bg`、`--ui-surface-border` 表达实际承载色与边界；Dialog、NavigationStack 的沉浸式渐变与分隔线跟随实际表面。目录选择器等自带沉浸内容的表面可单独声明实际 `--ui-surface-bg`，例如文件浏览器以 `base-100` 承载主区、`base-200` 承载侧栏；仍复用公共边框、阴影与渐变，不复制材质配方。每个新嵌套表面重新采用主题默认色，不继承父表面的局部底色选择。媒体 `overlay` 使用不透明深色白字 `ui-surface-overlay`，在视频和封面等背景上保持稳定对比度。
- Dialog 与 Drawer 的遮罩统一消费公共 `--ui-modal-backdrop`，由主题选择中性黑色，暗色 alpha 为 `48%`、亮色为 `28%`；遮罩只压暗背景，不通过中性灰叠色抬亮暗色页面。显示、隐藏与嵌套栈仍由 Modal 行为拥有。
- 大屏（`sm` 起）Dialog 与 Drawer 外壳圆角上限为 `16px`；内部主卡片使用 `12px`，小分组、封面与普通文本操作按钮使用 `8px`，避免内外表面圆角同级。输入框沿用公共组件的尺寸圆角；头像、圆形图标按钮与明确的胶囊控件保留原有形状，紧凑视口保留原有圆角。
- 大屏普通 Popup、右键菜单、下拉菜单与复合面板外壳圆角上限为 `12px`，统一由 Popup 拥有，内部菜单容器不重复定义外壳圆角；ContextMenu、ActionMenu 与 ResponsiveMenu 的普通菜单项圆角上限为 `8px`，不改变其中 Button、Pill 或明确的圆形、胶囊控件。紧凑视口保持原有表面与菜单项圆角，移动端承载的 Drawer 继续沿用抽屉几何。
- 主要提交/授权动作使用 `Button color="primary" variant="solid"`，Dialog 底部取消操作统一使用 `ghost`；上传面板内暂停、继续与重试等次要动作使用 `soft`。危险操作使用 `error`，最终确认使用实色。选择头部的退出操作使用 `soft`、全选使用 `ghost`。Pill 的 `floating` 与 FloatingDock 默认的 `floating` 只负责不透明悬浮承载，内部按钮使用既有 `ghost / soft / solid` 表达操作层级，不恢复透景材质。MASTER 文件列表、星标、回收站与搜索结果页共用渐隐页头，常态页头工具栏与目录导航使用 `ghost`，底部分页与批量操作使用中性实心表面。文件浏览器复用 `DialogHeader` 的渐隐头部，工具栏与目录导航同样使用 `ghost`、分页使用 `solid`，底部取消与确认操作靠右。
- 页面背景使用 base-100，常驻导航使用 base-200 与轻边框。文件类型使用图形与克制的颜色表达，不借用 success 状态色。
- 路径、文件大小、时间、操作提示等次级正文使用 `ui-text-muted`，不要叠加文本透明度；可操作文案保持正常正文色。禁用态才使用禁用透明度。
- 上传操作按全局、分类、单文件分区；需要授权的来源使用独立提示区域，长名称允许换行，危险操作与恢复操作保持可辨识的层级。
