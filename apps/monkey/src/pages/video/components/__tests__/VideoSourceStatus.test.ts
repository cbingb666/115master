// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { useDataVideoSources } from '@/pages/video/data/useVideoSource'
import VideoSourceStatus from '../VideoSourceStatus.vue'

const api = vi.hoisted(() => ({ getFileDownloadUrl: vi.fn(), getM3u8: vi.fn(), cookie: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: api } }))
vi.mock('@/pages/video', () => ({ setVideoCookie: api.cookie }))
const apps: ReturnType<typeof createApp>[] = []
afterEach(() => apps.splice(0).forEach(app => app.unmount()))

it('无源时说明失败并可重新加载，恢复成功后移除错误', async () => {
  api.getFileDownloadUrl.mockRejectedValue(new Error('原画失败'))
  api.getM3u8.mockRejectedValueOnce(new Error('HLS 失败')).mockResolvedValue([{ quality: 1080, url: 'https://example.com/movie.m3u8' }])
  let sources!: ReturnType<typeof useDataVideoSources>
  const root = document.createElement('div')
  const app = createApp({ setup() {
    sources = useDataVideoSources()
    return () => h(VideoSourceStatus, {
      errors: sources.errors.value,
      available: sources.list.value.length > 0,
      loading: sources.loading.value,
      onRetry: () => sources.fetch('A'),
    })
  } })
  apps.push(app)
  app.mount(root)
  await sources.fetch('A')
  await nextTick()
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('无法加载视频')
  root.querySelector<HTMLButtonElement>('button')!.click()
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).toBeNull())
  expect(root.querySelector('[role="status"]')?.textContent).toContain('已使用可用画质')
  expect(sources.list.value[0].type).toBe('hls')
})
