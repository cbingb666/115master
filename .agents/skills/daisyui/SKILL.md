---
name: daisyui
description: 按需查阅 daisyUI 5 原生类名参考。仅在需要使用 @115master/ui 未封装的原生 daisyUI 类名时查阅对应单篇文档；日常 UI 优先使用 @115master/ui 与 docs/agents/design-tokens.md。
metadata:
  version: 5.7.x
  source: https://daisyui.com/SKILL.md
---

# daisyUI 5（按需参考）

项目已在 [themes.css](../../../packages/ui/src/styles/themes.css) 中关闭 daisyUI 内置主题（`themes: false`），并排除了 7 个组件：`scrollbar`、`loading`、`modal`、`drawer`、`rootscrolllock`、`rootscrollgutter`、`breadcrumbs`。

## 使用顺序

1. 优先使用 `@115master/ui` 公开组件（见 [packages/ui/src/index.ts](../../../packages/ui/src/index.ts)）与项目 [Design Token 规范](../../../docs/agents/design-tokens.md)。
2. 仅当确需使用 `@115master/ui` 未封装的原生 daisyUI 类名（如原生 `select`、`toggle`、`badge`）或核对某个修饰类语法时，按下方索引**只读取对应的单篇参考文档**；不要覆盖项目自定义主题或使用已排除的 7 个组件。

| 按需场景                                           | 参考文档                               |
| -------------------------------------------------- | -------------------------------------- |
| 通用类名与修饰符写法                               | [./usage/SKILL.md](./usage/SKILL.md)   |
| 语义颜色变量与配对规则（注意本项目已禁用内置主题） | [./colors/SKILL.md](./colors/SKILL.md) |
| 单个原生组件类名参考                               | [./components/](./components/)         |

## List of components

- [accordion](./components/accordion.md)
- [aura](./components/aura.md)
- [alert](./components/alert.md)
- [avatar](./components/avatar.md)
- [badge](./components/badge.md)
- [breadcrumbs](./components/breadcrumbs.md)
- [button](./components/button.md)
- [calendar](./components/calendar.md)
- [card](./components/card.md)
- [carousel](./components/carousel.md)
- [chat](./components/chat.md)
- [checkbox](./components/checkbox.md)
- [collapse](./components/collapse.md)
- [countdown](./components/countdown.md)
- [diff](./components/diff.md)
- [divider](./components/divider.md)
- [dock (app bar)](./components/dock.md)
- [drawer (sidebar)](./components/drawer.md)
- [dropdown](./components/dropdown.md)
- [FAB](./components/fab.md)
- [fieldset](./components/fieldset.md)
- [file-input](./components/file-input.md)
- [filter](./components/filter.md)
- [footer](./components/footer.md)
- [hero](./components/hero.md)
- [hover-3d](./components/hover-3d.md)
- [hover-gallery](./components/hover-gallery.md)
- [indicator](./components/indicator.md)
- [input](./components/input.md)
- [join (group)](./components/join.md)
- [kbd](./components/kbd.md)
- [label](./components/label.md)
- [link](./components/link.md)
- [list](./components/list.md)
- [loading](./components/loading.md)
- [mask](./components/mask.md)
- [megamenu](./components/megamenu.md)
- [menu](./components/menu.md)
- [mockup-browser](./components/mockup-browser.md)
- [mockup-code](./components/mockup-code.md)
- [mockup-phone](./components/mockup-phone.md)
- [mockup-window](./components/mockup-window.md)
- [modal](./components/modal.md)
- [navbar](./components/navbar.md)
- [otp](./components/otp.md)
- [pagination](./components/pagination.md)
- [progress](./components/progress.md)
- [radial-progress](./components/radial-progress.md)
- [radio](./components/radio.md)
- [range](./components/range.md)
- [rating](./components/rating.md)
- [select](./components/select.md)
- [skeleton](./components/skeleton.md)
- [stack](./components/stack.md)
- [stat](./components/stat.md)
- [status](./components/status.md)
- [steps](./components/steps.md)
- [swap](./components/swap.md)
- [tab](./components/tab.md)
- [table](./components/table.md)
- [text-rotate](./components/text-rotate.md)
- [textarea](./components/textarea.md)
- [theme-controller](./components/theme-controller.md)
- [timeline](./components/timeline.md)
- [toast](./components/toast.md)
- [toggle (switch)](./components/toggle.md)
- [tooltip](./components/tooltip.md)
- [validator](./components/validator.md)

## 按需查阅约定

仅读取实际要用的单篇组件文档，不要为了通用 UI 开发批量读取多篇文档；涉及主题色值、表面材质、圆角与间距时，一律以 [Design Token 规范](../../../docs/agents/design-tokens.md) 和 `packages/ui/src/styles/themes.css` 为准。
