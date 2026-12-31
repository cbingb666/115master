# 番号横封面裁切

影库的 `FilmCover` 只为最终用作番号海报的横图计算裁切位置，包括缺竖图时补位的横封面和旧记录里已存为海报的拼版图。

## 首次展示和缓存

图片加载后，组件优先使用版本 5 的裁切缓存。重算期间沿用版本 4 的人脸位置，其他情况先右裁。后台检测完成后更新仍显示同一张图的卡片，同时把位置写入 IndexedDB。旧裁切位置在下次展示时使用已有图片重新计算，无需重新扫描、刮削或下载封面。

可见卡片等待 300 ms 后，在浏览器空闲时启动单个 Worker。等待队列按图片去重，最多保留 24 张、合计 12 MiB，离屏后取消尚未开始的任务。每张之间至少间隔 160 ms，慢设备最多延长到 1 秒。Worker 闲置 15 秒后释放。页面隐藏、清空图片缓存或切换账号时停止任务。

Worker 将横图等比缩放到 448 像素宽，在 224 × 224 的画布上先检查正向全图。没有找到人脸或只发现小脸时，依次检查左右各 45°、左中右三个相互重叠的放大区域、左右各 90° 的分区、倒置和左右各 135° 的画面。每组完成后如果已经找到占画面至少 2.5% 的人脸，就跳过后续检查。始终没有找到人脸时，最后放大四角查找边缘小脸。单张封面最多运行 17 次人脸检测。

检测框映回原图后按置信度去重。面积最大的可信人脸决定 2∶3 裁切位置，从主脸开始，按面积依次保留能同框的相近人脸。人脸贴边时把窗口限制在原图以内。人脸比窗口更宽时尽量保留中央区域。

单张主脸有移动空间时，Worker 复用解码图运行一次 FastestDet，用人体框中心估算身体位置。候选框要覆盖主脸中心，允许框顶稍低于脸心，并排除同时包含其他人脸、比脸窄或高度不到脸高 1.4 倍的框。优先选横向中心最接近主脸的框。两侧归属难分时保留人脸位置。已保留合照或无法移动时跳过人体检测。

裁切窗尽量对准脸和身体的横向中点。为防止手脚伸展拉走画面，从脸心偏移的距离不超过半张脸宽和海报宽度的八分之一。移动时要给人脸框两侧各留出至少 12% 海报宽度，并计入位置取整误差。受原图边界和脸部大小限制无法留足时，优先保留原图可见的脸。

找不到可信人脸时，沿用人体回退。裁切窗对齐最大的可信人物框，必要时可以跨过横图中线。两侧人物框大小接近、裁切宽度不足以保留人物框的 55%，或没有可靠人物时，缓存右裁。

检测结果和图片共用有效期。回写时在同一事务核对图片版本，已替换、清理或过期的图片不会被旧结果覆盖。调整模型或裁切规则时递增 `personCrop/queue.ts` 中的 `version`，下次展示按需重算。

## 权重与离线行为

首次有任务时，Worker 通过共享 CDN 地址加载固定版本的 [YuNet 权重](https://media.githubusercontent.com/media/opencv/opencv_zoo/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx)（232,589 字节）。需要兼顾身体或回退到人体检测时才加载 [FastestDet 权重](https://github.com/dog-qiuqiu/FastestDet/blob/50473cd155cb088aa4a99e64ff6a4b3c24fa07e1/example/ncnn/FastestDet.bin)（489,260 字节）。两份权重都校验 SHA-256 并优先使用浏览器 HTTP 缓存。请求省略凭据和 Referer，图片、图片地址和检测结果均留在本机。随源码保留 [YuNet MIT 许可](../../apps/monkey/dev/person-crop/LICENSE-yunet.md)与 [FastestDet BSD 3-Clause 许可](../../apps/monkey/dev/person-crop/LICENSE.md)。

当前版本的裁切位置可离线使用。首次等待人体权重时，已找到人脸的卡片先显示人脸位置。人体权重读取失败时保留该位置，不把临时结果写入缓存。人脸权重不可用时沿用版本 4 的位置或右裁。模型不可用、环境限制 Worker、OffscreenCanvas 或 WebAssembly SIMD、任务超时等情况都不影响显示。人脸检测器启动失败或任务超时后 5 分钟内暂停尝试。

## 开发验证

本地模拟服务默认不加载模型。要测试完整流程，将上述固定版本的 YuNet 和 FastestDet 权重分别放到 `apps/monkey/dev/mock/public/face_detection_yunet_2023mar.onnx.local` 和 `apps/monkey/dev/mock/public/FastestDet.bin.local`，再启动 `pnpm dev:mock`。模拟服务只读取本地文件，Git 忽略这两个路径。

[YuNet](../../apps/monkey/dev/person-crop/yunet.c) 和 [FastestDet](../../apps/monkey/dev/person-crop/fastest-det.c) 的固定计算图只适配上述权重布局。YuNet 从固定 ONNX 文件的张量偏移读取权重，运行 8、16、32 三个步长的分类、目标和框回归分支。普通构建直接使用生成文件。修改 C 后，用 Zig 0.14.1 在仓库根目录运行 `node apps/monkey/dev/person-crop/generate.mjs`，也可将 Zig 可执行文件的绝对路径作为第一个参数。

运行 `pnpm --filter @115master/monkey test src/pages/library/__tests__/personCrop.test.ts src/pages/library/__tests__/FilmCover.test.ts` 检查裁切位置、缓存和卡片展示。手测通过[本地模拟影库](local-mock.md)打开番号卡片，用公开非敏感素材覆盖居左、居中、靠边、倾斜、文字干扰、多人和无脸。核对冷缓存下当前卡片会更新、旧缓存保留图片并重算、重开后立即采用新缓存。清空图片缓存后阻断权重下载，确认首次及再次展示都采用右裁。
