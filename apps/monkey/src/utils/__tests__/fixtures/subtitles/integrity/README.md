# 字幕正文完整性样本

这三份 SSA 的标题、样式、对白和时间轴均为虚构内容，按项目 MIT 许可提供。它们不复制用户附件或网络字幕的内容。

- `clean-gbk.ssa` 是无 BOM 的 GBK，包含两条正常中英文对白。
- `damaged-utf8.ssa` 是合法 UTF-8，第一条正文有一个 U+FFFD 替代字符，其余内容仍可阅读。
- `metadata-only-utf8.ssa` 的标题、字体名、覆盖标签和注释含 U+FFFD，实际对白完整，用于防止元数据造成误报。

全部样本使用标准 SSA V4 字段、CRLF 和 `text/plain`，没有字符集声明。`cases.json` 独立记录 Unicode 源文和预期可显示对白。原始字节用于核对下载，正文期望用于核对提示与候选选择。

在本目录运行以下命令可生成或只读校验文件。生成器使用 Python 标准编码器严格编码，不调用产品解码器。

```bash
python3 generate.py
python3 generate.py --check
```
