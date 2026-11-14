import { expect, it } from 'vitest'
import { resolveThumbnailProfile } from '../thumbnailQuality'

it.each([
  [320, 640, 360, 16],
  [640, 640, 360, 16],
  [641, 1280, 720, 32],
  [1280, 1280, 720, 32],
  [1281, 1920, 1080, 64],
  [3840, 1920, 1080, 64],
])('自动画质按窗口宽度 %s 选择尺寸和缓存预算', (width, maxWidth, maxHeight, budgetMiB) => {
  expect(resolveThumbnailProfile('auto', width)).toEqual({ maxWidth, maxHeight, cacheBytes: budgetMiB * 1024 * 1024 })
})

it.each([
  ['high', 1920, 1080, 64],
  ['medium', 1280, 720, 32],
  ['low', 640, 360, 16],
] as const)('手动画质 %s 在不同窗口下保持所选尺寸和预算', (quality, maxWidth, maxHeight, budgetMiB) => {
  for (const width of [320, 3840])
    expect(resolveThumbnailProfile(quality, width)).toEqual({ maxWidth, maxHeight, cacheBytes: budgetMiB * 1024 * 1024 })
})
