import { expect, it } from 'vitest'
import { resolveFileIcon } from '../resolveFileIcon'

it.each([
  [{ fc: 0, iv: 1, ico: 'mp4' }, 'folder'],
  [{ fc: 1, iv: 1, ico: 'bin' }, 'video'],
  [{ fc: 1, n: 'folder/scene.MKV' }, 'video'],
  [{ fc: 1, ico: 'ASS' }, 'subtitle'],
  [{ fc: 1, n: 'image.HEIC' }, 'image'],
  [{ fc: 1, n: 'example.zip' }, 'archive'],
  [{ fc: 1, ico: 'ogg' }, 'audio'],
  [{ fc: 1, n: 'readme.txt' }, 'document'],
  [{ fc: 1, n: 'example.torrent' }, 'document'],
  [{ fc: 1, ico: 'unknown' }, 'unknown'],
  [{ fc: 1, n: 'nested.folder\\mp4' }, 'unknown'],
] as const)('按文件元数据 %o 选择 %s 图标', (file, expected) => {
  expect(resolveFileIcon(file)).toBe(expected)
})

it('视频画质不改变文件类别', () => {
  for (const vdi of [0, 1, 2, 3, 4, 5, 100]) {
    const video = { fc: 1, iv: 1, vdi }
    expect(resolveFileIcon(video)).toBe('video')
  }
})
