# 上传协议边界

正式上传由 `MultipartUpload` 驱动，使用 `UploadApiClient` 的可注入 HTTP 传输。旧的简单上传仍由 `upload()` 暴露，但只接受真实网盘登记响应；OSS XML 对象信息不构成网盘文件身份。

## 正式上传

- 分块计算完整 SHA-1，调用正式初始化接口，处理范围摘要挑战。
- 秒传成功直接返回服务端 pickcode；未命中时使用服务端分配的 bucket、object 与 callback。
- 创建分片会话时启用 `sequential` 和 `x-oss-enable-sha1`，按顺序传输分片，让 OSS 计算登记所需的整文件 SHA-1。
- 分片完成通过 OSS 合并请求携带 callback 登记。`resumeupload.php` 的语义是恢复信息获取，不能当作完成通知。
- 初始化的 pickcode 是上传票据，可能与登记响应中的最终 `pick_code` 不同。完成时核对文件身份、SHA-1、大小和目标目录，保存并返回最终文件码。
- 会话不持久化 STS 密钥；恢复时更新凭证、核对服务端分片，并验证重新选择文件的完整摘要。
- 刷新前尚未保存完整摘要的任务不能验证原文件身份，须取消后重新添加；已有摘要的任务支持内容验证后续传。
- OSS 明确返回 `NoSuchUpload` 时提示取消旧任务并重新添加，不把重新上传伪装成续传。
- 合并响应丢失时通过 `/files/search` 按 SHA-1 定向查询，不遍历整个目标目录。搜索可能包含子目录，须在本地核对目录、摘要及大小；票据不同则还要求文件名唯一匹配，取得最终文件码，不猜测多条匹配结果。
- 搜索总数可能不准确，继续读取候选分页直至空页，或确认服务端将越界偏移重置到已读首页。重复分页、结果不完整或达到 10,000 条搜索上限时保留未确认状态并提示重试，不自动重传。

## 恢复与本地校验

- `MultipartUpload.confirm(session, client, signal)` 只核对已经进入登记阶段的会话，先检查账号再核对远端文件身份。确认成功返回登记结果，未找到返回 `null`，网络或身份异常仍抛出错误。
- `start()` 在读取原文件之前核对登记阶段的会话。应用恢复队列时可先调用 `confirm()`，仅在需要补传时要求重新选择原文件。
- 完整指纹只对同一个不可变 `BlobFileSource` 实例复用，缓存不持久化；新的文件对象和通用 `FileSource` 仍完整校验。中断或失败的校验不缓存。
- 应用的恢复校验提供逐文件进度及取消信号；取消不接受已选择的文件，不改变原任务状态。

## 编码

正式初始化请求使用 115 的上传签名、时间票据和 AES-CBC 编码，响应使用 AES-CBC 和长度前缀的 LZ4 块。`protocol.ts` 将兼容协议的固定字节常量与编码逻辑集中管理。摘要由 `@noble/hashes` 分块计算；AES 由 Web Crypto 实现。

兼容性依据：[公开客户端](https://github.com/ChenyangGao/p115client/blob/main/p115client/client.py)和[上传协议编码](https://github.com/ChenyangGao/p115client/blob/main/modules/p115cipher/p115cipher/__init__.py)。这些是第三方实现，不能视为 115 官方保证。

OSS 合并使用分片编号、ETag 和回调头；恢复查询处理 ListParts 的分页。
依据：[OSS ListParts](https://help.aliyun.com/en/oss/developer-reference/listparts)和[OSS multipart upload](https://help.aliyun.com/en/oss/developer-reference/multipart-upload-6)。

顺序上传与 SHA-1 参数依据：[阿里云 SDK 参数定义](https://github.com/aliyun/aliyun-oss-go-sdk/blob/master/oss/option.go)和[115driver 分片实现](https://github.com/sheltonzhu/115driver/blob/main/pkg/driver/upload.go)，并通过合成测试文件确认启用后登记回调不再返回校验失败。

## 验证限制

隔离测试证明客户端对约定 HTTP 响应的处理；真实账号、大文件和跨刷新链路仍需真实环境验收。不能以 mock 测试通过宣称服务端接口已验证。
