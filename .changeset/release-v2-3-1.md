---
"@115master/monkey": patch
---

fix(monkey): 在正式版 CDN vendor 中导出完整 Zod 模块，修复原 v2.3.0 正式版启动时因缺少 `z.int()`、`z.iso.datetime()` 等接口导致加载失败的问题，并补齐 `build:cdn` 产物单测与 Playwright 实机运行时校验（#490）。
