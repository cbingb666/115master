#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ffmpeg="${FFMPEG:-ffmpeg}"
options=(-std=c++17 -O3 -march=native -ffast-math)
if [[ "$(uname)" == Linux ]]; then
  options+=(-fopenmp)
fi
mkdir -p out/vfx-bin public/film

# 编译器和编码器只在缺少镜头或源文件更新后才需要。
render() {
  local name="$1" generator="$2" width="$3" threads="$4" dest="public/film/$1.mp4"
  local bin="out/vfx-bin/$generator" src="vfx/$generator.cpp"
  shift 4
  if [[ "$dest" -nt "$src" && "$dest" -nt vfx/surface.hpp && "$dest" -nt vfx/render.sh ]]; then
    return
  fi
  if [[ ! "$bin" -nt "$src" || ! "$bin" -nt vfx/surface.hpp || ! "$bin" -nt vfx/render.sh ]]; then
    "${CXX:-g++}" "${options[@]}" "$src" -o "$bin"
  fi

  echo "正在渲染 $dest"
  "$bin" "$width" "$@" | "$ffmpeg" -hide_banner -loglevel error -y \
    -f rawvideo -pix_fmt rgb24 -s "${width}x$((width * 9 / 16))" -r 60 -i pipe: \
    -an -c:v libx264 -threads "$threads" -preset fast -crf 16 -g 30 \
    -vf "scale=1920:1080:flags=lanczos:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p" \
    -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart "out/$name.mp4"
  mv "out/$name.mp4" "$dest"
}

# 镜头名、生成器、渲染宽度、编码线程数，最后是生成器的镜头参数。
render approach orbit 1920 3 0 240
render orbit orbit 1920 3 1 600
render dawn orbit 1920 3 2 600
render tide tide 2880 4 390
