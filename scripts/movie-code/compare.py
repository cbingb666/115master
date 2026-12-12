"""按同一样本库的 ID 比较两次提取，逐项验证基线中的预期结果。"""

import csv
import json
import os
import sqlite3
from collections import Counter

from collect import ROOT

os.umask(0o077)
baseline = ROOT / "baseline"
results = ROOT / "results"
groups = json.loads((baseline / "evidence.json").read_text())
expected = {item["id"]: (title, item) for title, items in groups.items() for item in items}

db = sqlite3.connect(f"{(results / 'audit.sqlite').as_uri()}?mode=ro", uri=True)
db.execute("ATTACH ? AS old", (f"{(baseline / 'audit.sqlite').as_uri()}?mode=ro",))
db.execute("ATTACH ? AS corpus", (f"{(ROOT / 'samples.sqlite').as_uri()}?mode=ro",))
total = db.execute("SELECT count(*) FROM samples").fetchone()[0]
for table in ("main.checks", "old.checks"):
    if db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] != total:
        raise ValueError("基线和本次结果必须来自同一样本库")

passed = Counter()
for sample_id, (title, item) in expected.items():
    before, after = db.execute("""
        SELECT b.actual, a.actual FROM old.checks b JOIN main.checks a USING(id) WHERE id=?
    """, (sample_id,)).fetchone()
    if before != item["actual"]:
        raise ValueError(f"基线证据与提取结果不一致，样本 ID 为 {sample_id}")
    passed[title] += after == item["expected"]

changes = Counter()
with (results / "changes.csv").open("w", newline="") as stream:
    writer = csv.writer(stream)
    writer.writerow(["id", "source", "category", "before", "after", "video_before", "video_after", "baseline_group"])
    for row in db.execute("""
        SELECT b.id, s.source, s.category, b.actual, a.actual, b.video, a.video
        FROM old.checks b JOIN main.checks a USING(id) JOIN corpus.samples s USING(id)
        WHERE b.actual IS NOT a.actual OR b.video IS NOT a.video
    """):
        sample_id, _, _, before, after, video_before, video_after = row
        title = expected[sample_id][0] if sample_id in expected else ""
        writer.writerow([*row, title])
        if before != after:
            changes["新增"] += before is None
            changes["消失"] += after is None
            changes["改号"] += before is not None and after is not None
            changes["基线问题之外的原文变化"] += not title
        if video_before != video_after and before == after:
            changes["仅补扩展名后变化"] += 1

matched = db.execute("""
    SELECT count(*) FROM old.checks b JOIN main.checks a USING(id) JOIN corpus.samples USING(id)
""").fetchone()[0]
db.close()
if matched != total:
    raise ValueError("样本 ID 不一致")

lines = [
    "# 影片代码回归对比", "",
    f"按 ID 比较 {total:,} 条相同输入。各项预期来自基线对照实验，无法直接推算整体准确率。", "",
    "| 基线问题 | 样本数 | 达到预期 |", "| --- | ---: | ---: |",
]
for title, items in groups.items():
    lines.append(f"| {title} | {len(items):,} | {passed[title]:,} |")
lines.extend(["", "## 逐条差异", ""])
for key in ("新增", "消失", "改号", "基线问题之外的原文变化", "仅补扩展名后变化"):
    lines.append(f"- {key} {changes[key]:,} 条")
lines.extend(["", "详见同目录 changes.csv。基线问题之外的变化需要结合原始名称判定。", ""])
report = "\n".join(lines)
(results / "comparison.md").write_text(report)
print(report)
