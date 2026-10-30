# Icons 模块

公共入口为 [index.ts](./index.ts)，导出 `Icon`、`I` 与对应类型。图标名称集中定义在 [registry.ts](./registry.ts)，消费方通过 `I.*` 引用。

[Icon](./icon.tsx) 根据名称选择渲染方式：`ion:*` 交给 `@iconify/vue`，`custom:*` 按名称异步加载 [custom/](./custom/) 下的 SVG。新增图标时同步维护 registry；尺寸取值见 [types.ts](./types.ts)，展示场景见 [Icon.stories.ts](./Icon.stories.ts)。
