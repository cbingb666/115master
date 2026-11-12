# Fancyapps UI 6.1.10 图片预览性能补丁

`@fancyapps__ui@6.1.10.patch` 仅修改 Monkey 实际消费的 ESM 模块及类型声明。
默认行为不变，以下选项只在 `ImagePreviewer/useImagePreviewer.ts` 启用。

- `Carousel.reuseVirtualMeasurements`：仅在 `add()`、所有 slide 均为 virtual 且已有有效测量时复用视口、间距和固定 slide 尺寸。仍重新计算页、索引、同步位置与渲染；初始化、显式 refresh、resize 等路径继续完整测量。主图与原生 modern 缩略图分别持有自己的测量缓存。不要用于依赖条目数改变单项宽度或间距的布局。
- `Zoomable.deferPanzoom`：保留原图片节点供 Lazyload 预热，首次接入视口时才构造 Panzoom；重复接入复用实例，删除及销毁沿用原生命周期。
- `Zoomable.deferImageContent`：配合 `deferPanzoom`，初始化仅建立图片元数据，首次挂载或 Lazyload 原有邻页预热范围内才创建原模板 img。`lazyLoad:prepare` 在枚举图片资源之前同步准备内容，不改变预热距离。
- `Carousel.deferVirtualContent`：仅用于缩略图 Carousel。保留完整条目、尺寸、原生 DOM 模板；接入视口或进入 Lazyload 预取范围时才构造 HTML。幂等判断包含 HTML 所属节点，避免重新初始化后复用失效引用。滚动、点击、拖拽和预取范围不变。
- `Carousel.preserveSlideOnAdd`：仅用于非循环、单图单页且分组稳定的主图，插入前记录当前图片与位置，插入后按同一图片恢复页索引再渲染，避免前插每批都短暂切换图片、重建缩放状态。原生 change/Sync 仍收到索引更新；运行中的 Tween 起点、当前位置和终点同步平移，保留速度与运行状态，尾部追加不会中断拖拽。
- `Panzoom.cacheGeometry`：仅在一次同步的起始位置计算或控制状态更新内复用几何读取，返回后立即释放；嵌套调用独立缓存并使外层缓存失效。加载、窗口改变及下一帧仍重新读取。不要用于控制状态 class 会改变图片或视口尺寸的布局。
- `Panzoom.setPendingImage(src)`：仅在图片初次加载中或首次加载失败后替换真实内容并重新等待解码，返回是否接入；已 Ready 的实例返回 `false`，继续由应用保持原画布和缩放状态。原缩略图克隆不升级为原图，不额外长期保留原图解码资源。统一加载完成入口校验状态、图片节点、URL 和加载代次，迟到的加载、解码失败及销毁后的回调不能重复初始化手势或覆盖新图片。应用负责提前解码与性能检查，并可在仍加载时再次调用以恢复预览。首次加载失败时尚未建立手势和变换，恢复为加载态后沿用同一初始化入口，成功后清除错误状态；Ready 和已销毁实例均不可通过此方法重建。
- `Thumbs.updateVisibleOnly`：保留 modern 完整进度和位移累计算法，仅向已挂载节点写样式；缩略图自身 render 时也更新，保证拖拽新出现的缩略图样式一致。

启用固定虚拟尺寸优化的非循环 Carousel 同时使用有序页位置二分查找，避免每帧构建全列表距离 Map；单项单页且索引相等时，页索引查询直接返回，否则沿用原查找。没有 CSS 过渡动画时跳过全列表动画 class 清理。

应用侧的 `imageCarouselPerformance.ts` 继续合并同一批次的原生缩略图插入；没有替换缩略图模板、动画、点击或拖拽实现。补丁不触发网络请求，分页及原图链接仍经过既有预览请求队列。

升级依赖时须重新检查 `Carousel.add / St`、`Zoomable` 的 add/attach/remove 顺序及 Panzoom 的图片克隆、解码完成与销毁流程，重建补丁并运行图片预览定向 Stories，覆盖跨页前插与后插、窗口尺寸变化、缩略图展开收起、原图过渡和缩放拖动，以及慢缩略图期间切换原图、取消和迟到回调。性能对照应等待 Storybook 启动及可访问性扫描完成；CPU profile 用于归因，不与无采样计时混作同一基线。
