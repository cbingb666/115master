---
name: design
description: UI 设计与实现指引。当用户要求设计 UI、创建组件、修改样式、选择配色、定义动效时使用此 skill。这是项目 UI 设计的唯一真理来源。
---

# Design Skill

本 skill 编码了项目的设计语言规范（来源：`design.md`），并桥接到项目现有的 Tailwind CSS v4 + DaisyUI v5 技术栈。**所有 UI 决策必须以此为权威依据。**

---

## 1. 核心原则

1. **Calm, not loud** — 暖色中性灰为主，单强调色点缀，避免视觉噪音
2. **Editorial hierarchy** — Serif 用于标题展示，Sans 用于 UI 正文，Mono 用于代码；三族字体，严格分工
3. **Quiet surfaces** — 1px 边框 + 微妙背景色差来分隔层次，不用浓重阴影
4. **Honest materials** — 禁止玻璃态、霓虹渐变、伪 3D 效果
5. **Generous whitespace** — 区块间距充足（96-128px），文本行宽受限（≤80ch）

**如何落实**：每做一个 UI 决策，回到这 5 条检视——当前方案是否符合每一条？

---

## 2. 颜色系统

### 2.1 灰度色阶（21 步，warm-tinted yellow-green）

所有灰度都带极轻微的黄绿色温。步进为 50。

| Token | Hex | 用途 |
|---|---|---|
| `gray-000` | `#fff` | 纯白（仅在 theme-accent 场景） |
| `gray-050` | `#faf9f5` | 页面背景（light 模式主色） |
| `gray-100` | `#f5f4ed` | 卡片背景（light 模式次级） |
| `gray-150` | `#f0eee6` | hover 背景 |
| `gray-200` | `#e8e6dc` | 微妙边框 |
| `gray-300` | `#d1cfc5` | 默认边框 |
| `gray-400` | `#b0aea5` | 强边框 |
| `gray-500` | `#87867f` | 弱化文本 / 占位符 |
| `gray-600` | `#5e5d59` | 次要正文 / caption |
| `gray-650` | `#4d4c48` | 次级按钮前景 |
| `gray-700` | `#3d3d3a` | — |
| `gray-750` | `#30302e` | 终端 chrome / 暗色边框 |
| `gray-800` | `#262624` | hover 背景（dark） |
| `gray-850` | `#1f1e1d` | 暗色主题卡片 |
| `gray-900` | `#1a1918` | 暗色主题次级背景 |
| `gray-950` | `#141413` | 终端 / 暗色主题主背景 |
| `gray-1000` | `#000` | 纯黑（仅极端场景） |

### 2.2 强调色

| Token | Hex | 用途 |
|---|---|---|
| `clay` | `#d97757` | **签名强调色** — 链接、选中态、状态指示 |
| `clay-hover` | `#c6613f` | CTA hover、交互态 |
| `clay-dark` | `#c46849` | 暗色主题 clay |
| `focus` | `#2c84db` | 键盘焦点环（仅此用途） |
| `error` | `#bf4d43` | 错误状态 |

### 2.3 数据可视化辅助色（仅用于图标/图示/小标记，禁止做背景或主 CTA）

`oat` #e3dacc · `olive` #788c5d · `cactus` #bcd1ca · `sky` #6a9bcc · `heather` #cbcadb · `fig` #c46686 · `coral` #ebcece

### 2.4 语义令牌

| 令牌 | Light | Dark | 用途 |
|---|---|---|---|
| 页面背景 | `gray-050` | `gray-950` | `bg-base-100` |
| 卡片/区块背景 | `gray-100` | `gray-900` | `bg-base-200` |
| hover 背景 | `gray-150` | `gray-800` | `bg-base-300` |
| 正文 | `gray-950` | `gray-050` | `text-base-content` |
| 弱化文本 | `gray-750` | `gray-400` | `text-base-content/60` |
| caption | `gray-600` | `gray-500` | `text-base-content/40` |
| 强边框 | `gray-400` | `gray-600` | — |
| 默认边框 | `gray-300` | `gray-700` | — |
| 微妙边框 | `gray-200` | `gray-750` | — |
| 品牌强调 | `clay` | `clay-dark` | DaisyUI `accent` 色 |

### 2.5 选中态

```css
::selection { background: #d97757; color: #fff; }
```

### 2.6 项目映射：DaisyUI 主题色

项目 DaisyUI 主题已定义在 `apps/monkey/src/styles/main.css`。**新增 UI 优先使用 DaisyUI 语义令牌**（`bg-base-100`、`text-base-content` 等），仅在需要精细灰度控制时使用原始 hex 值。Clay 色可通过 DaisyUI 的 `accent` 色接入。

---

## 3. 排版规范

### 3.1 字体族角色

| 角色 | 族 | Tailwind 类 | 用途 |
|---|---|---|---|
| UI / 正文 / caption | Sans（Anthropic Sans → system-ui） | `font-sans` | 所有交互 UI |
| 展示 / 标题 / 引言 | Serif（Anthropic Serif → Georgia） | `font-serif` | 大标题、品牌文字 |
| 代码 / 终端 / 数据 | Mono（Anthropic Mono → ui-monospace） | `font-mono` | 代码块、时间码、数据 |

**规则**：三族严格分工，不可混用。标题用 Serif（headline-1~5），UI 标签用 Sans（headline-6）。

### 3.2 字阶（fluid clamp）

| 令牌 | Mobile → Desktop | 字重 | 行高 | 族 |
|---|---|---|---|---|
| display-1 | 42→72px | 500 | 1.1 | serif |
| display-2 | 36→64px | 500 | 1.1 | serif |
| headline-1 | 34→52px | 500 | 1.2 | serif |
| headline-2 | 30→44px | 500 | 1.2 | serif |
| headline-3 | 28→36px | 500 | 1.3 | serif |
| headline-4 | 23→32px | 500 | 1.1 | serif |
| headline-5 | 20→25px | 500 | 1.2 | serif |
| headline-6 | 16→19px | **600** | 1.2 | **sans** |
| body-large-1 | 22→24px | 400 | 1.6 | sans |
| body-large-2 | 20→23px | 400 | 1.5 | sans |
| body-1 | 19→20px | 400 | 1.7 | sans |
| body-2 | 17px | 400 | 1.7 | sans |
| body-3 | 15px | 400 | 1.7 | sans |
| caption | 12px | 400 | 1.7 | sans |
| micro | 10px uppercase | 400 | 1.7 | sans |

### 3.3 关键规则

- **标题字重一律 500（medium），绝对不用 700（bold）**。Serif 字体本身的灰度已足够。
- headline-6 是唯一的 sans-serif 标题，字重 600。
- 行高刻度：`--lh-tight: 1` · `--lh-snug: 1.2` · `--lh-normal: 1.3` · `--lh-relaxed: 1.5` · `--lh-loose: 1.6` · `--lh-looser: 1.7`
- 正文默认 15px（body-3），行高 1.7。

### 3.4 代码块

- 背景：`#141413`（gray-950），边框：1px `#30302e`（gray-750），圆角：12px
- 行内代码：bg `--theme-background-secondary`，padding `.1em .35em`，圆角 4px，字号 0.9em

---

## 4. 间距与布局

### 4.1 间距刻度（doubling为主，无 10 和 14）

`2 · 4 · 6 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 56 · 64 · 80 · 96 · 128 · 200`

**规则**：从上述刻度中取值，禁止使用 10px、14px、18px 等不在刻度中的值。Tailwind 中优先使用 `p-2`(8px)、`p-4`(16px)、`p-6`(24px)、`p-8`(32px) 等对应的 spacing 类。

### 4.2 区块间距

| 用途 | Mobile | Desktop |
|---|---|---|
| 紧凑堆叠 | 0 | 0 |
| 紧密分组 | 32px | 64px |
| 子区块之间 | 64px | 96px |
| **默认区块间距** | **96px** | **128px** |
| 戏剧化间距 | 128px | 200px |
| 页面顶部 hero | 192px | 240px |

### 4.3 容器与网格

- 容器最大宽度：1440px
- 页边距：32px → 48px → 64px（响应式）
- 12 列网格，列间距 32px，833px 以下折叠为单列

### 4.4 文本最大行宽

窄标题 20ch · 标题 30ch · 标题区 45ch · 正文 60ch · 宽文本 70ch · 长文 80ch

**规则**：文本容器必须设置 `max-width`，不可无限拉宽。Tailwind 中对应 `max-w-prose`(65ch) 或自定义。

---

## 5. 形状与边框

### 5.1 圆角刻度

| 尺寸 | 用途 |
|---|---|
| 2px | 标签、行内代码 |
| 4px | 滚动条滑块 |
| 6px | 小型 chip |
| **8px** | **按钮、输入框、小卡片（默认）** |
| 12px | 媒体元素、行内代码块 |
| 16px | 终端、面板 |
| 24px | 区块容器 |
| **32px** | **CardLink、大卡片** |
| 48px | — |
| 64px | hero blob |
| 50%（9999px） | 圆形图标、pill |

**规则**：任何大于标签的元素，圆角不低于 4px。

### 5.2 边框宽度（仅 4 种）

`.5px` · `1px` · `1.5px` · `2px`

**规则**：默认用 `1px`。`.5px` 用于极微妙分隔。`1.5px` 和 `2px` 仅用于焦点环和强调边框。

### 5.3 阴影（仅 3 种，默认无阴影）

| 名称 | 值 | 用途 |
|---|---|---|
| `shadow-soft` | `0 4px 24px rgba(0,0,0,.04), 0 4px 32px rgba(0,0,0,.04), 0 2px 64px rgba(0,0,0,.03)` | 卡片 hover 浮起 |
| `shadow-mid` | `0 4px 20px rgba(0,0,0,.05)` | 下拉菜单、tooltip |
| `shadow-clay` | `0 4px 20px color-mix(in srgb, #d97757 10%, transparent)` | 品牌强调表面 |

**规则**：**默认状态无阴影**。阴影仅在 hover/展开时出现。任何阴影透明度不超过 `.08`。

---

## 6. 动效规范

### 6.1 缓动函数（仅 quart，不用 spring/elastic）

| 函数 | 值 | 用途 |
|---|---|---|
| `ease-out-quart` | `cubic-bezier(.165, .84, .44, 1)` | 按钮 hover、CTA 入场、面板打开 |
| `ease-in-quart` | `cubic-bezier(.895, .03, .685, .22)` | 元素退出、关闭、折叠 |
| `ease-in-out-quart` | `cubic-bezier(.77, 0, .175, 1)` | 页面切换、tab 切换、面板切换 |
| `ease-out-power2` | `cubic-bezier(.25, 1, .5, 1)` | 移动端菜单、hamburger |

**规则**：禁止 spring/elastic/bounce 缓动。

### 6.2 过渡时长

```
color           100ms ease-in-out
background-color 200ms ease-in-out
border-color    200ms ease-in-out
box-shadow      200ms ease-in-out（卡片 500ms）
transform       200ms ease-out-quart
opacity         200ms ease-in-out
```

**规则**：过渡不超过 500ms。500ms 仅用于卡片阴影。

### 6.3 Reduced motion

**必须**支持。在 `prefers-reduced-motion: reduce` 时将 `transition-duration` 和 `animation-duration` 设为 `.01ms`。

### 6.4 项目映射

项目已在 `ease.css` 中定义了 `--app-ease-*` 变量。优先使用 `--app-ease-out-quart` 等变量，或直接使用 Tailwind 的 transition 工具类。禁止使用弹性缓动。

---

## 7. 组件规范

### 7.1 Button

| Variant | 背景 | 前景 | 边框 | Hover |
|---|---|---|---|---|
| `primary` | `gray-950`(light) / `gray-050`(dark) | 反色 | 无 | 加 2px ring shadow |
| `secondary` | `gray-200` / `gray-750` | `gray-650` / `gray-050` | 1px border | 前景加深至 primary |
| `tertiary` | 页面背景 | 弱化前景 | 1px border | 前景加深 |
| `clay` | `#c6613f` | `#fff` | `#c6613f` | 加 2px clay ring |

| Size | 高度 | padding | 图标尺寸 | 最小宽度 |
|---|---|---|---|---|
| `large` | 40px | 8 16 | 20px | 44px |
| `medium` | 36px | 8 12 | 18px | 44px |
| `small` | 28px | 4 12 | 16px | 44px |

**通用**：圆角 8px，字重 500，行高 1，gap 8/4。Focus：`outline 2px #2c84db, offset 4px`。

**项目映射**：
- DaisyUI `btn` 系列：`btn-primary`、`btn-ghost`、`btn-link`、`btn-circle`
- 尺寸：`btn-sm`、`btn-xs`
- 颜色变体：`btn-error`、`btn-neutral`
- 圆角按 DaisyUI 主题中已定义的 `--radius-selector: 2rem` 和 `--radius-field: 2rem` 呈现

### 7.2 CardLink

```
背景:    --theme-background-secondary（DaisyUI bg-base-200）
边框:    1px --theme-border-tertiary
圆角:    32px
padding: 32px
最小高度: 12.5rem（200px）
布局:    flex column, justify-content space-between
Hover:   边框加深至 primary 级别，加 shadow-soft
过渡:    bg 200ms, border 200ms, shadow 500ms
```

### 7.3 Tabs

容器：bg `bg-base-200`，border 1px `border-3`，圆角 12px，padding 4，gap 2。
Tab：高度 36px，padding 0 14，圆角 8px，颜色 `text-base-content/60`。
Active：bg `bg-base-100`（light）或 `bg-base-300`（dark），颜色 `text-base-content`，`box-shadow: 0 0 0 1px border-2`。

**项目映射**：DaisyUI `tabs` + `tabs-border` + `tab` + `tab-active`。

### 7.4 Input

```
高度:       40px
padding:    0 14
背景:       #fff(light) / gray-800(dark)
边框:       1px border-secondary
圆角:       8px
字体:       sans 14px
占位符:     gray-600(light) / gray-500(dark)
Focus:      边框 → gray-600, ring 3px color-mix(fg-3 10%, transparent)
```

**项目映射**：DaisyUI `input` 组件。

### 7.5 Terminal

```
背景:       #141413 (gray-950)
边框:       1px #30302e (gray-750)
圆角:       16px
头部背景:   #30302e (gray-750), 高度 ~36px, padding 12 16
交通灯圆点: 10px 圆形, gray-500
正文背景:   #141413 (gray-950)
正文 padding: 40px(desktop) / 16px(mobile)
前景色:     gray-200, mono 13px / 行高 1.6-1.7
关键字:     gray-050 (bright)
字符串:     #bcd1ca (cactus)
高亮:       #d97757 (clay)
滚动条:     轨道 gray-950 / 滑块 gray-700
```

---

## 8. 图标规范

- **viewBox**：`0 0 24 24`
- **stroke-width**：`2`
- **stroke-linecap / linejoin**：`round`
- **fill**：`none`（部分图标可用 fill 变体）
- **stroke**：`currentColor`（继承文本颜色，禁止硬编码颜色）
- **尺寸**：UI 中 20-24px，紧凑场景 16px

**项目映射**：
- 使用 `@iconify/vue` 的 `Icon` 组件
- 图标字符串定义在 `@/icons/index.ts`（全局）或 `@/components/XPlayer/icons/icons.const.ts`（播放器），命名 `ICON_` 前缀
- 常用图标集：`material-symbols`（主）、`solar`、`lucide`、`line-md`、`heroicons`、`bytesize`
- 尺寸用 Tailwind：`size-4`(16px)、`size-5`(20px)、`size-6`(24px)、`size-7`(28px)、`size-10`(40px)
- 颜色继承父元素，用 Tailwind 文本颜色类控制

---

## 9. 无障碍规范

```css
/* Focus — 必须做 */
:focus-visible { outline: 2px solid #2c84db; outline-offset: 4px; }
button:focus-visible { outline-offset: 4px; }

/* Selection — 必须做 */
::selection { background: #d97757; color: #fff; }

/* Reduced motion — 必须支持 (见 §6.3) */
```

**规则**：
- 所有可交互元素必须有可见的 focus 指示器
- 图标 button 必须有 aria-label
- 颜色对比度满足 WCAG AA（正文 4.5:1，大文本 3:1）
- 禁止 `outline: none` 而不提供替代 focus 样式

---

## 10. 项目实践

### 10.1 clsx() 样式模式

项目中 `clsx()` 是 no-op 函数（位于 `@/utils/clsx`），用于 Tailwind Language Server 识别类名。所有样式通过它组织：

**静态样式**（简单组件）：
```ts
const styles = clsx({
  container: 'bg-base-100 flex h-full flex-col rounded-xl',
  header: 'flex items-center justify-between px-4 py-2',
})
```

**动态样式**（props 驱动）：
```ts
const styles = computed(() => clsx({
  container: [
    'flex flex-col items-center justify-center',
    { 'xs': 'p-2', 'sm': 'p-4', 'md': 'p-6' }[props.size],
  ],
}))
```

**嵌套结构**（复杂布局）：
```ts
const styles = clsx({
  layout: {
    root: 'relative flex h-full flex-col',
    header: { root: 'flex items-center gap-2', title: 'text-xl font-medium' },
    content: 'flex-1 overflow-y-auto',
  },
})
```

模板中：`:class="styles.key"` 或 `:class="[styles.a, styles.b]"`。

### 10.2 DaisyUI 使用优先级

1. **优先**：`bg-base-100/200/300`、`text-base-content`、`text-primary` 等语义令牌
2. **组件**：`btn`、`tabs`、`badge`、`skeleton`、`divider`、`tooltip`、`menu`、`range`、`swap`
3. **避免**：DaisyUI 的 `shadow-*`（用自定义 `shadow-soft`/`shadow-mid` 替代）

### 10.3 自定义 Utility（app- 前缀）

项目已在 `apps/monkey/src/styles/app.css` 中定义：`app-font-time`、`app-shadow`、`app-text-shadow`、`app-glass-border`、`app-bg-gradient-glass`。新增自定义 utility 必须用 `app-` 前缀。

### 10.4 CSS 文件组织

- `main.css` — 入口，Tailwind + DaisyUI 配置
- `ease.css` — 缓动函数变量（`--app-ease-*`）
- `app.css` — 自定义 `@utility` 类
- `ui-extend.css` — DaisyUI 组件覆盖
- `scrollbar.css` — 滚动条样式
- `reset.css` — 全局重置

新增全局样式按用途新建文件，在 `main.css` 中 import。

---

## 11. 禁止事项（Don'ts）

1. ❌ 灰度色阶外使用纯 `#000` 或 `#fff`
2. ❌ 阴影透明度超过 `rgba(0,0,0,.08)`
3. ❌ 标题使用 `font-weight: 700`（bold），一律用 500
4. ❌ Spring / elastic / bounce 缓动
5. ❌ 过渡时长超过 500ms
6. ❌ 数据可视化辅助色（oat、olive、cactus、sky 等）做背景或主 CTA
7. ❌ 同时出现多个强调色
8. ❌ 图标 stroke 不用 `currentColor` 而硬编码颜色
9. ❌ 大于标签的元素圆角低于 4px
10. ❌ 玻璃态、霓虹渐变、伪 3D 效果
11. ❌ `outline: none` 而不提供替代 focus 样式
12. ❌ 文本容器无 `max-width` 限制
13. ❌ 使用不在间距刻度中的值（10px、14px、18px 等）
14. ❌ 字号 <12px

---

## 12. 检查清单

agent 完成 UI 工作后必须自检以下项：

- [ ] 颜色是否来自灰度色阶或语义令牌？
- [ ] 强调色是否仅用一处、是否是 `#d97757`（clay）？
- [ ] 标题字重是否是 500（不是 700）？
- [ ] 字体族角色是否正确（serif=展示, sans=UI, mono=代码）？
- [ ] 间距是否来自刻度表（2,4,6,8,12,16,20,24,32,40,48,56,64,80,96,128,200）？
- [ ] 圆角是否 >= 4px（标签除外）？
- [ ] 默认状态是否无阴影？
- [ ] 缓动是否用 quart，没用 spring/elastic/bounce？
- [ ] 过渡是否 <= 500ms？
- [ ] 是否支持 `prefers-reduced-motion`？
- [ ] 是否有可见的 focus 指示器？
- [ ] 图标是否用 `currentColor`，尺寸用 `size-*`？
- [ ] 文本容器是否设置了 `max-width`？
- [ ] 是否避免了所有 §11 中的禁止项？
