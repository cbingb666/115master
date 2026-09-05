// @vitest-environment jsdom

import type { DialogConfirmOptions } from '@115master/ui'
import type { useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import MovieInfo from '../index.vue'

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))

const apps: ReturnType<typeof createApp>[] = []

function mount() {
  const error = new Error('影片信息服务不可用')
  const source = {
    error: ref(error),
    isLoading: ref(false),
    state: ref(undefined),
  }
  const root = document.createElement('div')
  const app = createApp({
    render: () => h(MovieInfo, {
      movieInfos: {
        javBusState: source,
        javDBState: source,
        clear: vi.fn(),
      } as unknown as ReturnType<typeof useDataMovieInfo>,
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  vi.stubGlobal('alert', mocks.alert)
  mocks.confirm.mockResolvedValue(false)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  mocks.alert.mockReset()
  mocks.confirm.mockReset()
  vi.unstubAllGlobals()
})

it('影片信息加载失败时通过应用 Dialog 显示错误详情', async () => {
  const root = mount()
  const detail = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.includes('查看'))

  expect(detail).toBeDefined()
  detail?.click()
  await nextTick()

  expect(mocks.alert).not.toHaveBeenCalled()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  const options = mocks.confirm.mock.calls[0]![0] as DialogConfirmOptions
  expect(options).toEqual(expect.objectContaining({
    title: '影片信息错误',
    cancelText: '关闭',
    confirmOnEnter: false,
  }))
})
