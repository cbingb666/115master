# 番号横封面裁切

影库的 `FilmCover` 仅对最终用作番号海报的横图启用选侧，包括缺竖图时补位的横封面和旧记录里已存为海报的拼版图。竖图、其他媒体、视频帧和详情背景都沿用原来的显示方式。

## 首次展示和缓存

图片加载后，组件从本次图片读取结果中取出裁切位置。没有结果就立即右裁。后台任务只更新 IndexedDB，当前卡片保持原位，下次展示才应用新位置。任务直接使用已有 Blob，不请求其他封面，也不参与扫描或刮削。

可见卡片等待 300 ms 后，在浏览器空闲时启动单个 Worker。等待队列按图片去重，最多保留 24 张、合计 12 MiB，离屏后取消尚未开始的任务。每张之间至少间隔 160 ms，慢设备最多延长到 1 秒。Worker 闲置 15 秒后释放。页面隐藏、清空图片缓存或切换账号时停止任务。

Worker 将图片缩到 224 × 224。保留可信的单人框并去重，取面积最大的一个，比较左右两个 2∶3 裁切区域保留的面积，在选定半幅内尽量对齐人物中心。该模型只检测人物框，无法保证脸部完整。没有可靠人物、主体居中、两侧人物大小接近或裁切优势不明显时，缓存右裁。

检测结果和图片共用有效期。回写时在同一事务核对图片版本，已替换、清理或过期的图片不会被旧结果覆盖。调整模型或裁切规则时递增 `personCrop/queue.ts` 中的 `version`，下次展示按需重算。

## 权重与离线行为

首次有任务时，Worker 通过共享 CDN 地址加载固定版本的 [FastestDet 权重](https://github.com/dog-qiuqiu/FastestDet/blob/50473cd155cb088aa4a99e64ff6a4b3c24fa07e1/example/ncnn/FastestDet.bin)（489,260 字节），校验 SHA-256 并优先使用浏览器 HTTP 缓存。请求不带凭据或 Referer。图片、图片地址和检测结果均留在本机。[上游 BSD 3-Clause 许可](../../apps/monkey/dev/person-crop/LICENSE.md)随源码保留。

已有裁切位置可离线使用。读取失败时保留右裁，不缓存该次失败。模型不可用、环境限制 Worker、OffscreenCanvas 或 WebAssembly SIMD、任务超时等情况都不影响显示。启动失败或超时后 5 分钟内暂停尝试。

## 开发验证

本地模拟服务默认不加载模型。要测试检测功能，将上述固定版本的权重放到 `apps/monkey/dev/mock/public/FastestDet.bin.local` 后启动 `pnpm dev:mock`，服务只读取本地文件。该路径由 Git 忽略。

固定计算图的 [C 源码](../../apps/monkey/dev/person-crop/fastest-det.c)只适配上述权重布局。普通构建直接使用生成文件。修改 C 后，用 Zig 0.14.1 在仓库根目录运行 `node apps/monkey/dev/person-crop/generate.mjs`，也可将 Zig 可执行文件的绝对路径作为第一个参数。

运行 `pnpm --filter @115master/monkey test src/pages/library/__tests__/personCrop.test.ts src/pages/library/__tests__/FilmCover.test.ts` 检查选侧、缓存和卡片展示。手测使用[本地模拟页面](local-mock.md)和公开非敏感素材，分别覆盖左侧主角、右侧主角对多张小图、等大双人、居中及无人。比较首次展示和重开页面，核对网络面板没有额外封面请求。清空图片缓存后阻断权重下载，确认首次及再次展示都保持右裁。
