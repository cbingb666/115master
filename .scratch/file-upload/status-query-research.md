# 上传完成确认接口核对

核对日期：2026-09-16。范围：公开客户端源码、阿里云官方协议，以及主 agent 在当前浏览器会话发起的少量只读查询。调研阶段未修改业务代码，后续实施见文末；未保存账号、Cookie、文件名、SHA-1、目录 ID、文件 ID 或提取码。

## 结论

全目录扫描不是正常上传完成确认的必要步骤。正常分片上传应消费 `CompleteMultipartUpload` 返回的 115 回调结果；只有最终响应丢失等结果不确定的恢复场景才需要额外核对。

本次未找到可证明可靠的、按 115 初始化任务 key 或 OSS `uploadId` 查询“已登记到网盘”的独立接口。这个结论仅表示已核对来源未提供此能力，不表示 115 内部绝对不存在。

恢复核对可以先使用现有 `GET /files/search`，以文件 SHA-1 定向检索，再严格验证返回项的目录、名称、大小、SHA-1；浏览器实测已能在约 66–107 ms 返回少量匹配项。这些计时只是当次观测，不是性能承诺。根目录搜索包含子目录，因此不能信任服务端 `cid/type` 已完成精确目录筛选。

## 已核对接口

下表中 115 私有接口的语义来自第三方客户端自己的源代码与本次实测，不属于 115 官方 API 契约。

| 接口                                             | 参数及用途                                                           | 对完成确认的价值与限制                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| OSS `CompleteMultipartUpload`                    | `uploadId`、分片清单、115 提供的 callback                            | 正常完成路径返回应用服务器回调响应，可直接消费最终结果。回调响应丢失时，仅看 OSS 上传结果无法证明网盘登记结果。 |
| `POST https://uplb.115.com/3.0/resumeupload.php` | `pickcode`、`fileid`（SHA-1）、`filesize`、`target`、`userid`        | p115client 定义为获取恢复断点续传所需信息，没有给出最终登记状态查询契约。                                       |
| `POST https://proapi.115.com/open/upload/resume` | `pick_code`（上传任务 key）、`target`、`fileid`、`file_size`         | OpenAPI 对应的续传信息入口，不应因名称或返回成功就认定已上传完成。                                              |
| `GET https://webapi.115.com/files/get_info`      | `file_id`，单个最终文件 ID                                           | 已持有最终 ID 时可定点查询，不能直接传初始化任务 key。                                                          |
| `GET https://webapi.115.com/files/file`          | `file_id`，支持逗号分隔多个 ID                                       | 同样需要最终文件 ID，适合批量简略信息查询。                                                                     |
| `GET https://webapi.115.com/files/shasearch`     | `sha1`                                                               | p115client 注释说明最多返回一条，不能限制搜索目录。同内容多副本时无法完整核对，不能单独判定任务完成。           |
| `GET https://webapi.115.com/files/search`        | `search_value=SHA1`，另传 `aid=1,cid,type=0,show_dir=0,offset,limit` | 已实测返回 `fid/cid/n/s/sha/pc`。适合缩小候选集；须本地核对和处理多副本、分页、空结果。                         |
| `POST https://webapi.115.com/files/supervision`  | `pickcode,preview_type=file,module=10`                               | 源码描述为通过提取码读取文件信息。只说明文件提取码入口，不证明初始化上传任务 key 同样有效；本轮未实测。         |

p115client 的具体位置：[`upload_resume` 私有接口 L27047–27088](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L27047)、[OpenAPI 续传 L4043–4070](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L4043)、[`fs_file/fs_file_skim` L11487–11567](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L11487)、[`fs_search` L17143–17242](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L17143)、[`fs_shasearch` L17489–17511](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L17489)、[`fs_supervision` L17862–17886](https://github.com/ChenyangGao/p115client/blob/34a5d94e8104a01c6a9e6bb4a12296d0e945b206/p115client/client.py#L17862)。

其中 `fs_search` 注释另警告：结果最多取前 10,000 条、分页可能不足、`count` 不精确、部分筛选参数实际无效。应把这些作为实现限制线索，而非官方保证。本次根目录测试已验证目录参数不能替代本地筛选。

## 回调与 OSS uploadId 的边界

阿里云官方文档说明：对象保存成功后 OSS 调用应用服务器，成功回调的响应会作为最终上传结果返回客户端；启用回调时，`CompleteMultipartUpload` 原响应体被回调响应替代。回调失败不撤销对象上传，OSS 也不会自动重试失败回调。因此“OSS 中有对象”和“115 已登记文件”是两个层面的事实。[阿里云 callback 文档](https://www.alibabacloud.com/help/en/oss/developer-reference/callback)

OSS 完成后 `uploadId` 失效；`NoSuchUpload` 也可能来自取消、生命周期清理、错误 ID 等情况，不能把这一错误当作完成证据。[阿里云 NoSuchUpload 原因说明](https://help.aliyun.com/en/oss/user-guide/0017-00000244)、[AbortMultipartUpload 的完成后 ID 行为](https://www.alibabacloud.com/help/en/oss/developer-reference/abortmultipartupload)

115driver 的分片实现直接读取 `CompleteMultipartUpload` 的 callback body，反序列化后检查 115 业务结果，没有再扫描目录。其 `UploadResult` 结构列出最终 `file_id/pick_code/file_size/sha1/file_name/cid` 等字段。这是第三方实现的佐证，不能据此保证所有 115 响应版本都有相同字段。[`UploadByMultipart` L466–478](https://github.com/SheltonZhu/115driver/blob/542720cb0034954750454e89f32b4852add6e2a9/pkg/driver/upload.go#L466)、[`UploadResult` L406–420](https://github.com/SheltonZhu/115driver/blob/542720cb0034954750454e89f32b4852add6e2a9/pkg/driver/response.go#L406)

同一客户端的普通 `PutObject` 路径另有按修改时间倒序取最近 500 条、用 SHA-1 核验的实现，不能把它误读为存在任务状态查询接口。[`UploadByOSS/checkUploadStatus` L124–161](https://github.com/SheltonZhu/115driver/blob/542720cb0034954750454e89f32b4852add6e2a9/pkg/driver/upload.go#L124)

## 当前浏览器匿名实测

以下由主 agent 用当前用户脚本已有 `drive115.file.searchFiles` 发起只读查询，研究 agent 未访问或落盘会话凭据。

| 查询场景                                           | 观测                                                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 已完成的 16 MiB 合成测试任务，SHA-1 + 目标目录查询 | 76 ms；`state=true,count=1,data.length=1`；名称、大小、SHA-1、目录及最终提取码全部匹配，存在文件 ID。                |
| 74 B 合成文本，相同 SHA-1 + 测试子目录查询         | 66 ms；返回两条同 SHA-1/大小且都在目标目录的文件，但名称均与旧任务原名不同。不能把任一同内容文件直接认作旧任务成功。 |
| 同一 74 B 内容，`cid=0,type=0` 查询                | 107 ms；返回三条：一条在根目录，两条在测试子目录。**根目录查询并未只返回根目录文件。**                               |
| 旧 74 B 任务的完整原文件名查询                     | 返回零条；现有同内容文件名称不同。仅供该样本观察，不能证明搜索对所有名称都完整或实时。                               |

## 最简可行路线

1. 正常上传成功以 115 回调为准，尽早保存最终文件 ID、最终提取码与完成结果。已有明确成功证据不再做目录扫描。
2. 结果不确定时先按 SHA-1 调用现有搜索接口，把候选集限制为同内容文件；对每条候选在本地核对目标目录 ID、精确名称、大小和 SHA-1。若持有可信最终文件 ID，则优先定点查询。
3. 保留多候选、分页不完整和搜索空结果的“不确定”语义。不能因空搜索就立即重传，也不能因命中一个同 SHA-1 文件就断言该上传任务完成。应结合现有任务结果契约、可信最终标识或受限补查决定后续处理。
4. 全目录扫描若仍作为兜底，应限制范围/频率并避免每个任务重复扫描；本轮仅确认替代查询可行，不实施调度或缓存方案。

这是调研阶段基于协议语义及匿名实测提出的实现路线，后续代码变更与验证结果见文末。

## 未知项

- 搜索索引在刚完成上传时的可见延迟，是否存在某些文件种类或账号状态漏查。
- 同目录、同名称、同大小、同内容的多个文件如何关联到特定历史任务；SHA-1 只能标识内容，不能唯一标识一次上传。
- `files/supervision` 对初始化任务 key 的行为，以及最终 ID/码缺失时是否有其他私有任务查询入口。
- 本次 p115client 引用的 [115 官方 OpenAPI 续传文档](https://www.yuque.com/115yun/open/tzvi9sbcg59msddz) 未能通过浏览工具读取，未将第三方转述当作官方保证。

## 实施与验证

- `UploadApiClient.registered()` 已改为 SHA-1 定向搜索，保留文件码优先匹配和同目录、同名、同大小、同内容唯一匹配。恢复确认不再枚举整个目标目录。
- 本次追加实测发现：单条结果搜索在请求 `offset=1` 时返回 `offset=0` 的首页，并非空页。实现只在偏移越界且返回内容全部已读时接受这一终止信号；提前重复页、分页不完整或达到 10,000 条搜索上限均提示重试。
- 回归按公共上传接口逐个执行 Red-Green，覆盖禁止全目录枚举、跨目录误认、总数低报、跨页歧义、重复页、末页回到首页和搜索上限。
- Drive115 全包 179 项测试、Monkey 上传队列 20 项测试、两包类型检查、变更源码 lint 通过；Drive115 构建完成。
- 当前浏览器已确认加载新实现。直接调用新公共核对接口，对已完成的合成文件使用未确认票据模拟最终响应丢失，207 ms 找回正确最终文件码；对原先停滞的根目录任务，74 ms 返回未确认。均为只读核对，未重传文件或修改任务记录，未把未确认任务标成成功。

以上耗时均为单次观测。此次修改限定在分片上传登记恢复核对；新任务的同名避让和其他目录操作不在本次修改范围。
