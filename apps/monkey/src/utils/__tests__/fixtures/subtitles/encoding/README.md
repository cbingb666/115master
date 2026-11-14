# 字幕原始字节回归样本

这两份 SRT 使用完全虚构的台词和时间，按项目 MIT 许可提供。它们不复制用户附件中的正文、文件名、署名或时间轴。

- `gbk.srt` 使用无 BOM 的 GBK 和 CRLF，响应类型为 `text/plain`，检验自动识别。
- `big5.srt` 使用无 BOM 的 Big5 和 CRLF，响应类型包含 `charset=big5`，检验字符集声明在加载与解码之间保留。

`cases.json` 保存独立编写的 Unicode 正文及第一条台词。下载结果须与 `.srt` 文件逐字节一致，预览与播放须显示对应台词。这些样本复现的是下载转码及播放漏解码的路径，不声称还原用户附件损坏前的字节。

从本目录运行以下命令可重新生成两个字幕文件。

```bash
python3 - <<'PY'
import json
from pathlib import Path

for sample in json.loads(Path('cases.json').read_text()):
    Path(sample['file']).write_bytes(sample['text'].encode(sample['encoding']))
PY
```
