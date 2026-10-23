# @115master/tsconfig

## 概述

monorepo 共享 TypeScript 配置，通过 `extends` 引用。

## 文件

| 文件 | 用途 |
|------|------|
| [base.json](base.json) | 共享基础配置 |
| [node.json](node.json) | 继承 base，面向 Node.js 环境 |
| [vue-app.json](vue-app.json) | 继承 base，面向 Vue 应用 |

编译选项以配置源码为准。

## 使用

```jsonc
// Node 包
{ "extends": "@115master/tsconfig/node.json" }

// Vue 应用
{ "extends": "@115master/tsconfig/vue-app.json" }
```

## 局部覆盖

`extends` 之后写入 `compilerOptions` 即可覆盖单项：

```jsonc
{
  "extends": "@115master/tsconfig/node.json",
  "compilerOptions": {
    "paths": {
      "@/*": ["./src/*"]
    }
  },
  "include": ["src/**/*", "scripts/**/*"]
}
```

消费包只覆盖环境所需的差异；共享检查在本包配置中维护。检查继承结果可在消费包运行 `pnpm exec tsc --showConfig -p tsconfig.json`。
