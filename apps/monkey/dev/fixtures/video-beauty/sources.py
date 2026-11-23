"""Fetch the indexed source files. The upstream archives stay remote by default."""
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import re
import time
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen
from zipfile import ZipFile
from zlib import crc32


FFHQ_METADATA = "16N0RV4fHI6joBuKbQAoG34V_cQk7vxSA"
FFHQ_METADATA_MD5 = "425ae20f06a4da1d4dc0f46d40ba5fd6"
FAIRFACE_ZIP = ("1Z1RqRo0_JiavaZw2yzZG6WETdZQ8qX86", 578232678)
FAIRFACE_LABELS = "1wOdja-ezstMEp81tX1a-EYkFebev4h7D"
FAIRFACE_LABELS_SHA256 = "19906f6917373dc19385e23ff0bacb75767fd0f99569ae6201d268af33d4c96b"
CELEBA_ZIP = ("1badu11NqxGf6qM3PTTooQDJvQbejgbTv", 3153930546)


def drive_url(file_id):
    return f"https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t"


def download(file_id, limit, byte_range=None, total=None):
    headers = {"Accept-Encoding": "identity"}
    if byte_range:
        start, end = byte_range
        headers["Range"] = f"bytes={start}-{end}"
    for attempt in range(3):
        try:
            url = drive_url(file_id)
            if byte_range and attempt:
                url += f"&range_retry={start}-{end}-{attempt}"
            with urlopen(Request(url, headers=headers), timeout=45) as response:
                if byte_range:
                    expected = f"bytes {start}-{end}/{total}"
                    if response.status != 206 or response.headers.get("Content-Range") != expected:
                        if response.headers.get_content_type() == "text/html":
                            title = re.search(r"<title>([^<]+)</title>", response.read(4096).decode("utf-8", "replace"))
                            if title:
                                raise ValueError(title[1])
                        raise ValueError(f"Drive returned the wrong ZIP range for {file_id}: expected {expected}")
                if response.headers.get_content_type() == "text/html":
                    raise ValueError("Drive returned a download or access restriction page")
                result = response.read(limit + 1)
                if len(result) > limit or (byte_range and len(result) != limit):
                    raise ValueError(f"Unexpected response length for Drive file {file_id}")
                return result
        except (URLError, OSError, ValueError) as exc:
            if attempt == 2:
                raise RuntimeError(f"Could not download Drive file {file_id}: {exc}") from exc
            time.sleep(attempt + 1)


def digest(path, algorithm="sha256"):
    with path.open("rb") as file:
        return hashlib.file_digest(file, algorithm).hexdigest()


def atomic_write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temporary_path = Path(temp.name)
        try:
            temp.write(content)
            temp.close()
            temporary_path.replace(path)
        finally:
            temporary_path.unlink(missing_ok=True)
    return path


def cached_download(path, file_id, size, md5=None):
    if path.is_file() and path.stat().st_size == size and (not md5 or digest(path, "md5") == md5):
        return path
    data = download(file_id, size)
    if len(data) != size or (md5 and hashlib.md5(data).hexdigest() != md5):
        raise ValueError(f"Size or checksum mismatch for {path.name}")
    return atomic_write(path, data)


def read_ffhq_metadata(cache, override):
    path = override or cached_download(cache / "ffhq-dataset-v2.json", FFHQ_METADATA, 267793842, FFHQ_METADATA_MD5)
    if override and digest(path, "md5") != FFHQ_METADATA_MD5:
        raise ValueError("Expected the official ffhq-dataset-v2.json (checksum mismatch)")
    with path.open("rb") as file:
        return json.load(file)


def download_ffhq_image(path, spec, source_root):
    if source_root:
        source = source_root / spec["file_path"]
        if source.stat().st_size != spec["file_size"] or digest(source, "md5") != spec["file_md5"]:
            raise ValueError(f"FFHQ checksum mismatch for {source}")
        return atomic_write(path, source.read_bytes()) if path != source else path
    file_id, = parse_qs(urlsplit(spec["file_url"]).query)["id"]
    return cached_download(path, file_id, spec["file_size"], spec["file_md5"])


def fetch_flickr_original(source, max_bytes=32 * 1024 * 1024):
    photo_url = source["photo_url"]
    parts = urlsplit(photo_url)
    if parts.scheme != "https" or parts.hostname != "www.flickr.com":
        raise ValueError("Expected an official Flickr photo URL")
    match = re.fullmatch(r"/photos/[^/]+/(\d+)/?", parts.path)
    if not match:
        raise ValueError("Expected a Flickr photo ID")
    flickr_id = match[1]
    with urlopen(photo_url.rstrip("/") + "/sizes/o/", timeout=20) as response:
        page = response.read(1024 * 1024).decode("utf-8")
    license_links = re.findall(r'href="https?://((?:creativecommons\.org|www\.usa\.gov)/[^"]+)"', page)
    expected_license = urlsplit(source["license_url"])
    expected = (expected_license.netloc + expected_license.path).rstrip("/")
    if not any(link.rstrip("/") == expected for link in license_links):
        raise ValueError(f"Flickr original {flickr_id} no longer publishes the indexed license")
    image_url = re.search(
        rf"https://live\.staticflickr\.com/\d+/{flickr_id}_[a-f0-9]+_o\.(?:jpe?g|png)", page
    )
    if not image_url:
        raise ValueError(f"Could not locate Flickr original {flickr_id}")
    with urlopen(image_url[0], timeout=30) as response:
        data = response.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"Flickr original {flickr_id} exceeds the fixture size limit")
    return data


def download_ffhq_wild(path, source, sha256, source_root):
    if path.is_file() and digest(path) == sha256:
        return path
    content = (source_root / path.parent.name / path.name).read_bytes() if source_root else fetch_flickr_original(source)
    if hashlib.sha256(content).hexdigest() != sha256:
        raise ValueError(f"Flickr photo bytes changed for {path.parent.name}")
    return atomic_write(path, content)


class DriveZipReader(io.RawIOBase):
    """Seek by ZIP offsets without fetching unselected members."""
    def __init__(self, file_id, size):
        super().__init__()
        self.file_id = file_id
        self.size = size
        self.position = 0
        self.block_start = 0
        self.block = b""
        self.prefetched = []
        self.starts = []

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        self.position = max(0, (0, self.position, self.size)[whence] + offset)
        return self.position

    def read(self, size=-1):
        start = self.position
        end = self.size if size < 0 else min(self.size, start + size)
        if start >= end:
            return b""
        index = bisect_right(self.starts, start) - 1
        if index >= 0:
            offset, data = self.prefetched[index]
            if end <= offset + len(data):
                self.position = end
                return data[start - offset:end - offset]
        if start < self.block_start or end > self.block_start + len(self.block):
            block_end = min(self.size, max(end, start + 65536))
            self.block = download(self.file_id, block_end - start, (start, block_end - 1), self.size)
            self.block_start = start
        self.position = end
        return self.block[start - self.block_start:end - self.block_start]


def open_zip(zip_spec, override):
    return ZipFile(override or DriveZipReader(*zip_spec))


def member_matches(path, info):
    return (path.is_file() and path.stat().st_size == info.file_size
            and crc32(path.read_bytes()) == info.CRC)


def prefetch_members(archive, destinations, workers):
    reader = archive.fp
    if not isinstance(reader, DriveZipReader):
        return
    offsets = sorted(info.header_offset for info in archive.infolist())
    spans = []
    for info in sorted((archive.getinfo(name) for name in destinations), key=lambda entry: entry.header_offset):
        if member_matches(destinations[info.filename], info):
            continue
        start = info.header_offset
        next_index = bisect_right(offsets, start)
        end = offsets[next_index] if next_index < len(offsets) else min(
            reader.size, start + info.compress_size + 65536
        )
        if spans and start - spans[-1][1] < 65536 and end - spans[-1][0] <= 2 * 1024 * 1024:
            spans[-1] = spans[-1][0], end
        else:
            spans.append((start, end))

    def get_span(span):
        start, end = span
        return start, download(reader.file_id, end - start, (start, end - 1), reader.size)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        reader.prefetched = list(pool.map(get_span, spans))
        reader.starts = [start for start, _ in reader.prefetched]


def extract_member(archive, member, path, file_limit=20_000_000):
    info = archive.getinfo(member)
    if info.file_size > file_limit:
        raise ValueError(f"ZIP member is larger than expected: {member}")
    if member_matches(path, info):
        return path
    # ZipFile.read verifies the upstream CRC. Only the local destination is written.
    return atomic_write(path, archive.read(info))


def mask_members(archive):
    masks = {}
    for name in archive.namelist():
        match = re.fullmatch(r"(?:CelebAMask-HQ/)?CelebAMask-HQ-mask-anno/\d+/(\d{5})_([\w]+)\.png", name)
        if match:
            sample_id, label = match.groups()
            masks.setdefault(int(sample_id), {})[label] = name
    return masks
