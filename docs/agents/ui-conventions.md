# UI 编码规范

适用于 `packages/ui` 和各应用的 UI 实现。优先使用语义化 HTML 与平台原生交互，daisyUI 和 Tailwind CSS 用于视觉表达。

## 表单控件

### Select

- 单选菜单默认使用原生 `<select>`。
- 使用 daisyUI 时组合 `select appearance-none`，保持操作系统原生选项下拉。参考 [daisyUI 原生下拉示例](https://daisyui.com/components/select/#using-os-native-style-for-the-options-dropdown)。
- 每个 `<select>` 必须通过 `<label>` 或 `aria-label` 提供可访问名称。
- 只有在原生控件无法满足交互需求时，才使用自定义下拉。
