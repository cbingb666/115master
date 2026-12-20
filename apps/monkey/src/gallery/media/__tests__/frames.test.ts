import type { GalleryRequest } from '../read'
import { expect, it, vi } from 'vitest'
import { frameTargets, NoTranscode, openFrames } from '../frames'

const url = 'https://115.com/api/video/m3u8/demo.m3u8'
const signal = new AbortController().signal

function playlist(text: string) {
  return { bytes: new TextEncoder().encode(text), status: 200, headers: new Headers() }
}

it('按实际缺口取时点', () => {
  expect(frameTargets(100, 3)).toEqual([20, 40, 80])
  expect(frameTargets(100, 5)).toEqual([20, 35, 50, 65, 80])
})

it('选最低档转码，拒绝外站分片', async () => {
  const read = vi.fn(async (request: GalleryRequest) => request.kind === 'source'
    ? playlist('#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\nhigh.m3u8\n#EXT-X-STREAM-INF:NAME="SD"\nlow.m3u8\n')
    : playlist('#EXTM3U\n#EXTINF:8,\nhttps://115vod.com.example.test/video.ts\n#EXT-X-ENDLIST'))
  const frames = await openFrames(url, read, signal)
  expect(read.mock.calls[1][0].url).toBe('https://115.com/api/video/m3u8/low.m3u8')
  await expect(frames.capture(1, read, signal)).rejects.toThrow('unsafe')
  frames.close()
  expect(read).toHaveBeenCalledTimes(2)
})

it.each(['原画', 'YH'])('仅有 %s HLS 时读取子清单', async (name) => {
  const read = vi.fn(async (request: GalleryRequest) => request.kind === 'source'
    ? playlist(`#EXTM3U\n#EXT-X-STREAM-INF:NAME="${name}"\noriginal.m3u8?s=1\n`)
    : playlist('#EXTM3U\n#EXTINF:8,\na.ts\n#EXT-X-ENDLIST'))
  const frames = await openFrames(url, read, signal)
  expect(new URL(read.mock.calls[1][0].url).pathname).toMatch(/original\.m3u8$/)
  frames.close()
})

it.each([['unknown', 'original.m3u8'], ['YH', 'original.mp4']])('不读未知档位或原文件 %s %s', async (name, file) => {
  const read = vi.fn(async () => playlist(`#EXTM3U\n#EXT-X-STREAM-INF:NAME="${name}"\n${file}\n`))
  await expect(openFrames(url, read, signal)).rejects.toBeInstanceOf(NoTranscode)
  expect(read).toHaveBeenCalledOnce()
})

it('沿用卡片清单解析和地址处理，低档优先于原画，跳过缺失地址', async () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:NAME="HD"',
    '#EXT-X-STREAM-INF:NAME="YH"',
    'original.m3u8',
    '#EXT-X-STREAM-INF:NAME="高清"',
    'hd.m3u8',
    '#EXT-X-STREAM-INF:NAME="360P",BANDWIDTH=300000',
    '//cpats01.115.com/low.m3u8?x=1&s=123',
  ].join('\r\n')
  const read = vi.fn(async (request: GalleryRequest) => request.kind === 'source'
    ? playlist(master)
    : playlist('#EXTM3U\n#EXTINF:8,\na.ts\n#EXT-X-ENDLIST'))
  const frames = await openFrames(url, read, signal)
  expect(read.mock.calls[1][0].url).toBe('https://cpats01.115.com/low.m3u8?x=1&s=52428800')
  frames.close()
})

it('取源遇到验证响应时保留认证错误，不请求播放列表', async () => {
  const read = vi.fn(async () => playlist('{"state":false,"errNo":911}'))
  await expect(openFrames(url, read, signal)).rejects.toMatchObject({ action: 'verify' })
  expect(read).toHaveBeenCalledOnce()
})
