"""生成虚构的本地素材和文件清单；需要 Python Pillow 与 FFmpeg（可设 FFMPEG_BIN）。"""

import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import zipfile

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / 'public' / 'mock-assets'
FFMPEG = os.environ.get('FFMPEG_BIN', 'ffmpeg')
samples = []


def sample(parent, name, filename):
    samples.append({
        'id': str(210 + len(samples)),
        'parentId': parent,
        'name': name,
        'pickcode': f'mock-{filename.replace(".", "-")}',
        'url': f'/mock-assets/{filename}',
        'size': (ASSETS / filename).stat().st_size,
    })


def ffmpeg(*args):
    subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', *args], check=True)


for extension in ['mkv', 'mov']:
    filename = f'demo.{extension}'
    ffmpeg('-i', str(ASSETS / 'demo.mp4'), '-map_metadata', '-1', '-c', 'copy', str(ASSETS / filename))
    sample('103', f'多格式演示.{extension}', filename)
ffmpeg('-i', str(ASSETS / 'demo.mp4'), '-map_metadata', '-1', '-c:v', 'libvpx-vp9', '-b:v', '100k', '-an', str(ASSETS / 'demo.webm'))
sample('103', '多格式演示.webm', 'demo.webm')

for extension, codec in [('mp3', 'libmp3lame'), ('wav', 'pcm_s16le'), ('flac', 'flac'), ('m4a', 'aac'), ('ogg', 'libvorbis')]:
    filename = f'tone.{extension}'
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=22050:duration=3', '-af', 'volume=0.1', '-map_metadata', '-1', '-c:a', codec, str(ASSETS / filename))
    sample('104', f'合成提示音.{extension}', filename)

for extension, size, mode, background in [
    ('jpg', (640, 360), 'RGB', '#2670FC'),
    ('png', (320, 480), 'RGBA', (0, 0, 0, 0)),
    ('webp', (480, 320), 'RGB', '#308060'),
]:
    image = Image.new(mode, size, background)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((40, 40, size[0] - 40, size[1] - 40), radius=24, fill='#F7AC46')
    draw.text((60, 70), f'LOCAL DEMO / {extension.upper()}', fill='#17223B')
    filename = f'sample.{extension}'
    image.save(ASSETS / filename)
    sample('101', {'jpg': '横向图片.jpg', 'png': '透明竖图.png', 'webp': '风景比例.webp'}[extension], filename)
    samples[-1]['sha1'] = hashlib.sha1((ASSETS / filename).read_bytes()).hexdigest()

frames = []
for offset in [0, 40, 80, 120]:
    image = Image.new('RGB', (320, 180), '#17223B')
    ImageDraw.Draw(image).ellipse((20 + offset, 50, 100 + offset, 130), fill='#F7AC46')
    frames.append(image)
frames[0].save(ASSETS / 'animated.gif', save_all=True, append_images=frames[1:], duration=200, loop=0)
sample('101', '循环动画.gif', 'animated.gif')

texts = {
    'demo.ass': '[Script Info]\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,sans-serif,28,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,这是本地 ASS 样式字幕。\n',
    'demo.vtt': 'WEBVTT\n\n00:00.000 --> 00:03.000\n这是本地 WebVTT 字幕。\n',
    'notes.md': '# 本地演示笔记\n\n所有素材均为虚构数据，可用于文件列表、下载和筛选调试。\n',
    'data.json': '{\n  "title": "虚构媒体库",\n  "items": ["视频", "音频", "图片"]\n}\n',
    'table.csv': '名称,类型,时长（秒）\n演示视频,视频,3\n合成提示音,音频,3\n',
    'settings.conf': '# 虚构的本地配置\ntitle=本地演示\nnetwork=local\n',
}
for filename, content in texts.items():
    (ASSETS / filename).write_text(content, encoding='utf-8')
    sample('103' if filename.startswith('demo.') else '105', {
        'demo.ass': '多格式演示.ass', 'demo.vtt': '多格式演示.vtt',
        'notes.md': '演示笔记.md', 'data.json': '媒体清单.json',
        'table.csv': '媒体统计.csv', 'settings.conf': '演示配置.conf',
    }[filename], filename)

readme = (ASSETS / 'readme.txt').read_bytes()
with zipfile.ZipFile(ASSETS / 'bundle.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr(zipfile.ZipInfo('readme.txt', (2026, 11, 17, 0, 0, 0)), readme)
tar_buffer = io.BytesIO()
with tarfile.open(fileobj=tar_buffer, mode='w') as archive:
    info = tarfile.TarInfo('readme.txt')
    info.size = len(readme)
    archive.addfile(info, io.BytesIO(readme))
(ASSETS / 'bundle.tar').write_bytes(tar_buffer.getvalue())
(ASSETS / 'bundle.tar.gz').write_bytes(gzip.compress(tar_buffer.getvalue(), mtime=0))
for extension in ['zip', 'tar', 'tar.gz']:
    sample('106', f'演示素材包.{extension}', f'bundle.{extension}')

(ASSETS / 'unknown.bin').write_bytes(b'LOCAL MOCK DATA\x00\x01\x02\x03')
sample('105', '未知格式.bin', 'unknown.bin')
(ROOT / 'fixtures.json').write_text(json.dumps(samples, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
