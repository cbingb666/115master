# Design Token 规范

用于本项目视觉样式的实现与评审。基于现有 Tailwind CSS 4、daisyUI 5 与 `@115master/ui`，具体版本以 [lockfile](../../pnpm-lock.yaml)为准。本文维护选择规则与扩展边界，变量值、组件接口和状态示例以源码与 Stories 为准。

## 使用顺序

1. 先查[公共组件](../../packages/ui/src/index.ts)及相关 Stories；已有组件通过公开属性表达颜色、尺寸、形状和状态，例如 `<Button color="primary" size="sm">保存</Button>`。
2. 需要组合布局或自定义样式时，先选 daisyUI 语义 Token 与 Tailwind 尺度，再查项目补充的材质、动效和层级。不要根据名称猜测变量或工具类是否存在。
3. 现有能力不满足时，判断是局部参数还是跨组件语义，再按本文的扩展规则处理。不要为单个页面调整全局主题。

## 来源与分工

应用通过 `@115master/ui/styles.css` 消费[统一样式入口](../../packages/ui/src/styles/index.css)，不重复注册 Tailwind / daisyUI 或复制主题定义。Monkey 的实际入口见 [main.css](../../apps/monkey/src/styles/main.css)。

| 层次 | 负责什么 | 定义与示例 |
| --- | --- | --- |
| daisyUI 主题 | 语义颜色、圆角、控件尺寸基准、边框与效果参数 | [themes.css](../../packages/ui/src/styles/themes.css)、[Theme Story](../../packages/ui/src/stories/Theme.stories.ts) |
| Tailwind 基础尺度 | 间距、排版、布局与响应式工具类 | 统一样式入口导入的 Tailwind 默认主题；不另建同义尺度 |
| UI 跨组件语义 | 动效曲线、层叠、次级正文、共享表面、表单材质与加载反馈 | [tokens.css](../../packages/ui/src/styles/tokens.css)、[surface.css](../../packages/ui/src/styles/surface.css)、[forms.css](../../packages/ui/src/styles/forms.css)、[loading.css](../../packages/ui/src/styles/loading.css) |
| 组件局部参数 | 尺寸计算、内部状态与动画编排 | 对应组件实现与 Stories；不默认作为跨组件契约 |

`--ui-*` 是项目命名空间，不代表其中所有变量都是公共 Token。普通 CSS 变量也不会自动生成 Tailwind 工具类；例如 `ui-text-muted` 和 `ui-z-*` 在 `tokens.css` 中显式定义，其他变量可在 CSS 中用 `var(...)` 引用。

## daisyUI 与 Tailwind 的使用规则

### 颜色与主题

- 本项目关闭 daisyUI 内置主题集合，在 `themes.css` 定义自己的 `light` / `dark`。不要用官网同名主题的色值替换项目定义，也不要沿用旧版变量名或自行包装 `oklch(var(...))`；当前 `--color-*` 已是完整颜色值。
- 普通页面使用 `bg-base-100`、`bg-base-200`、`bg-base-300` 与 `text-base-content`；主操作和强调按意图选择 `primary`、`secondary`、`accent`，状态色使用 `info`、`success`、`warning`、`error`。`neutral` 不是次级文字色，`secondary` 也不等于次要操作；操作强调程度由组件变体和上下文决定。
- 实色背景与对应前景配对，例如 `bg-primary text-primary-content`。`*-content` 表示该背景上的内容色；透明、soft、outline 等变体优先交给组件处理，不机械套用实色前景。
- 主题相关颜色优先使用语义工具类或 `var(--color-*)`，不以 `blue-500`、固定灰阶或逐元素的亮暗色分支替代主题。媒体内容、用户自选颜色等确有固定颜色语义时，可局部使用，并保证实际背景上的可辨性。执行 UI 验证时检查实际效果。
- 修改主题语义时同时检查亮暗定义和对应前景；涉及主题派生值时保留主题边界上的重新计算，不能只在 `:root` 计算一次后让所有嵌套主题继承。

### 形状、尺寸与组件

- 语义圆角沿用 `--radius-selector`、`--radius-field`、`--radius-box` 及 `rounded-selector`、`rounded-field`、`rounded-box`。已有组件可能根据尺寸约束实际圆角，不应为对齐主题值而移除这些约束。
- `--size-selector`、`--size-field` 是控件尺寸基准，不是最终宽高，也不是页面间距尺度；控件优先使用公开 `size` 属性。`--border`、`--depth`、`--noise` 沿用 daisyUI 语义，不为单个组件改写全局值。
- 布局与排版优先使用 Tailwind 尺度，如 `gap-2`、`p-4`、`text-sm`、`leading-6`；内容驱动的几何、视口计算和局部参数可使用有依据的任意值，不要求把每个数值提升为全局 Token。
- 公共组件的视觉变体通过属性选择，不额外叠加冲突的 daisyUI 修饰类。未封装的控件可沿用项目已有 daisyUI 用法，例如原生 `select`；应用专有适配见 Monkey 的 [daisy-overrides.css](../../apps/monkey/src/styles/daisy-overrides.css)。不要假定 UI Foundation 的每个组件都是 daisyUI 包装，也不要将 daisyUI 内部状态变量当作公共组件接口。

## 项目补充语义

### 表面与表单

- 任务面板与通用弹窗（含设置、目录选择器）默认使用 `ui-surface-panel`（背景为 `--ui-surface-neutral-bg`），其中的侧边栏或次级容器使用 `--ui-surface-subtle-bg`（可直接写 `bg-(--ui-surface-subtle-bg)`，浅色主题为 `base-200`，深色主题为较浅的 `base-300`）。需要页面底色的弹窗可选用 `ui-surface-canvas`（背景为主题的 `base-100`）；临时浮层用 `ui-surface-floating`，媒体上的固定深色表面用 `ui-surface-overlay`。
- 这些材质同时设置背景、文字颜色、边框和阴影，示例见 [Surface Story](../../packages/ui/src/stories/Surface.stories.ts)。Dialog 和 Modal Service 提供 `material` 属性，可选 `canvas` 或 `panel`，默认 `panel`。应用通过该属性选择材质，不覆盖内部材质变量。
- 普通主题表面的次级正文优先使用 `ui-text-muted`（`--ui-content-muted`），避免重复叠加透明度。媒体表面按其前景契约处理，不能直接套用可能来自亮色主题的次级文字色。
- `--ui-field-surface` 与 `forms.css` 中的边框、悬停、不可用及 `.toggle`、`.range` 派生值组成共享表单材质。表单控件优先复用 `Input`、`Textarea`、`Switch`、`Select` 与 `SegmentedControl`，分组和设置行优先复用 `FieldGroup`、`FieldRow`、`SliderRow` 与 `ActionRow`，避免在页面重新配一套状态色或重复行结构。
- `FieldGroup` 在分组卡片内默认将 `--ui-field-border` 与 `--ui-field-border-hover` 设为透明，使内嵌控件无外框。可点击的导航、链接与操作行使用 `ActionRow`，它在 `FieldGroup` 内铺满卡片宽度，首尾圆角随分组自适应。`SliderRow` 通过 `--ui-slider-label-width` 与 `--ui-slider-value-width` 对齐同组滑杆。
- `--ui-modal-backdrop` 是模态遮罩颜色；面板背景与遮罩承担不同职责，不互相替代。共享材质变量的具体作用域以声明位置为准，不将局部 `--ui-surface-*` 当作根级默认值。
- `--ui-state-hover` 和 `--ui-state-pressed` 是基于控件当前文字颜色的半透明交互层，用于透明背景控件；公共 Button 的 ghost 变体已使用。它们在使用处解析 `currentColor`，因此媒体表面必须先设置可读的前景色。选中状态应与所属控件底板配色，不直接借用这些瞬时状态。

### 动效与层叠

- 动效按交互意图选择 `--ui-ease-*`，含义和示例见 [Motion Story](../../packages/ui/src/stories/Motion.stories.ts)与 `tokens.css` 注释。不在调用处硬编码 `cubic-bezier`；时长、延迟与编排留给场景，减少动态效果时保留最终状态与操作能力。
- 动画偏好通过 UI 包根的 `setMotionPreference('system' | 'reduce' | 'standard')` 设置，显式选择优先于系统；持久化由应用负责。脚本使用 `useReducedMotion()`，样式使用统一的 `motion-reduce:` / `motion-safe:` 或 `@variant motion-reduce`，不另行读取系统偏好。独立编译的样式需引用公共样式定义；ShadowRoot 内部根使用 `bindMotionRoot(root)` 同步，并在销毁时解绑。标准模式保留原始动画形态。减少模式去除非必要位移、缩放和装饰循环。必要加载反馈必须保持可辨识；`Progress` 在加载期间保留原有循环，其他加载反馈可使用慢速动画或局部透明度脉冲。切换偏好时须安全结束过渡并保留加载状态、焦点及操作能力。
- 层叠按组件内、页面、全局角色选择 `ui-z-*` 或对应的 `--ui-z-*`，完整角色见 [Token Story](../../packages/ui/src/stories/Token.stories.ts)。禁止用裸写 z-index 数值或 `z-50`、`z-[9999]` 绕开语义尺度。
- 先检查 stacking context、挂载位置和现有浮层机制，再调整层级。普通 z-index 不能跨越祖先的层叠上下文，也不能盖过原生 top layer；Dialog 等已有浮层应沿用组件机制。

## 作用域与覆盖

- 主题由 `data-theme` 边界控制，Monkey 的选择与同步见 [theme.ts](../../apps/monkey/src/utils/theme.ts)。普通组件继承所在区域的主题，不自行读取系统偏好决定配色，也不假定 Tailwind `dark:` 与该边界自动一致。
- 浮层需核对实际挂载节点的主题祖先，复用现有 Host 和挂载入口；[Popup](../../packages/ui/src/components/Popup/Popup.tsx) 不会自动复制锚点祖先的局部主题，Vue 组件父子关系不决定 Teleport 后的 CSS 继承。
- 定制顺序为公开属性、明确支持的 CSS 变量、必要的局部实现调整。覆盖前查看变量声明、消费位置和 Stories，限制在目标作用域。公共组件与跨组件材质由 UI Foundation 维护，不通过应用全局选择器修改其内部状态变量；无公共契约的 daisyUI 控件适配留在应用侧。
- 新的主题派生变量参考 `forms.css` 的 `:root, [data-theme]` 处理方式；组件计算变量保留在组件作用域。只定义 `var(...)` 别名不足以保证嵌套主题重新解析。
- 不通过提高选择器权重或 `!important` 掩盖样式来源问题。先核对 CSS layer、变量作用域和组件变体；daisyUI 适配如原生 select 的覆盖方式见 `forms.css`，不要无条件复制到其他组件。

## 新增、变更与验证

- 先检索同义 Token 和现有消费者。已有 daisyUI 语义直接复用，不新增 `--ui-primary` 等重复别名；相同数值不等于相同语义，不同数值也不必然需要新 Token。
- 新的跨组件概念放在 UI Foundation，按角色命名并说明用途、作用域和消费方式。主题相关值进入 `themes.css` 并覆盖亮暗主题；无关主题的共享常量进入 `tokens.css`；派生材质与局部参数留在对应样式中。业务专用值留在应用侧。
- 新增 CSS 变量时明确调用方直接引用还是需要工具类；需要工具类时遵循现有 `@utility` 等实现方式，不假定命名会自动生成类。同步受影响的 Foundation / 组件 Stories；重命名或移除时检索并更新消费者。
- 验证 UI 时检查受影响的代表性主题、状态、材质或动画条件，涉及嵌套主题与浮层作用域时覆盖对应场景。

## 按需参考

- 查询 daisyUI 组件类名、修饰类或组合用法时，使用[项目内 daisyUI Skill](../../.agents/skills/daisyui/SKILL.md)及其相关引用（[官方来源](https://daisyui.com/docs/skill/)）。它提供通用库用法；本项目的组件复用、主题定义与所有权边界仍按本文执行。
- 主题机制参考：[daisyUI 颜色](https://daisyui.com/docs/colors/)、[daisyUI 主题](https://daisyui.com/docs/themes/)、[Tailwind 主题变量](https://tailwindcss.com/docs/theme)。

外部资料按需读取，不要求每次 UI 修改都加载完整 Skill；其中的安装或升级示例不作为现有项目的默认步骤。实际可用能力以仓库锁定版本和项目定义为准，采用示例前先核对兼容性。
