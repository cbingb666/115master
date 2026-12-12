#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ffmpeg="${FFMPEG:-ffmpeg}"

# 两遍编码保留原帧率和 AAC 音轨。编码完成后再替换 README 引用的成片。
options=(-hide_banner -loglevel error -y -i out/master.mp4 -c:v libx264 -b:v 3420k -g 120 -passlogfile out/demo)
"$ffmpeg" "${options[@]}" -pass 1 -an -f null -
"$ffmpeg" "${options[@]}" -pass 2 -c:a copy -movflags +faststart out/demo.mp4
mv out/demo.mp4 demo.mp4
