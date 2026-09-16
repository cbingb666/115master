# 云下载支持种子文件：实现调研

日期：2026-09-16。范围：研究实现路径，未修改业务代码，未使用账号上传文件或创建云下载任务。

## 结论

建议在现有云下载弹窗增加「种子文件」模式，走「上传 .torrent → 115 解析 → 勾选文件 → 创建 BT 云下载任务」。项目已有上传和 BT 接口封装，主要工作是核实服务端契约、补齐参数及响应类型、实现交互与异步状态。

首版建议支持一次选择一个本地种子、展示文件清单、选择保存目录和提交；网盘内种子可随后增加文件菜单入口并复用解析后的流程。现有链接批量下载保留原交互。

## 仓库现状（已阅读源码）

| 能力              | 位置                                                              | 判断                                                                                                                                         |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 云下载表单        | `apps/monkey/src/components/CloudDownload/CloudDownload.tsx`      | 只有文本链接、剪贴板、配额和目标目录展示                                                                                                     |
| 提交流程          | `apps/monkey/src/hooks/useDriveAction/useCloudDownloadAction.tsx` | 将每行链接送入 `postOfflineAddUrls`，成功后返回 boolean；可沿用目录和弹窗收尾约定                                                            |
| 种子解析、BT 提交 | `packages/drive115/src/clients/offline/client.ts`                 | 已有 `postOfflineTorrent` / `postOfflineAddTaskBt`，分别调用 `ac=torrent` / `ac=add_task_bt`                                                 |
| BT 契约           | `packages/drive115/src/clients/offline/{req,res}.ts`              | 请求有 pickcode、sha1、info_hash、wanted、savepath；BT 提交缺 `wp_path_id`；`wanted` 类型仅允许 0/1，历史源码出现 -1，响应字段需对照真实数据 |
| 接口测试          | `packages/drive115/src/__tests__/offline.test.ts`                 | 已验证 mock 请求转发；不能证明线上响应形状和目标目录语义                                                                                     |
| 简单上传          | `packages/drive115/src/clients/upload/client.ts`                  | `upload()` 接收 Blob，返回登记结果 `data.pick_code`、`data.sha1`；可作为小种子文件的最短接入路径                                             |
| 可控上传          | `packages/drive115/src/clients/upload/multipart-upload.ts`        | `MultipartUpload` + `BlobFileSource` 支持进度与中止等控制，返回 `pickcode`、`sha1`；需要强取消语义时优先复用                                 |
| 上传队列          | `apps/monkey/src/uploads/{queue,runtime}.ts`                      | 已维护上传结果；runtime 完成事件只给 cid，并非等待某个上传任务结果的接口，接入云下载前需要明确任务关联                                       |
| 目录选择          | `apps/monkey/src/components/FileBroswer/useFileBrowserDialog.tsx` | `pick` 只有 move/save 目录选择意图，不能直接当作网盘种子文件选择器                                                                           |

以上路径均相对于仓库根目录。旧 `packages/drive115/docs/upload-api.md` 仅作背景，上传成功判定以当前源码的实际登记结果校验为准，不能只看 HTTP 200。

## 建议实现流程

1. 用户切换到种子模式，选择 `.torrent`。文件控件同时允许 MIME 为空的种子；扩展名只是筛选，不代表内容有效。零字节直接拒绝；大小阈值要标成产品限制，不能冒充 115 官方上限。
2. 显示种子上传位置。首版可明确上传到用户选定的保存目录，并保留源种子；源种子所在目录与最终内容目录是两个概念，不要依靠上传目录隐式决定 BT 目标目录。
3. 上传后取得 `pickcode` 和完整种子文件的 `sha1`。若登记响应缺必需身份，不进入解析；可用现有哈希能力补算 sha1，或查询已登记文件信息，不能把缺失值当有效结果。
4. 等待离线空间请求成功，取得签名信息，再调用 `postOfflineTorrent`。依据服务端文件清单展示名称、大小、默认选中项；保留原始索引，筛选和排序不能重新编号。
5. 用户选中文件并确认目标目录；至少选一项，解析期间和提交期间禁止重复提交。
6. `postOfflineAddTaskBt` 提交 `info_hash`、逗号分隔的 `wanted`、`savepath` 和目标父目录 `wp_path_id`（参数契约需按下文外部证据及实测确认）。成功后沿用现有 toast、关闭和刷新流程，并刷新配额。

推荐将种子状态和异步编排放入独立 composable / 应用服务，`CloudDownload` 负责渲染和事件；HTTP/响应归一化继续留在 drive115 包。不要把上传、解析、选中状态全部塞进现有 `onConfirm`。

## 必须处理的边界

- **签名准备**：当前 store 是立即启动的 `useAsyncState`，不等于提交时已经 ready。当前链接路径使用 `time: Date.now()`，而 `OfflineSign` 注释说明 time 来自 space；新流程应核对服务端契约，避免沿用未经证明的时间戳做法。
- **取消和换文件**：用中止能力或请求代次阻止旧解析结果覆盖新文件；关闭弹窗后不得继续自动创建 BT 任务。简单 `upload()` 没有 signal 参数，忽略旧结果不等于上传被取消。若要求真实中止，复用可控上传或补充 signal 传递。
- **失败后重试**：解析失败保留已上传身份，提交失败保留文件选择和目录；不要每次重试都重新上传。提交超时属于结果不明，应先查任务列表核对 info_hash，不能盲目自动重复提交。
- **清理策略**：首版明确保留上传的种子，取消解析也可能留下已上传文件；后续清理仅针对本次创建且身份明确的源文件，不能删除用户原有网盘种子。
- **服务端约束**：额度、验证码、登录失效、种子不支持及资源寻找失败要分别反馈；「任务已创建」不等于「内容已下载完成」。BT v2、混合种子、最大种子大小和会员限制需实测，不能从普通上传上限推导。

## 为什么不首选「种子转磁力」

本地解析种子并生成磁力可以复用已有链接入口，但不会把种子元数据送给 115，也不能自然提供本方案的服务端文件选择流程。能否取到元数据仍依赖服务端能力，需要另外验证。

尤其不要把完整文件 sha1 当作 info_hash：BitTorrent v1 的 info_hash 是种子内原始 bencode `info` 段的 SHA-1；二者用途不同。来源：[BitTorrent BEP 3](https://www.bittorrent.org/beps/bep_0003.html)。因此该路线适合作为可选快捷功能，不作为完整种子支持的默认实现。

## 实施与验证顺序

1. 使用合法、自有内容生成的小型多文件种子，先验证上传登记、解析响应及选择部分文件下载到非根目录的完整链路，记录脱敏 fixture；另验证网盘已有种子是否可直接解析。
2. 按实际 fixture 修正请求/响应契约，补 BT 目标目录测试；不要仅增加 UI 而保留未确认的响应类型。
3. 按仓库 Red-Green-Refactor 规范实现单种子纵向流程，公共行为测试覆盖原始索引、空选择、目标目录、签名未就绪、换文件竞态、失败重试及取消后不提交。
4. 补充相关 Story 的文件选择、列表勾选、加载和错误交互；运行定向单测、相关 Story 和类型检查，完整交付时运行仓库总闸门。
5. 扩展网盘种子右键入口、拖放和多种子队列；这些不必作为首版前置条件。

研究阶段未运行测试：没有修改可执行代码。当前证据足以确定实现路线，但上线前仍需真实账号契约验证。

## 外部源码证据与接口版本差异

## 结论与接口流程

**建议复用现有上传能力，再调用种子解析与 BT 任务接口。** 历史客户端完整实现了 `本地 .torrent → 普通网盘上传 → pickcode + sha1 → torrent → 文件选择 → add_task_bt`，不要求客户端实现 BT 下载器。[115wangpan 的完整实现](https://github.com/shichao-an/115wangpan/blob/master/u115/api.py)

旧 Cookie 接口的具体证据来自另一个独立客户端：[the-115-api 源码](https://github.com/J3n5en/the-115-api/blob/master/f115api.py)。其流程为：

1. `?ct=offline&ac=space` 获取响应里的 `sign` 和 `time`，后续一起提交；不是自行用本地时间替代响应时间。
2. `?ct=lixian&ac=get_id&torrent=1` 获取上传种子的目录 `cid`，按普通文件上传，取得 `data.pick_code`、`data.sha1`。
3. `POST /lixian/?ct=lixian&ac=torrent` 提交 `pickcode, sha1, uid, sign, time`。
4. 从响应读取 `info_hash`、`torrent_name`、`torrent_filelist_web`。该实现对完整原数组逐项计数，把 `wanted != -1` 项的原始索引拼为逗号字符串。
5. `POST /lixian/?ct=lixian&ac=add_task_bt` 提交 `info_hash, wanted, savepath, uid, sign, time`，其中 `savepath` 取种子名。

上述代码已归档，适合作为已有旧接口的流程交叉证据，不足以证明旧域名、字段与返回结构今天仍完全有效。尤其不能由 `wanted != -1` 推断 `-1` 是“禁止选择”；它只证明该历史实现把这种项默认排除。

## 当前客户端的交叉核对

研究读取了 p115client 当前主分支原始源码，并通过 GitHub API 确认 `client.py` 最近提交为 `34a5d94e8104a01c6a9e6bb4a12296d0e945b206`（2026-08-29）。[固定版本源码](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py)

| 事项     | 源码依据与实现含义                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选择索引 | `clouddownload_task_add_bt` 文档明确 `wanted` 从 0 计数、逗号分隔。视图过滤/排序后不能重新编号，需保存服务器数组原索引。                                                  |
| 目录     | `wp_path_id` 是下载目标目录 id，`savepath` 是其下面的相对路径；不能拿目录 id 填 `savepath`。                                                                              |
| 种子目录 | `get_id` 的 `cid` 表示种子存放目录，`dest_cid` 表示下载目录；调用可能创建缺失的目录。两者不能混为一谈。                                                                   |
| 路由差异 | 新源码使用 `clouddownload.115.com`；BT 提交默认走 `/lixianssp/` 并作 RSA 包装，另有 `/web/` 路径；解析默认 Web GET、以 `sha1` 查询。不能只替换旧 URL 而保留任意请求编码。 |
| 上传     | 网页上传封装仍采用 `sampleinitupload.php → 返回 host 的 multipart POST`；这是普通文件上传，可优先复用仓库已有 uploader。                                                  |

相关定位：[目录](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L6479)、[BT 提交](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L6809)、[解析](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L7452)、[上传封装](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L27877)。

## 不要混淆 Open API 与现有 Cookie API

p115client 的 Open API 封装使用 `/open/offline/torrent`，入参是 `torrent_sha1, pick_code`；提交使用 `/open/offline/add_task_bt`，字段是 `info_hash, pick_code, torrent_sha1, wanted, save_path, wp_path_id`。这与 Cookie API 的 `sha1/pickcode/savepath` 命名不同。[解析源码](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L2548)、[提交源码](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L2299)

源码引用了官方语雀文档：[解析 BT 种子](https://www.yuque.com/115yun/open/evez3u50cemoict1)、[添加 BT 任务](https://www.yuque.com/115yun/open/svfe4unlhayvluly)，但本次工具无法取得页面内容。因此以上 Open API 参数仅按客户端源码确认，**没有声称读过官方文档正文**。对本仓库而言，没有必要为了这一功能切换整套鉴权。

## 为什么不默认“种子转磁力”

BT v1 的 `info_hash` 是 `.torrent` 内原始 bencode `info` 片段的 SHA-1，不是整个种子文件的 SHA-1。若自行解析后再序列化错误，还可能改变 hash。[BEP 3 原始规范](https://www.bittorrent.org/beps/bep_0003.html)

因此现有上传回传的文件 `sha1` 应用于 115 种子解析，服务器回传的 `info_hash` 应用于任务提交。这两个值需分开建模。把种子转成仅有 info-hash 的磁力链接，也没有向服务器交付原始种子元数据；在服务器不认识该种子时是否可用，本次没有证据。以上传+服务端解析作为首版更符合已找到的客户端流程。

## 实现前必须补齐的验证

这些是待验证项，不是已确认限制：

- 使用许可明确的小型 BT v1 种子验证：旧解析/提交接口今天是否仍可用，实际响应字段与 `wanted` 默认值语义，文件路径、大小、是否存在独立索引字段。
- 非根目标目录 + 多文件种子只选第 0、第 2 项，检查真实下载位置及文件集合；同时验证筛选/排序不会破坏原索引。
- 同次服务端 `sign/time` 的使用、过期与刷新策略；未找到足够证据证明当前本地毫秒时间一定被接受或一定失败。
- 文件大小上限、最大文件数、会员/配额、私有种子、v2-only/hybrid 种子支持范围均未找到可直接依赖的权威约束，不应凭经验写死产品承诺。
- 上传成功但解析失败或用户取消后的种子保留策略；默认不自动删除已有网盘文件。只有明确追踪本次新上传文件且产品定义清楚，才考虑清理。
- 提交请求超时不能立即无条件重试：可能服务器已创建任务，应先按 info-hash 查任务状态，避免重复副作用。

## 实现记录（2026-09-16）

用户确认按上传种子的方案实现，并确认测试接缝为云下载弹窗与 drive115 公共接口。

已实现单种子文件选择、上传与服务端解析、原始索引勾选、保存目录和子文件夹名称、解析失败复用已上传身份、取消上传与丢弃过期结果、提交结果不明时先查询任务以避免重复提交。源种子保留在上传时选择的目录中。未增加本地转磁力或网盘内种子入口。

验证结果：

- 全仓类型检查通过；本次改动的 ESLint 通过。
- 云下载定向单测 17 个通过，drive115 全包 164 个单测通过。
- 完整 Storybook 浏览器矩阵 966 个测试通过（UI 788、Monkey 178）。
- 父 Canvas 检查 85 个场景通过（UI 62、Monkey 23）。
- 两套 Storybook 静态构建及显式测试索引检查通过。
- `pnpm verify` 在 Monkey 全量单测阶段被未修改的 `FileItemThumbnail.test.ts`（1 项背景类断言）和 `SeekAnimation.test.ts`（7 项秒数空格断言）中断；其余 384 项 Monkey 单测通过。后续验证阶段已单独运行。

本次没有向真实 115 账号上传种子或创建下载任务；线上种子接口兼容性仍需账号环境验收。

## 交互与接口修正（2026-09-16）

- 取消原生文件选择会冒泡触发父弹窗的 `cancel` 处理器，已通过实际云下载弹窗复现 `open → closing`，并在文件控件阻止该事件冒泡。浏览器测试同时确认普通 Esc 仍关闭弹窗。
- 移除链接 / 种子切换模式。初始表单同时提供两个入口，输入链接后隐藏种子区域，选中种子后隐藏链接区域；清空链接或移除种子后恢复另一入口。选中文件立即上传解析，失败后保留文件并支持重试，取消文件选择不关闭弹窗。
- 只提交当前输入的来源。已经选中种子后，迟到的剪贴板读取结果不会隐藏种子、回填隐藏链接或混入提交。
- 用户报告 `undefined action!` 被当作 JSON 解析。旧封装使用的 `/web/lixian/` POST 与当前客户端源码不一致，已按 [p115client 固定版本源码](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L7452) 修正：解析用 `GET https://clouddownload.115.com/web/?ac=torrent&sha1=...`；BT 用该 `/web/` 路由 POST，`ac=add_task_bt` 放入表单；重试核对任务使用同路由 GET `ac=task_lists&page=...`。种子流程不再依赖旧 `space` 签名接口，历史 `postOfflineTorrent` 入口转发到新解析方法。
- 匿名 GET 探测当前解析路由得到 JSON 登录错误；响应头允许 `https://115.com` 携带凭据跨域读取。匿名访问旧路由同样先返回登录错误，因此没有据此断言旧路由在登录状态下的具体行为。自动测试在 HTTP 边界注入用户报告的原始文本，验证公共 API 不再访问旧解析路由。

本轮按已确认的公共测试接缝验证，未使用真实账号上传文件或创建任务。类型检查、ESLint、云下载 22 项定向单测、drive115 全包 165 项单测、种子表单两个主题的 14 项浏览器测试、Monkey Storybook 静态构建及显式测试索引检查均通过。

界面收尾：移除上传前的说明，标签改为“种子文件”，用中文按钮和文件名展示替代浏览器自带的英文文件选择文案；选择区域沿用链接输入框的背景和圆角。剪贴板无法识别链接时使用错误色。配额移入弹窗底部，桌面位于按钮左侧，窄屏单独左对齐一行，两个按钮等宽。已检查 1280px、375px、320px 预览及长文件名，未发生横向溢出；真实文件选择器能打开并回填文件名。相关 22 项单测、14 项浏览器测试、类型检查、ESLint 与静态 Storybook 构建通过。

最新交互调整：种子入口改为带文件图标的卡片，提供可见的选择 / 更换按钮和移除操作；粘贴、全选、清空统一使用带轮廓与背景的按钮。种子清单复用 FileItem 的 FileIcon 及行外观，复选框使用相同的主题选中色，文件大小在手机上移到文件名下方。互斥输入与剪贴板竞态通过先失败、后修复的弹窗测试验证；本轮 23 项定向单测、14 项浏览器测试、类型检查、ESLint 和 Storybook 构建通过，1280px / 375px / 320px 预览无横向溢出。
