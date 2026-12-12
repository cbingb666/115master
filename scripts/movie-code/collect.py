"""从公开快照建立只含标题、文件名和分类的离线样本库。"""

import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tarfile
import unicodedata
import zipfile
from collections import Counter
from contextlib import closing
from pathlib import Path

ROOT = Path.home() / ".local/share/115master/movie-code-audit"
SNAPSHOTS = {
    "rarbg": (
        "https://archive.org/download/rarbg_db_202306/rarbg_db.zip",
        "cbe1c8e0f71151c5343c62007a96403992b79521953bc3e6791bcb41c46d78dc",
    ),
    "tpb": (
        "https://archive.org/download/tpb_torrent_csv_dump_23_sep_18/torrent_dump_full.csv.gz",
        "c82afa6b9e8e463a7ea290a68397342d6056eeb6c8cd07a7428f40218b8dcbd7",
    ),
    "nyaa": (
        "https://huggingface.co/datasets/valentin-marquez/nyaa-anime-filenames/"
        "resolve/0960e5d1739105faf0ef929e7e22908a02bfb45d/raw.jsonl",
        "39f030e27a75983da265276c6babfd366216edb8d949993ddbf5ce82c539b071",
    ),
    "garden": (
        "https://codeload.github.com/yjl9903/AnimeGarden/tar.gz/"
        "8b94a872bd1f6f9c5d4a47a57beb79d090f7e88d",
        "53bec91d4375a63fa812d09ba4de6641754ecaca39d7723836f704fd5236d031",
    ),
}


def download(source):
    url, digest = SNAPSHOTS[source]
    path = ROOT / f"{source}.part"

    def verified():
        if not path.exists():
            return False
        with path.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest() == digest

    if not verified():
        subprocess.run([
            "curl", "--fail", "--location", "--silent", "--show-error",
            "--proto", "=https", "--connect-timeout", "30", "--speed-time", "60",
            "--speed-limit", "2048", "--retry", "3", "--limit-rate", "5M",
            "--continue-at", "-", "--output", str(path), url,
        ], check=True)
        if not verified():
            raise ValueError(f"快照校验失败，请检查 {path}")
    return path


def rarbg_rows(path):
    db = ROOT / "rarbg.sqlite"
    try:
        with zipfile.ZipFile(path) as archive, archive.open("rarbg_db.sqlite") as src:
            with db.open("wb") as dest:
                shutil.copyfileobj(src, dest)
        with closing(sqlite3.connect(f"{db.as_uri()}?immutable=1", uri=True)) as conn:
            yield from conn.execute("SELECT cat, title FROM items ORDER BY id")
    finally:
        db.unlink(missing_ok=True)


def tpb_rows(path):
    # 标题内可含分号和未转义的双引号，按固定首尾字段定位。
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        if next(stream).strip() != "#ADDED;HASH(B64);NAME;SIZE(BYTES)":
            raise ValueError("TPB 列名变化")
        for line in stream:
            match = re.fullmatch(r'[^;]+;[^;]+;"(.*)";[0-9]+\n?', line)
            yield "mixed", match[1] if match else None


def nyaa_rows(path):
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            yield row["subcategory"], row["filename"]


def garden_rows(path):
    # 这些 .csv 每行一个原始发布标题，逗号是标题内容。
    with tarfile.open(path, "r:gz") as archive:
        for entry in archive:
            if entry.isfile() and "/anipar/test/__assets__/" in entry.name and entry.name.endswith(".csv"):
                for name in archive.extractfile(entry).read().decode("utf-8-sig").splitlines():
                    yield Path(entry.name).stem, name


def key_for(name):
    return " ".join(unicodedata.normalize("NFKC", name).casefold().split())


def insert_source(db, source, rows, seen):
    counts = Counter()
    for category, name in rows:
        counts["read"] += 1
        if not name or not name.strip() or "\0" in name:
            counts["invalid"] += 1
            continue
        key = key_for(name)
        if key in seen:
            counts["duplicates"] += 1
            continue
        seen.add(key)
        db.execute("INSERT INTO samples(source,category,name) VALUES (?,?,?)", (source, category, name))
        counts["saved"] += 1
    db.execute("INSERT INTO sources VALUES (?,?,?,?)", (source, *SNAPSHOTS[source], json.dumps(counts)))
    db.commit()
    print(source, counts, flush=True)


def main():
    os.umask(0o077)
    ROOT.mkdir(parents=True, exist_ok=True)
    target = ROOT / "samples.sqlite"
    if target.exists():
        print(f"复用 {target}")
        return
    readers = {"rarbg": rarbg_rows, "tpb": tpb_rows, "nyaa": nyaa_rows, "garden": garden_rows}
    paths = {source: download(source) for source in readers}
    temp = ROOT / "samples.sqlite.part"
    temp.unlink(missing_ok=True)
    seen = set()
    with closing(sqlite3.connect(temp)) as db:
        db.execute("CREATE TABLE samples(id INTEGER PRIMARY KEY, source TEXT, category TEXT, name TEXT)")
        db.execute("CREATE TABLE sources(source TEXT, url TEXT, sha256 TEXT, counts TEXT)")
        for source, read in readers.items():
            insert_source(db, source, read(paths[source]), seen)
        if db.execute("SELECT count(*) FROM samples WHERE source != 'nyaa'").fetchone()[0] < 1_000_000:
            raise ValueError("去重后的种子标题不足百万")
    temp.rename(target)
    for path in paths.values():
        path.unlink()
    print(target)


if __name__ == "__main__":
    main()
