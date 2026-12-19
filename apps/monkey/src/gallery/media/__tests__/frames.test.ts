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

it.each(['原画', 'YH', 'unknown'])('不取 %s', async (name) => {
  const read = vi.fn(async () => playlist(`#EXTM3U\n#EXT-X-STREAM-INF:NAME="${name}"\noriginal.m3u8\n`))
  await expect(openFrames(url, read, signal)).rejects.toBeInstanceOf(NoTranscode)
  expect(read).toHaveBeenCalledOnce()
})
