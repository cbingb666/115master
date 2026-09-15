# 上传协议边界

正式上传由 `MultipartUpload` 驱动，使用 `UploadApiClient` 的可注入 HTTP 传输。旧的简单上传仍由 `upload()` 暴露，但只接受真实网盘登记响应；OSS XML 对象信息不构成网盘文件身份。

## 正式上传

- 分块计算完整 SHA-1，调用正式初始化接口，处理范围摘要挑战。
- 秒传成功直接返回服务端 pickcode；未命中时使用服务端分配的 bucket、object 与 callback。
- 分片完成通过 OSS 合并请求携带 callback 登记。`resumeupload.php` 的语义是恢复信息获取，不能当作完成通知。
- 会话不持久化 STS 密钥；恢复时更新凭证、核对服务端分片，并验证重新选择文件的完整摘要。
- 刷新前尚未保存完整摘要的任务不能验证原文件身份，须取消后重新添加；已有摘要的任务支持内容验证后续传。
- OSS 明确返回 `NoSuchUpload` 时提示取消旧任务并重新添加，不把重新上传伪装成续传。
- 合并响应丢失时先核对网盘中的 pickcode、摘要及大小，再决定后续动作。

## 编码

正式初始化请求使用 115 的上传签名、时间票据和 AES-CBC 编码，响应使用 AES-CBC 和长度前缀的 LZ4 块。`protocol.ts` 将兼容协议的固定字节常量与编码逻辑集中管理。摘要由 `@noble/hashes` 分块计算；AES 由 Web Crypto 实现。

兼容性依据：[公开客户端](https://github.com/ChenyangGao/p115client/blob/main/p115client/client.py)和[上传协议编码](https://github.com/ChenyangGao/p115client/blob/main/modules/p115cipher/p115cipher/__init__.py)。这些是第三方实现，不能视为 115 官方保证。

OSS 合并使用分片编号、ETag 和回调头；恢复查询处理 ListParts 的分页。
依据：[OSS ListParts](https://help.aliyun.com/en/oss/developer-reference/listparts)和[OSS multipart upload](https://help.aliyun.com/en/oss/developer-reference/multipart-upload-6)。

## 验证限制

隔离测试证明客户端对约定 HTTP 响应的处理；真实账号、大文件和跨刷新链路仍需真实环境验收。不能以 mock 测试通过宣称服务端接口已验证。
