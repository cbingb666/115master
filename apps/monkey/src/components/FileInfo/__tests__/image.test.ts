// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { imageUrl, readImageDimensions } from '../image'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('times out stalled image reads and releases the media source', async () => {
  vi.useFakeTimers()
  const image = document.createElement('img')
  vi.stubGlobal('Image', class {
    constructor() {
      return image
    }
  })
  const result = readImageDimensions('https://example.com/photo.jpg', new AbortController().signal)
  const assertion = expect(result).rejects.toThrow('读取图片超时')
  await vi.advanceTimersByTimeAsync(30_000)
  await assertion
  expect(image.getAttribute('src')).toBeNull()
  expect(image.onload).toBeNull()
})

it('rejects undecodable dimensions instead of presenting zero pixels', async () => {
  const image = document.createElement('img')
  vi.stubGlobal('Image', class {
    constructor() {
      return image
    }
  })
  const result = readImageDimensions('https://example.com/photo.jpg', new AbortController().signal)
  image.dispatchEvent(new Event('load'))
  await expect(result).rejects.toThrow('无法读取图片尺寸')
})

it.each(['javascript:alert(1)', 'data:text/html,example', 'invalid', ''])('does not accept non-media URLs: %s', (url) => {
  expect(imageUrl(url)).toBeUndefined()
})
