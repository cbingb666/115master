# 本地调试 MASTER 页面

先按[贡献指南](../../CONTRIBUTING.md#环境要求)准备开发环境并安装依赖。以下命令均在仓库根目录执行。

## 启动页面

运行 `pnpm dev:mock`，在普通浏览器打开终端显示的本地地址。无需登录 115 或安装用户脚本。命令复用 workspace 构建缓存，并启动真实 MASTER 路由、页面和上传队列。

## 演示数据与场景

默认提供虚构账户、文件树、标签和回收站。`视频与字幕` 包含 MP4，其下的 `多格式样例` 包含 MKV、MOV、WebM 和 ASS、VTT 字幕。`音频` 包含 MP3、WAV、FLAC、M4A、OGG；`图片` 包含 SVG、JPEG、透明 PNG、WebP 和动态 GIF。`文档与其他` 包含 Markdown、JSON、CSV、配置和未知格式文件，`压缩包` 包含 ZIP、TAR、TAR.GZ，`分页示例` 包含 125 个文件。音频用于列表、筛选和下载演示，压缩包不提供模拟云解压。

文件操作和模拟上传只改变当前页面的数据。刷新页面恢复初始数据，`?reset=1` 同时重置偏好设置。上传名称以 `[fail]` 开头时首次模拟失败，可点击重试。

通过 URL 查询参数选择场景。

| 参数                | 行为                                   |
| ------------------- | -------------------------------------- |
| `?scenario=default` | 默认账户和文件树                       |
| `?scenario=empty`   | 空文件树和标签                         |
| `?scenario=slow`    | API 延迟 1.2 秒                        |
| `?scenario=error`   | 文件列表返回可重试错误                 |
| `?scenario=expired` | 会话失效并显示本地登录页，无需真实凭据 |

## 验证页面

视频深链为 `/#/video/mock-video`。打开 `/#/video/mock-tide`，向下滚动可查看同名 NFO 中的影片资料和配图。开发服务运行后，执行 `pnpm --filter @115master/monkey verify:mock` 重跑浏览器冒烟检查。可在命令后追加服务 URL；系统 Chromium 可通过 `CHROME_PATH` 指定。

用 `--case organize-files` 单独验证新建、重命名、回收站还原和移动。用 `--case preview-media` 单独验证图片、NFO、字幕预览及播放器。用 `--case preview-shortcuts` 验证预览改键、刷新后的键位、冲突和作用域。用 `--case drive-keyboard` 验证网盘快捷键改键、冲突拦截、搜索定位、重命名和批量移动。指定 `--output-dir PATH` 可将场景截图和 ARIA 快照保存到该目录。

运行 `.agents/skills/verify-115master/scripts/verify.sh file-tabs http://127.0.0.1:5262`，用真实鼠标坐标验证网盘卡片、列表和长廊中键打开新标签。图片、NFO 和字幕会在新标签预览。压缩包、音频和未知格式会定位到所在目录的对应条目，可从更多菜单继续操作。

验证「删除上级目录」时，只在本地演示中操作。进入「图片」，分别右键空白处和图片条目，确认框都应写明「全部文件 / 图片」及全部内容。取消后留在原地，确认后返回根目录并聚焦原排序中的下一个文件夹。删除末项时聚焦前一个文件夹，没有同级文件夹时焦点回到列表。刷新演示页即可重置。

确认后先核对账号，再通过 `drive115.file.getFiles` 按父目录记忆的顺序串行读取同级目录，找到目标与下一项即可停止。核对账号、翻页、删除和返回加载之间各间隔至少一秒。账号、路径或名称不符以及读取失败都会终止操作，删除失败须重新确认。

收藏页模拟实际接口的置顶组与普通组。每次进入收藏页默认使用「最近收藏」。按收藏时间排序时，列表与图片翻页沿用同一个查询内的归并顺序，分页读取复用图片预览请求队列。边界、同秒与切换回归可运行 `pnpm --filter @115master/monkey exec vitest run src/hooks/useDriveList/__tests__/favoriteTimeSort.test.ts`。

影库「最近收藏」通过 `drive115:list` 串行读取当前账号的收藏视频（`star=1`、`type=4`，不传 `o`），相邻收藏页请求至少间隔一秒。沿用网盘收藏页的 `star_time` 倒序归并，再按账号和文件 ID 匹配已入库版本。同一影片只显示一次，打开或播放时定位到最近收藏的版本。没有匹配影片时隐藏该片架。收藏结果在内存中复用 30 秒，当前页面成功收藏或取消收藏后立即更新，切换账号时清空。遇到登录失效、人机验证或限流信号（含 HTTP 418、业务码 770004）会停止本批元数据读取。

运行 `.agents/skills/verify-115master/scripts/verify.sh library-favorites http://127.0.0.1:5262` 检查桌面和手机宽度下的片架、查看全部、变更收藏及取消最后一部收藏后的显示。

在 `视频与字幕` 下的 `多格式样例` 中打开 `潮汐来信.nfo`，可查看影片详情、放大同目录海报和剧照，或切换到原文。打开 `发行说明.NFO` 可以检查纯文本预览。

用 `pnpm --filter @115master/monkey verify:mock http://127.0.0.1:5262 --case library` 检查影库主页、续播、详情及从匹配记录往返。影库优先使用索引中的文件标签，旧索引缺少标签时通过现有网盘列表入口串行翻页。

运行 `.agents/skills/verify-115master/scripts/verify.sh library-matching http://127.0.0.1:5262` 检查选目录、暂停与恢复、人工处理和自动重试。脚本只在本地模拟库将失败样本切到重试耗尽，检查冷却中的记录不能手动重试、耗尽后可手动恢复。在手机宽度下，脚本还会从影库选片更正一条记录，再刷新页面，按原文件名核对保存的结果。用新浏览器上下文打开 `/?sponsor=1#/drive/0` 可检查首次会话与后续访问的赞助提示。

在新浏览器上下文打开 `/?actorAliases=1#/library`，扫描「视频与字幕」，搜索「月森澪」或「水城零」都应显示 DEMO-001 与 DEMO-002。运行 `.agents/skills/verify-115master/scripts/verify.sh actor-aliases http://127.0.0.1:5262` 可同时验证旧记录、关键词组合、同名、缺图和共享占位图，证据存于命令打印的目录。

运行 `.agents/skills/verify-115master/scripts/verify.sh library-hero http://127.0.0.1:5262`，在宽窄窗口模拟触摸，检查首页主推影片的滑动、纵向滚动、独立按钮、自动轮播和减少动态效果。

运行 `.agents/skills/verify-115master/scripts/verify.sh film-sources http://127.0.0.1:5262`，从影库扫描进入普通影片和番号影片的「更多 → 资料来源」。场景在扫描索引副本中模拟旧记录与跨站重刮，检查桌面和手机的深浅色布局、窄屏滚动、回焦和下滑关闭，并在本地拦截外链，确认打开新标签页后原页位置不变。

运行 `.agents/skills/verify-115master/scripts/verify.sh film-refresh http://127.0.0.1:5262`，验证桌面和手机上的「影片详情 → 更多 → 重新获取数据」。场景通过实际刮削器读取本地模拟站点，检查重复提交、切片、失败重试、来源回显和 IndexedDB 读回。
运行 `.agents/skills/verify-115master/scripts/verify.sh libredmm http://127.0.0.1:5262`，核对 [LibreDMM 来源](libredmm.md)的设置、逐部匹配、旧片补齐和主动刷新。模拟运行只访问演示数据和本地图像。

运行 `.agents/skills/verify-115master/scripts/verify.sh film-credits http://127.0.0.1:5262`，从影库打开影片详情，在桌面点击和手机点按导演、主演与题材，核对列表中的影片以及返回后的焦点。

运行 `.agents/skills/verify-115master/scripts/verify.sh library-filters http://127.0.0.1:5262` 检查影库筛选弹窗的滚动、多选和重置。手动复现时，在新浏览器上下文打开 `/?mlGenres=long#/library`，扫描「视频与字幕」，再进入「番号」打开「筛选」，即可看到额外的 200 个演示题材。

## 演示范围与素材

### 最近播放

在 Space 侧栏或手机菜单中打开**最近播放**，也可直达 `/#/drive/recent`。进入最近播放或直接打开其中的演示视频时，会创建虚构的自然影集。视频共用仓库的 `video/demo.mp4`，封面来自 `video/public/film/covers`。

在地址的 `#` 前加 `?recent=verify` 可检查使用 Web 历史字段直接展示整页记录。切换文件浏览的加载方式可验证分页或滚动追加。加 `?recent=page-error` 可测试第二页失败后重试。把值换成 `empty`、`hidden`、`disabled`、`expired`、`unknown`、`denied` 或 `limited`，分别检查空列表、记录隐藏、记录关闭、登录失效、开关未知、无权查看和首次限流。

运行 `.agents/skills/verify-115master/scripts/verify.sh recent-playback http://127.0.0.1:5262`，将端口替换为本工作树的监听端口。模拟数据只用于页面交互验证。登录后的视频历史字段、隐私开关适用范围、分页顺序、文件关联及跨端断点仍需核实。

### 其他素材

本地演示提供原画播放、液态频谱的 HLS 播放和模拟离线任务，不验证真实登录、OSS 上传、云转码、MCP 会话授权或第三方抓取。未实现的请求会明确报错，开发页禁止外部网络资源。素材均为虚构数据。`demo.mp4` 复用仓库 [FFmpeg 测试生成脚本](../../apps/monkey/src/utils/clipper/__tests__/fixtures/timeline/generate.mjs) 生成的样本。`fixtures.json` 及其中列出的素材通过 `python3 apps/monkey/dev/mock/generate-assets.py` 生成，需要 Pillow 和 FFmpeg，可通过 `FFMPEG_BIN` 指定 FFmpeg 路径。

### 影库演员别名

搜索番号影片时，影库用已有头像缓存或文件清单建立别名。候选姓名须在 [Gfriends 文件树](https://github.com/gfriends/gfriends#json-文件树) 指向完全相同的头像路径集合，并且至少有一个文件以组内姓名命名。路径保留厂牌目录，忽略更新时间参数。影库用来源人物链接、同片分别署名和性别冲突排除有歧义的组。目录缺少稳定人物 ID，指向不同头像集合的姓名以及无法核对的同名仍可能缺少别名。搜索遇到头像库不可用时继续匹配原署名和现有来源链接中的别名。

### 影库封面

影片详情和竖版海报卡片先显示本地设计封面。番号图片按可见性加载，首页横幅、继续观看、卡片和详情复用相同的来源校验、请求和缓存。影库番号封面与长廊在线配图共用队列，详情和主推优先。不同图片主机可并行读取，全页队列最多同时读取六张。队列按图片 URL 的 `hostname` 分组，忽略大小写、末尾的点、协议和端口。同一主机跨来源共用一个名额。`www.javbus.com` 两次启动至少间隔 500 ms。`pics.dmm.co.jp` 每页前四次启动之间至少间隔 400 ms，第四次启动后恢复为至少 500 ms。其他主机至少间隔一秒（见[节拍实测](artwork-pacing.md)）。限流、验证或服务错误只冷却对应的图片主机，至少等待 30 秒，并遵守更长的 `Retry-After`。

可见条目缺图或确认原图失效时，先查同一影片已保存的另一图种，再按启用的番号来源至多补查一次。补查经共享来源队列执行，最多发出两次串行的元数据请求。只有核对影片并成功解码后，才会写回仍匹配当前记录的图片。补查暂时失败时保留设计封面，确认缺图且仍可见的详情和竖版卡片可复用长廊截帧器。视频源、播放列表和分片读取沿用后台片源通道，至少间隔一秒。测试使用本地素材，真实账号按项目的只读和账号级频控约束调试。
