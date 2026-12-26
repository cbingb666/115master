import type { FileIconData } from '../resolveFileIcon'
import { expect, it } from 'vitest'
import { resolveFileIcon } from '../resolveFileIcon'
import icons from './fixtures/official-file-icons.json'

function officialIconUrl(data: FileIconData) {
  const icon = resolveFileIcon(data, 'listing')
  expect(icon.type).toBe('image')
  if (icon.type === 'image')
    return icon.src
  throw new Error('需要 115 图片资源')
}

// 来源：https://cdnres.115.com/site/static/style_v10.0/file/css/file_type.css
// 记录官方格式与图标的对应关系，包括多个格式共用图标的情况。
it.each(Object.entries(icons))('%s 文件使用对应的官方图标 %s', (extension, path) => {
  const icon = new URL(officialIconUrl({ fc: 1, iv: 0, ico: extension, vdi: 0 }))

  expect(icon.origin).toBe('https://cdnres.115.com')
  expect(icon.pathname).toBe(`/site/static/style_v10.0/file/images/file_type/${path}`)
})

it('种子文件使用 115 官方 torrent SVG 图标', () => {
  const icon = officialIconUrl({ fc: 1, iv: 0, ico: 'torrent', vdi: 0 })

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
  const icon = officialIconUrl({ fc: 1, iv: 1, ico: 'mp4', vdi })

  expect(new URL(icon).pathname).toBe(`/site/static/style_v10.0/file/images/file_type/${path}`)
})

it.each([
  ['directory', { fc: 1, n: 'scene.MKV' }, { type: 'local', kind: 'video' }],
  ['gallery', { fc: 1, ico: 'ASS' }, { type: 'local', kind: 'subtitle' }],
  ['gallery', { fc: 0, iv: 1, ico: 'mp4' }, { type: 'local', kind: 'folder' }],
  ['listing', { fc: 1, ico: 'ico' }, { type: 'icon', name: 'custom:image-file' }],
  ['offsite-gallery', { fc: 0, ico: '' }, { type: 'icon', name: 'custom:folder' }],
  ['trash', { fc: 1, n: 'image.HEIC' }, { type: 'icon', name: 'custom:image-file' }],
  ['location', { fc: 1, n: 'example.zip' }, { type: 'icon', name: 'ion:archive-outline' }],
  ['upload', { fc: 1, n: 'scene.mkv' }, { type: 'icon', name: 'ion:document-text-outline' }],
  ['drag', { fc: 1, ico: 'ico' }, { type: 'icon', name: 'ion:document-text-outline' }],
  ['drag', { fc: 1, ico: 'ogg' }, { type: 'icon', name: 'ion:musical-note' }],
  ['drag', { fc: 1, iv: 1, ico: 'png' }, { type: 'icon', name: 'ion:film' }],
] as const)('%s 保留各自的图标识别规则 %o', (context, file, expected) => {
  expect(resolveFileIcon(file, context)).toEqual(expected)
})

it.each([
  ['extract', 'clip.MKV', 'video/video.svg'],
  ['extract', 'clip.flv', 'other/unknown.png'],
  ['torrent', 'folder/clip.FLV', 'video/video.svg'],
  ['torrent', 'folder.with.dot/no-extension', 'other/unknown.png'],
  ['trash', 'README.TXT', 'document/txt.svg'],
] as const)('%s 为 %s 使用对应的 115 图片', (context, n, path) => {
  const result = resolveFileIcon({ fc: 1, n }, context)
  expect(result).toMatchObject({
    type: 'image',
    src: expect.stringContaining(`/file_type/${path}`),
    fallback: 'ion:document-text-outline',
  })
})
