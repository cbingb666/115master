# 影库标题识别

`ScraperEngine` 先读 NFO，再按已启用的来源取片目信息。动画索引只为 Bangumi 和 AniList 补充 ID。电影或剧集的常规来源全都未命中时，后台可以用 Wikidata 补查，然后只向一个已启用且支持该 ID 的来源查询。前台返回常规查询结果，影库在后台补查成功后写回匹配。

## 身份与更新

- 动画候选由来源和快照版本标识，包含别名、发行年、作品类型与站点 ID。索引按规范化别名精确查找，季号来自作品标题，第二季及以后须有对应季号。两个索引靠共享站点 ID 对齐，冲突候选交回原有来源判断。
- Wikidata 接受唯一的精确别名、作品类型及首发年匹配，按类别、标题和年份共享同一次查询。已知外部 ID 时沿用原始输入。剧集补查用 IMDb ID 并保留原查询的季号。电影可用 IMDb 或 TMDB ID。
- 动画下载只在启用 Bangumi 或 AniList 的影库识别中触发，或由宿主显式预热。浏览器后台串行下载两份独立快照，检查压缩字节数、摘要、格式和版本，再写入本地缓存。应用升级后优先读旧版，更新失败时继续使用旧版。索引冷启动期间仍能照常查现有来源。
- Wikidata 首次补查最多发出两次串行 HTTP 请求，间隔至少 650 ms，最多占用一个 Wikidata 在途槽，同时最多执行一项索引下载。通常按常规刮削的 5 秒总预算执行，Wikidata 自身上限 3.5 秒。429、503 和 `maxlag` 触发分源冷却。服务端 `Retry-After` 超过熔断显示窗口时仍会约束发包。成功证据缓存 7 天，确定无结果缓存 1 小时。

Wikidata 的结构化数据采用 CC0，项目保留来源链接。在线请求使用 Action API 查至多五个实体，提供 API 客户端标识，发送清洗后的片名，不发送账号信息、路径或文件标识。[数据许可](https://www.wikidata.org/wiki/Wikidata:Licensing) · [数据访问](https://www.wikidata.org/wiki/Wikidata:Data_access) · [API 礼仪](https://www.mediawiki.org/wiki/API:Etiquette)

## 生成索引

下载固定版本的 [bangumi-data 0.3.242 数据](https://unpkg.com/bangumi-data@0.3.242/dist/data.json) 和 [Anime Offline Database 2026-27 的 minified JSON](https://github.com/manami-project/anime-offline-database/releases/tag/2026-27)，保存在仓库外。原始输入的 SHA-256 分别是 `4d55dab3ee480e4c07e41b5c62db8e639971e87fd289273799aec5d4d0296bc0` 和 `395be786fb2f98f1fca9e963911b9332110098a080e7e2569902bbc5641d1a41`。

```bash
node scripts/build-anime-title-index.mjs /tmp/bangumi-data-0.3.242.json /tmp/anime-offline-database-2026-27.json
```

生成的压缩文件分别是 528,319 和 2,875,629 字节，解压后合计 11,427,362 字节。更新 Bangumi Data 时更新生成脚本中的版本和源数据，提交新快照与清单，保留旧版文件供仍在运行的客户端读取。Anime Offline Database 上游已归档，2026-27 是原项目的最后发行版。切换到其他维护项目时须重新核对来源、数据格式与许可证。[索引署名与许可](../../third-party/anime-index/README.md) · [归档仓库](https://github.com/manami-project/anime-offline-database)

## 验证

```bash
pnpm --filter @115master/movie-source build
node scripts/bench/title-resolution.mjs
node scripts/bench/title-resolution.mjs --candidate
pnpm --filter @115master/movie-source test
pnpm --filter @115master/media-library test
```

公开作品对照向实际元数据来源发送少量串行请求。两次 Node 运行各自创建新的元数据缓存，并各跑一轮冷、暖缓存。候选组先从本地压缩文件加载索引，耗时另列。有账号的 115 文件只用 `pnpm playwright:115-live` 的项目门控入口验证。登录缺失时由使用者运行 `pnpm dev:setup cookie`，凭据写入仓库外 `~/.config/115master/credentials.env`。本地故障测试使用内存存储和虚拟时钟。

### 公开作品实测

2026-12-26 在主干 `0bfc14b2` 上先跑基线，再用相同的[固定文件名与来源 ID](../../scripts/bench/title-resolution.mjs)跑三源候选。每类各 3 部公开作品，用人工指定的媒体类别测标题识别，电影与剧集只启用 Cinemeta，动画只启用 AniList。

| 缓存与类别 | 样本量 | 基线 命中 / 误配 / 未命中 | 候选 命中 / 误配 / 未命中 | 基线 / 候选耗时合计（ms） |
| --- | ---: | --- | --- | ---: |
| 冷 · 电影 | 3 | 1 / 0 / 2 | 1 / 0 / 2 | 1569 / 1775 |
| 冷 · 剧集 | 3 | 0 / 0 / 3 | 0 / 0 / 3 | 1113 / 815 |
| 冷 · 动画 | 3 | 1 / 0 / 2 | 3 / 0 / 0 | 506 / 1829 |
| 暖 · 电影 | 3 | 1 / 0 / 2 | 1 / 0 / 2 | 0 / 1 |
| 暖 · 剧集 | 3 | 0 / 0 / 3 | 0 / 0 / 3 | 1 / 1 |
| 暖 · 动画 | 3 | 1 / 0 / 2 | 3 / 0 / 0 | 0 / 0 |

冷缓存请求数为 Cinemeta 8 → 8、AniList 1 → 3、Wikidata 0 → 1。两组暖缓存请求数均为 0。两份动画索引读取本地压缩文件，CDN 请求数均为 0，候选首次加载耗时 1234 ms，未计入表内。变多的 AniList 请求来自原来跳过的中文标题，现在可用站点 ID 查询。

候选的第一笔 Wikidata 实际请求返回 429，随即停止向该来源发包。其余来源未见限流。本次真实运行覆盖了动画提升，电影和剧集的线上提升仍待验证。公开样本量与来源配置有限，耗时包含网络抖动，不能外推成账号识别率或延迟承诺。没有读取真实 115 文件或使用账号凭据。

### 本地故障注入

- 24 集整季只发 1 个 AniList 请求，暖缓存复查再发 0 个。季号不符和同名冲突不采用索引 ID。
- 同一文件的前台先返回，后台补查后仍能写回影库。同作品不同副标题共用 2 个 Wikidata 请求，一个订阅者取消后另一个仍能完成。
- 1800 ms 和 5000 ms 请求分别保留各自截止时间。挂起的传输在本地截止后回退到常规未命中结果。
- 注入 429 与 3600 秒 `Retry-After`，第 3,599,999 ms 仍禁止发包。两个刷新调用合并为一次。模拟断网时，失败的新索引更新保留旧版且可继续按索引识别。
- Chromium 从本地回环读取两份已发布快照，用浏览器 SHA-256 和 gzip 解压接口校验并加载，24 集命中且只调用了 1 次模拟 AniList。用提交 ID 从 CDN 另行下载两份文件时，摘要均与清单相符。
