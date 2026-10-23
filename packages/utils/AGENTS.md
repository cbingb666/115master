# @115master/utils

## 目录结构

按功能域拆分子目录，每个子目录一个 `index.ts` 入口。现有模块见 [根入口](src/index.ts)。

## 模块导出

子目录入口直接导出该域的函数与类型；根入口按命名空间聚合，禁止平铺导出：

```ts
export * as array from './array/index.ts'
export * as string from './string/index.ts'
```

调用方式：

```ts
import { string } from '@115master/utils'

string.removeFileExtension('video.mp4') // 'video'
```
