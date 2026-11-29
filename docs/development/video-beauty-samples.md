# 初始化美颜回归样本

在仓库根目录使用 Python 3.11 或更新版本和 Pillow。没有 Pillow 时，在本地虚拟环境安装它。初始化只下载索引中的样本以及必需的元数据和 ZIP 目录。

```sh
python3 apps/monkey/dev/fixtures/video-beauty/init.py
python3 apps/monkey/dev/fixtures/video-beauty/init.py --check
python3 apps/monkey/dev/fixtures/video-beauty/review.py
```

在 `apps/monkey/dev/fixtures/video-beauty/data.local/catalog.json` 读取样本、图像尺寸、脸框、来源和文件校验值。每个样本的文件都在 `data.local/samples/<id>/`。`--check` 不访问网络。再次运行初始化会复用校验通过的文件。图像、遮罩、参考图、目录和标注都在 Git 忽略的 `data.local` 中。

如果 Google Drive 限流，用项目发布页提供的下载链接取得 ZIP，然后传给初始化脚本。FairFace 选择 Padding=0.25。下载中断后可以沿用已经写入的样本。

```sh
python3 apps/monkey/dev/fixtures/video-beauty/init.py \
  --celeba-zip /path/to/CelebAMask-HQ.zip \
  --fairface-zip /path/to/fairface-img-margin025-trainval.zip
```

`--ffhq-metadata` 和 `--ffhq-root` 可指向官方元数据与带有 `images1024x1024/` 的本地目录。`--flickr-root` 可指向已缓存的 `ffhq-wild-<id>/image.jpg` 目录树。脚本检查 FFHQ 原始 PNG 的官方校验值以及 Flickr JPEG 的索引校验值。

## 选择回归样本

| 数量 | 来源 | 回归用途 |
| ---: | --- | --- |
| 120 | FFHQ 1024 × 1024 对齐图 | 大特写纹理、肤色明暗、五官、侧转。按 FFHQ 已有关键点的鼻尖偏移分层抽样 |
| 36 | FFHQ 索引关联的 Flickr 原始 JPEG | 实际拍摄环境、脸部占比、源分辨率、自然光照。使用原始照片，保留 FFHQ 的来源与脸框 |
| 48 | CelebAMask-HQ 图像与原始部位掩码 | 皮肤、头发、眉眼、唇、眼镜、帽子等边界。按眼镜、帽子、头发标注是否存在分为 8 组 |
| 56 | FairFace 验证图 | 7 个官方族群分组 × 4 个成人年龄段 × 2 个原始性别标签。224 × 224 输入用于检查低细节人脸 |
| 40 | 可复现对照 | 同源分辨率、景别、压缩对照 24 张，补加低光或侧光 4 张、合成遮挡 4 张、点状瑕疵或孔径纹理扰动 8 张 |

从 `catalog.json` 的 `review_slices` 选第一轮人工对比样本。磨皮从 `texture-and-tone` 看毛孔、肤色和高光变化，再用 `eyes-lips-and-makeup` 看睫毛、眼线、眉和唇边。遮罩从 `real-occlusion-and-profile` 验证真实手部、头发和侧脸，再查看 CelebAMask-HQ 的原始部位遮罩。每个原始部位遮罩为 512 × 512，和图像对比时用最近邻缩放。

用 `spots-*` 和 `pores-*` 检查磨皮如何影响点状色差和细小纹理。每张图有 `reference.png` 和 `injected-detail.png`。在标注内比较磨皮前后的纹理，在标注外检查雀斑、胡须、皱纹、眼睫毛和阴影。`visible-small-spots` 和 `keep-freckles-hair-and-wrinkles` 提供真实照片的人工对比入口。

用 `frame-*` 对同一张原图比较 720p、1080p 和 4K 输出尺寸。每个尺寸有两种脸部占比和两种编码质量。4K 图用于测试 4K 像素处理，细节来自 1024 × 1024 肖像。该样本库是静态图像，视频运动和逐帧稳定性需要视频样本。

从 `data.local/review` 打开联系表。在 `observations.csv` 按画面标注实际景别、光照、可见肤色、肤质、遮挡和姿态。`spot_regions_xyxy`、`preserve_regions_xyxy` 和 `pore_regions_xyxy` 使用原始图像像素坐标，多个矩形可写成 JSON 数组。原始族群仅用于抽样。可见肤色和光照需分别观察。`review_proxies` 是亮度与局部对比度的参考数值，人工标注保存在单独的 CSV 中。

## 跑美颜渲染回归

先校验样本。Playwright 需要 Chromium，分割模型需要生产代码使用的 Selfie Multi-class 256×256 TFLite 文件。磨皮遮罩直接使用模型的「面部皮肤」类别。将模型存到 `data.local/cache/selfie_multiclass_256x256.tflite`，或使用 `--model-file` 指定本地文件。脚本使用项目依赖里的 MediaPipe WASM。

```sh
pnpm --filter @115master/monkey exec playwright install chromium
node apps/monkey/dev/fixtures/video-beauty/regress.mjs --split development
```

修改算法前，将 `packages/player-features/src/videoColor/engine/` 和同级 `beauty/` 目录中对应的分析模块复制到 `data.local/baseline/`。用 `--baseline` 指定副本中的 `engine/index.ts`。对比时默认从 `data.local/baseline/renderBeauty.ts` 读取旧版冻结的基线。两版渲染器使用同一张输入和同一张生产分割遮罩。默认比较磨皮为零和满强度时的实际 WebGL 输出。可用 `--strength 0.5` 验证中等强度。

```sh
node apps/monkey/dev/fixtures/video-beauty/regress.mjs \
  --split holdout --renderer both --output runs/holdout \
  --png texture-and-tone,eyes-lips-and-makeup
```

原始照片、对齐图和衍生图成组分到开发集或留出集。调整算法时使用开发集，定稿后运行留出集。用 `--split all` 跑两组，或用 `--list-samples` 查看分组。默认使用软件 WebGL。要使用支持 Vulkan 的本地 Chrome，传入 `--gpu` 并在报告中核对实际 WebGL 渲染器和 MediaPipe 后端。

在 `data.local/runs/` 查看 `results.json` 和 `summary.json`。汇总按样本来源、尺寸、光照、可见肤色和已有标注分组，也提供按父图汇总的中位数。眼、眉、唇和其他保护区的变化由有标注的样本计算。高通纹理能量比越接近 1，表示该尺度的变化越少。结合原图对照判断纹理观感。

`pairedRecovery` 计算对注入图和原始参考应用同样的磨皮后，注入区域的差异减少了多少。对照的两个输出复用同一张遮罩。`skinOutsideInjected.mae` 表示注入范围以外皮肤的像素改动。通过 `--png` 保存指定对照，在原尺寸查看眼睫毛、雀斑、胡须和高光。

## 验证美颜开关前后的显示亮度

运行以下命令检查统一 WebGL2 色彩引擎与人像美颜的实际输出。脚本在浏览器中生成视频帧和遮罩，直接调用 `packages/player-features/src/videoColor/engine/` 中的生产渲染器。

```sh
pnpm --filter @115master/monkey exec playwright install --only-shell chromium
node apps/monkey/dev/fixtures/video-beauty/regress-display.mjs
node apps/monkey/dev/fixtures/video-beauty/regress-smoothing.mjs
node apps/monkey/dev/fixtures/video-beauty/regress-color.mjs
```

Rec.709 用例检查背景和磨皮后的像素能否匹配 macOS 原生视频叠加的色彩转换。另用 I420 软件帧和 PQ 帧确认校正的适用范围。各项 `Error` 以 8 位 RGB 色阶计。可向 `regress-display.mjs` 或 `regress-smoothing.mjs` 传入旧版 `renderBeauty.ts` 路径验证回归能检出历史问题。

播放器的验收需要 macOS Chrome 和实际 Ultra 画质。先核对浏览器运行的脚本构建。同一版本号可能对应多次本地构建。暂停在一帧，在同一帧分别截取磨皮为 0 和磨皮拉满的画面。对齐画面后比较脸部外的背景、脸部中间调和高光。记录浏览器、画质、播放内核和实机结果。CI 的合成帧测试覆盖 WebGL 输出，平台原生合成由此步骤验证。

## 样本来源与许可

- FFHQ 数据集许可为 CC BY-NC-SA 4.0。每张图的作者、原始照片和单图许可写入本地目录。Flickr 原图初始化时会校对当前许可和索引 SHA-256。引用 Karras、Laine 和 Aila 的 *A Style-Based Generator Architecture for Generative Adversarial Networks*。[FFHQ 许可与引用](https://github.com/NVlabs/ffhq-dataset#licenses)
- CelebAMask-HQ 仅限非商业研究，协议限制再分发。合成对照也使用本地文件处理。引用 Lee 等人的 *MaskGAN: Towards Diverse and Interactive Facial Image Manipulation*。[CelebAMask-HQ 下载、协议与引用](https://github.com/switchablenorms/CelebAMask-HQ#celebamask-hq-dataset-downloads)
- FairFace 项目标注为 CC BY 4.0。引用 Karkkainen 和 Joo 的 *FairFace: Face Attribute Dataset for Balanced Race, Gender, and Age for Bias Measurement and Mitigation*。[FairFace 下载与许可](https://github.com/joojs/fairface#data)
