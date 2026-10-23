# Style Guide

## 编码原则

- 命名准确表达领域含义与用途。
- 以职责和可读性组织函数、局部变量与控制流，按具体场景选择解构、循环或数组方法。
- 优先使用 `const` 和类型推断；公开接口或有助于理解时显式声明类型。
- 避免使用 `any`。
- 自动格式与语法规则由[共享 ESLint 配置](../packages/eslint-config/base.js)维护。

## 模块导出

显式列出导出的值和类型，或按职责聚合为命名空间。禁止使用 `export * from ...`，让模块公开范围保持可见。

```ts
export * as group from './group'
export { bar, foo } from './module'
export type { Foo } from './module'
```
