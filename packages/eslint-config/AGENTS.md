# @115master/eslint-config

## 概述

monorepo 共享 ESLint 配置，基于 `@antfu/eslint-config`。

## 配置入口

| 导出 | 说明 |
|------|------|
| [`baseConfig`](base.js) | 共享基础规则 |
| [`tailwindConfig`](tailwind.js) | Tailwind CSS 专用规则 |

规则与选项以配置源码为准，公共导出见 [index.js](index.js)。

## 使用

```js
// eslint.config.js
import { baseConfig, tailwindConfig } from '@115master/eslint-config'

export default baseConfig.append(...tailwindConfig)
```

只需要基础规则时直接 `export default baseConfig`；包专属配置通过 `append` 添加，共享规则在本包维护。

## 调试规则

仓库根目录的 `pnpm lint:inspector` 启动 `@eslint/config-inspector`，可在浏览器里逐条查看规则命中情况。规则冲突或"为什么这行报红"先来这里查。
