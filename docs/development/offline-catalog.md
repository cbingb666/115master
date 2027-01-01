# 离线资料库

在 MASTER 的「偏好设置 → 影库 → 影片来源 → 离线资料库」安装 R18.dev。用户可以下载固定的 2026-12-29 版，或选择上游的新版 SQL.gz 文件。首次安装成功后自动启用。替换已有版本保留开关。停用仍占磁盘，删除同时清除下载断点，已保存的影库资料不受影响。安装不会自动触发全库重扫。

## 已实现的范围

- 仅在 `https://115.com` 和本地模拟页开放。使用同一浏览器和存储分区的标签页共享公开快照。清除站点数据会删除资料库。OPFS 与 IndexedDB 对同源页面没有保密性，不要导入私人或含账号信息的文件。
- 普通影库查询保留本地 NFO 优先规则，识别出番号后先查已启用的离线库。即使在线来源为空也可以匹配。主动刷新且配置了在线来源时，仍执行原有在线刷新。首页默认详情、播放器和长廊也查询离线资料。播放页命中时在线标签按需加载。
- 本库按规范化的完整 dvd_id 查询。保留数字厂商前缀及尾码，多个候选、缺标题或无结果交还原有来源。只有内容 ID 而无番号的行暂不收录。资料包括标题、简介、发行日期、时长、演员、导演、分类、厂商、系列和可验证的封面路径。图片没有打包，加载图片与已有的后台补缺仍可能联网。
- 下载和导入由用户发起，版本检查和更新均为手动。支持 gzip 和未压缩文本。ZIP、Zstandard、差分更新、仅离线模式、跨域共享、SQLite 和不支持 OPFS 时的大库备用存储尚未实现。已有[动画索引](title-identity.md)沿用自己的加载流程。

## 样本与约束

| 样本 | 实际输入与用途 | 对架构的要求 |
| --- | --- | --- |
| [R18.dev](https://r18.dev/dumps) | gzip 压缩的 PostgreSQL 文本转储，多表关联，查番号和内容 ID | 流式处理、磁盘临时分区、一个键对应多个候选 |
| [项目现有动画索引](title-identity.md) | bangumi-data 和 Anime Offline Database 两个独立 JSON.gz，压缩后分别为 528,319 和 2,875,629 字节 | 小库快速加载、别名交叉验证、保留[各自的署名和许可](../../third-party/anime-index/README.md) |
| [Bangumi Archive](https://github.com/bangumi/Archive) | 每周发布 ZIP，[发布清单](https://github.com/bangumi/Archive/blob/master/aux/latest.json) 中 2026-12-29 包为 476,490,407 字节，附 SHA-256 | 按成员选择条目与章节，关联作品 ID。与现有 bangumi-data 区分 |
| [IMDb 非商业数据集](https://developer.imdb.com/non-commercial-datasets/) | 每日更新的 TSV.gz，2027-01-01 查询 title.ratings.tsv.gz 响应头为 8,844,211 字节 | 只按 tconst 补评分和票数。个人非商业使用受条款约束，暂按用户自行导入设计 |
| [av18live 元数据](https://github.com/av18live/japanese-adult-video-metadata) | 项目说明列出 634 条视频，作品、演员、厂商、标签分为四份 JSON | 适合作为多文件一致性样本，固定同一提交再读取，不据此推断全库覆盖率 |
| [jav-atlas](https://github.com/MagicBude/jav-atlas) | 分散的演员、作品与关系 JSON，按来源区分 | 可研究人物补充和别名冲突。没有核实稳定整包及分发条件，暂不从浏览器逐文件采集 |

后四项用于验证设计适用范围，尚未做全量导入。接入前分别记录原始出处、许可、署名、允许的获取方式及更新政策。能够公开下载不代表可以重新打包发布。未确认再分发许可时不托管派生包。用户导入的私有数据不参与跨账号共享。

### R18.dev 实测

对[最新包入口](https://r18.dev/dumps/latest)的 2026-12-29 快照做了一次流式统计。压缩文件 SHA-256 为 `6ab60b4f0a160666691c07ccfbdac41108a28009156919ba32331e8aff27706a`，用于复核本次样本，不能替代上游签名。入口返回 307，最终对象对首 65,536 字节请求返回 206 和正确的 Content-Range。该结果只验证了本次 HTTP 客户端，脚本管理器的重定向和分段行为仍需测试。

| 指标 | 结果 |
| --- | ---: |
| 压缩字节 / 展开字节 | 281,450,544 / 1,412,478,824 |
| COPY 表数 / derived_video 行数 | 19 / 1,935,591 |
| dvd_id 为空的行数 | 409,539 |
| 不同的非空原始 dvd_id | 1,288,431 |
| 至少出现两次的不同非空 dvd_id | 233,078 |
| 作品与演员关联行（derived_video_actress） | 2,518,975 |
| 作品与分类关联行（derived_video_category） | 9,707,573 |

复核时对 gzip 原始字节做摘要，解压后按 COPY 头取得列序，逐行按制表符拆分，到单独的 `\.` 行结束。统计 dvd_id 时排除空串和 `\N`，保留大小写及原始转义。行数不代表独立作品数，重复键也不等于误配率。参考 [Javinizer-Go 的导入器](https://github.com/javinizer/javinizer-go/blob/5b67240393a8bb467cd6bf495a30aaf2655d9bc2/internal/r18devdump/import.go)及[多版本样本](https://github.com/javinizer/javinizer-go/blob/5b67240393a8bb467cd6bf495a30aaf2655d9bc2/internal/r18devdump/testdata/service_variants_2026-10-20.md)，作品行以原始 (content_id, service_code) 标识，关联表按原始 content_id 连接。不能把番号直接用作唯一主键。

## 安装与读取流程

```text
固定版本分段下载 ─┐
                  ├─ SHA-256 → 流式解压 → 解析 → 临时分区 → 归并 → 只读快照
本地文件选择 ─────┘                                                │
                                                       验收后切换活动版本
                                                                   │
影片服务 ← 校验候选与字段出处 ← Worker 按块解压 ← 读取索引页 ← IndexedDB
```

### 获取和更新

[注册表](../../apps/monkey/src/offline/definitions.ts)随应用发布。固定包直接使用上游不可变文件名，并在脚本中锁定长度和 SHA-256，不在仓库分发原始或派生资料。下载使用匿名 GM 请求，禁止重定向。[分段下载器](../../packages/offline-catalog/src/download.ts)串行请求 8 MiB 分段，校验 206、Content-Range、编码和实际长度。拒绝拼接完整的 200 响应。网络失败或手动停止后保留已写完的分段，重试按长度恢复，合并后必须通过整包摘要校验。管理器不支持 Range 时可手动导入。用户自选文件计算摘要用于版本追溯，文件名中的日期仅用于展示。

[浏览器安装管理](../../apps/monkey/src/offline/catalog.ts)用 Web Locks 限制同一存储分区只运行一个安装任务。预检剩余配额按压缩大小的七倍估算，当前快照建议预留 2 GB。浏览器配额估计不保证实际可用空间。OPFS 每次创建独立目录，先写文件并读回样本，再持独占锁在 IndexedDB 单个事务中发布指针。查询持共享锁并重读指针。跨页广播使旧读取器失效。提交前失败不替换旧版，取消构建后需要从压缩包重新解析。崩溃遗留目录在下次安装或卸载时清理。

### 数据处理

[核心包](../../packages/offline-catalog/src/index.ts)通过 Workspace 注入文件操作。[导入器](../../packages/offline-catalog/src/install.ts)对压缩输入做增量摘要，分块解码 UTF-8。解析器只消费登记表的 COPY 行，不执行 SQL。单包上限 512 MiB，R18.dev 解压上限 2 GiB。字典表保留在安装 Worker，作品和关系按原始 content_id 写入最多 128 个分区，逐区归并、排序演员、删除临时文件。单分区超过 48 MiB 时拒绝安装。服务类型参与作品主键，关联表共享内容 ID。

[快照格式](../../packages/offline-catalog/src/snapshot.ts)由 data 和 index 两个文件组成。每个独立 gzip 块最多容纳约 65,536 个 UTF-16 码元的 JSON 行。索引采用 16,384 个桶和每项 12 字节的哈希、偏移及压缩长度。哈希只缩小查找范围，解压后必须比较完整键。lookupMany 合并相同索引页和记录块，按输入顺序返回候选数组。只读 Worker 按需启动，缓存最近 16 个解压块。单条宿主查询设 800 ms 取消信号，故障回退，避免在查询路径启动安装。

[影片适配器](../../packages/movie-source/src/offline/r18.ts)负责作品身份、字段映射和封面路径校验。影库的字段出处保留 R18.dev、输入摘要和原始复合主键。离线来源不加入在线注册表，不改变网络来源数量、请求限额和熔断状态。

## 接入其他库

1. 查明来源、许可、再分发条件与更新方式。固定版本登记 HTTPS 地址、长度和摘要。在浏览器脚本声明所需连接域，静态 CDN 和动态模块沿用项目统一入口。
2. 在 movie-source 中实现 ImportAdapter。create 每次安装独立初始化，consume 接收文本行，emit 按关联键写入可序列化的中间行，finish 校验必需结构，join 按分区返回键和投影记录。无关系的表可以直接使用查询键分区。参考[合成单表测试](../../packages/offline-catalog/src/catalog.test.ts)和多表 R18.dev 实现。
3. 在浏览器注册表添加描述、适配器、查询键和候选判定函数。改变索引布局或匹配规范时提升 format，旧版本应重新安装。更新影片来源类型、出处校验和展示名称，补充错号、多候选、缺表、损坏和回退用例。当前宿主只接入按番号查整部作品的能力，别名解析和单字段补充需要各自的消费入口。
4. 检查断网、取消、分段响应、配额不足、升级失败、跨页读取和删除。不要向仓库提交真实快照、凭据或账号数据。

## 验证与实测

```bash
pnpm --filter @115master/offline-catalog test
pnpm --filter @115master/movie-source test
pnpm --filter @115master/monkey verify:mock http://127.0.0.1:5262 --case offline-catalog
```

最后一项需要[本地模拟服务](local-mock.md)。它在独立 Chromium 上下文用合成压缩包验证安装、刷新、错误更新保留旧版、影库查询、停用和删除，并检查没有请求远端资料。真实 115 页面调试仍按[现有门控](playwright-115.md)进行。

2027-01-01 在本机无头 Chromium 以完整 2026-12-29 快照测试安装 Worker 和同一快照读取算法。导入约 68.4 秒，输出 1,526,052 条带番号的记录，两个文件合计 192,203,777 字节。打开索引后直接批查 SSIS 系列 001 到 1000，约 471 ms，505 个键仅一个候选，444 个有多个候选，51 个无候选。统计未包含脚本管理器下载、宿主逐条调度、图片或联网耗时。该系列不能代表全部作品的命中率，结果也不构成其他设备的性能保证。
