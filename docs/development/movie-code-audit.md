# 用种子元数据核查影片代码提取

在仓库根目录使用 Python 3.11+、curl 和项目支持的 Node.js 版本运行。首次采集预留约 2 GiB 磁盘，去重集合驻留内存。已有样本时第一步直接复用，后两步可离线执行。

```sh
python3 scripts/movie-code/collect.py
node scripts/movie-code/audit.mjs
node scripts/movie-code/review.mjs
```

采集器串行读取 [RARBG](https://archive.org/details/rarbg_db_202306)、[TPB](https://archive.org/details/tpb_torrent_csv_dump_23_sep_18)、[Nyaa 文件名](https://huggingface.co/datasets/valentin-marquez/nyaa-anime-filenames) 和 [AnimeGarden 字幕组样本](https://github.com/yjl9903/AnimeGarden/tree/8b94a872bd1f6f9c5d4a47a57beb79d090f7e88d/packages/anipar/test/__assets__) 的固定快照。每次下载限速 5 MiB/s，瞬时错误最多重试三次，中断后可重跑续传。下载后校验 SHA-256，成功建库后移除临时包。脚本不访问种子详情页或下载媒体。

数据保存在仓库外的 `~/.local/share/115master/movie-code-audit/`。原始名称可能含有敏感信息，反馈时只使用虚构复现名。重跑会替换结果，比较版本时先把 `results/` 另存。

对比修复效果时，使用同一份 `samples.sqlite`，将修复前的 `results/` 复制为同级的 `baseline/`，保留其中的 `audit.sqlite` 和 `evidence.json`。修复后依次重跑上面的两个 Node 脚本，再运行 `python3 -B scripts/movie-code/compare.py`。逐条核查 `changes.csv` 中没有基线问题标签的差异，避免只看总命中数。

| 文件 | 内容 |
| --- | --- |
| `samples.sqlite` | `sources` 记录来源、校验值、剔除和保留数量。`samples` 保存首条原文及分类。按 NFKC、大小写折叠和合并空白后的名称全局去重 |
| `results/audit.sqlite` | `checks.id` 对应 `samples.id`。`actual` 为原文结果，`video` 为给无常见视频后缀的发布标题补 .mkv 后的结果，其余沿用原文结果。`candidate` 为已知系列的前置三位编号线索 |
| `results/summary.json` | 每类原文数量、命中数、模拟数量及差异数、前置编号候选量及不一致数 |
| `results/review.md` | 分问题的虚构复现、对照计数与验收条件 |
| `results/evidence.json` | 各问题对应的样本 ID、原结果、建议预期与修改干扰片段后的结果 |
| `results/comparison.md`、`results/changes.csv` | 基线各类问题的达标数、所有发生变化的原文及模拟结果，按 ID 关联原名 |

核查入口与播放器相同，直接调用源码中的 `getAvNumber`。只需查原文时，在数据目录用 SQLite 打开 `samples.sqlite`，再执行以下查询。

```sql
ATTACH DATABASE 'results/audit.sqlite' AS audit;
SELECT id, source, category, name, candidate, actual
FROM samples JOIN audit.checks USING (id)
WHERE candidate IS NOT NULL AND actual IS NOT candidate
ORDER BY id LIMIT 20;
```

发布标题可能被截断，且同一发布组会重复使用相似模板。Nyaa 提供种子内文件名，其中也有图片、字幕等非视频文件。单独看视频时应限定来源和扩展名。前置编号检查只覆盖部分已知系列，对照脚本也只测试列出的干扰模式。二者均不能代替独立标注或用于推算总体误报率、召回率。
