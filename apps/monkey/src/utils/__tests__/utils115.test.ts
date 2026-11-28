// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { Utils115 } from '../utils115'
import icons from './fixtures/official-file-icons.json'

// 来源：https://cdnres.115.com/site/static/style_v10.0/file/css/file_type.css
// 记录官方格式与图标的对应关系，包括多个格式共用图标的情况。
it.each(Object.entries(icons))('%s 文件使用对应的官方图标 %s', (extension, path) => {
  const icon = new URL(Utils115.getFileIcon({ fc: 1, iv: 0, ico: extension, vdi: 0 }))

  expect(icon.origin).toBe('https://cdnres.115.com')
  expect(icon.pathname).toBe(`/site/static/style_v10.0/file/images/file_type/${path}`)
})

it('种子文件使用 115 官方 torrent SVG 图标', () => {
  const icon = Utils115.getFileIcon({ fc: 1, iv: 0, ico: 'torrent', vdi: 0 })

  expect(new URL(icon).origin + new URL(icon).pathname).toBe(
    'https://cdnres.115.com/site/static/style_v10.0/file/images/file_type/document/torrent.svg',
  )
})

it.each([
  [1, 'video_quality/sd.svg'],
  [2, 'video_quality/hd.svg'],
  [3, 'video_quality/fhd.svg'],
  [4, 'video_quality/1080p.svg'],
  [5, 'video_quality/4k.svg'],
  [100, 'video_quality/origin.svg'],
  [0, 'video/video.svg'],
  [6, 'video/video.svg'],
  [undefined, 'video/video.svg'],
])('vdi 为 %s 的视频使用 %s', (vdi, path) => {
  const icon = Utils115.getFileIcon({ fc: 1, iv: 1, ico: 'mp4', vdi })

  expect(new URL(icon).pathname).toBe(`/site/static/style_v10.0/file/images/file_type/${path}`)
})
