// @vitest-environment jsdom

import type { PreviewPlayback } from '../videoPreviewHandoff'
import { VIDEO_SOURCE_EXTENSION } from '@115master/player-session'
import { afterEach, expect, it, vi } from 'vitest'
import { createRouter, createWebHistory } from 'vue-router'
import { historyAccount } from '../historyAccount'
import { openVideoFromPreview, takeVideoPreviewHandoff } from '../videoPreviewHandoff'

const url = 'https://video.example/preview.m3u8'
const source = { name: '360P', url, type: 'hls' as const, extension: VIDEO_SOURCE_EXTENSION.m3u8, quality: 360 }
const histories: ReturnType<typeof createWebHistory>[] = []

async function setup() {
  const history = createWebHistory()
  histories.push(history)
  const router = createRouter({
    history,
    routes: [
      { path: '/drive', component: {} },
      { name: 'video', path: '/video/:pickCode', component: {} },
    ],
  })
  await router.replace('/drive')
  const dispose = vi.fn()
  const take = vi.fn()
  const preview: PreviewPlayback = {
    pickCode: 'A',
    seconds: 2.75,
    positionChosen: false,
    sources: [source],
    playback: { take, dispose },
  }
  return { router, preview, dispose, take }
}

afterEach(() => {
  historyAccount.value = undefined
  vi.useRealTimers()
  histories.splice(0).forEach(history => history.destroy())
  window.history.replaceState(null, '', '/')
})

it('切号后不能接管旧账号的快览片源', async () => {
  const { router, preview, dispose } = await setup()
  const current = new AbortController()
  historyAccount.value = { uid: '101', signal: current.signal }
  await openVideoFromPreview(router, preview)
  current.abort()
  historyAccount.value = { uid: '102', signal: new AbortController().signal }
  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  expect(dispose).toHaveBeenCalledOnce()
})

it('只为同次导航领取一次，并将接管请求转发给同一播放会话', async () => {
  const { router, preview, dispose, take } = await setup()
  await openVideoFromPreview(router, preview)

  expect(router.currentRoute.value.fullPath).toBe('/video/A')
  expect(takeVideoPreviewHandoff(router, 'B')).toBeUndefined()
  const handoff = takeVideoPreviewHandoff(router, 'A')
  expect(handoff?.seconds).toBe(2.75)
  expect(handoff?.sources).toEqual(preview.sources)
  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  handoff?.playback.take('A', [source])
  handoff?.playback.take('A', [source])
  expect(take).toHaveBeenCalledExactlyOnceWith('A', [source])
  handoff?.dispose()
  expect(dispose).not.toHaveBeenCalled()
})

it('明确选点保留可复制的秒数，同次交接使用精确位置', async () => {
  const { router, preview } = await setup()
  await openVideoFromPreview(router, { ...preview, positionChosen: true })

  expect(router.currentRoute.value.fullPath).toBe('/video/A?t=2')
  const handoff = takeVideoPreviewHandoff(router, 'A')
  expect(handoff?.seconds).toBe(2.75)
  handoff?.dispose()
})

it('路由拒绝后释放快览，之后普通打开同一视频不会消费旧快览', async () => {
  const { router, preview, dispose } = await setup()
  const remove = router.beforeEach(() => false)
  await openVideoFromPreview(router, preview)
  remove()
  await router.push('/video/A?t=7')

  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  expect(router.currentRoute.value.query.t).toBe('7')
  expect(dispose).toHaveBeenCalledOnce()
})

it('同一路径的普通打开替代待定的快览导航时，不会接管快览', async () => {
  const { router, preview, dispose } = await setup()
  const opening = openVideoFromPreview(router, preview)
  await router.push('/video/A')
  await opening

  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  expect(dispose).toHaveBeenCalledOnce()
})

it('离开未领取的播放页后，即使回到同一地址也不会接管快览', async () => {
  const { router, preview, dispose } = await setup()
  await openVideoFromPreview(router, preview)
  await router.push('/drive')
  await router.push('/video/A')

  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  expect(dispose).toHaveBeenCalledOnce()
})

it('无人领取的快览到期后释放', async () => {
  const { router, preview, dispose } = await setup()
  vi.useFakeTimers()
  await openVideoFromPreview(router, preview)
  await vi.advanceTimersByTimeAsync(11_000)

  expect(takeVideoPreviewHandoff(router, 'A')).toBeUndefined()
  expect(dispose).toHaveBeenCalledOnce()
})

it('播放页领取后可等待片源，耗时超过待领取期限仍能接管', async () => {
  const { router, preview, dispose, take } = await setup()
  vi.useFakeTimers()
  await openVideoFromPreview(router, preview)
  const handoff = takeVideoPreviewHandoff(router, 'A')
  await vi.advanceTimersByTimeAsync(11_000)

  expect(dispose).not.toHaveBeenCalled()
  handoff?.playback.take('A', [source])
  expect(take).toHaveBeenCalledExactlyOnceWith('A', [source])
})
