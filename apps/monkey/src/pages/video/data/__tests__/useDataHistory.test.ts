// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { useDataHistory } from '../useDataHistory'

const api = vi.hoisted(() => ({ getFilesHistory: vi.fn(), updateFilesHistory: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api } }))

const apps: ReturnType<typeof createApp>[] = []

function mount() {
  let history!: ReturnType<typeof useDataHistory>
  const app = createApp({
    setup() {
      history = useDataHistory()
      return () => null
    },
  })
  app.mount(document.createElement('div'))
  apps.push(app)
  return history
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  api.getFilesHistory.mockResolvedValue({ data: { time: 0 } })
  api.updateFilesHistory.mockResolvedValue({ state: true })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.useRealTimers()
})

it('切集后旧跳转进度不会写入新视频', async () => {
  const history = mount()
  await history.fetch('A')
  history.handleSeek(5400)
  history.clear()
  await history.fetch('B')
  await vi.advanceTimersByTimeAsync(2000)
  expect(api.updateFilesHistory).not.toHaveBeenCalled()
})

it('连续切集、加载失败并离开后不保存旧进度', async () => {
  const history = mount()
  await history.fetch('A')
  history.handleSeek(5400)
  await history.fetch('B')
  history.handleSeek(120)
  api.getFilesHistory.mockRejectedValueOnce(new Error('加载失败'))
  await expect(history.fetch('C')).rejects.toThrow('加载失败')
  history.clear()
  await vi.advanceTimersByTimeAsync(6000)
  expect(api.updateFilesHistory).not.toHaveBeenCalled()
})

it('同集拖动与周期保存正常，卸载后取消待保存进度', async () => {
  const history = mount()
  await history.fetch('A')
  history.handleTimeupdate(10)
  await vi.advanceTimersByTimeAsync(5000)
  history.handleTimeupdate(15)
  history.handleSeek(30)
  history.handleSeek(40)
  await vi.advanceTimersByTimeAsync(2000)
  expect(api.updateFilesHistory.mock.calls.map(([value]) => [value.pick_code, value.time]))
    .toEqual([['A', 10], ['A', 15], ['A', 40]])
  history.handleSeek(50)
  apps.pop()!.unmount()
  await vi.advanceTimersByTimeAsync(6000)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)
})

it('迟到的历史查询不能覆盖新会话或重新启用已离开的会话', async () => {
  let finish!: (value: { data: { time: number } }) => void
  api.getFilesHistory.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  const history = mount()
  const pending = history.fetch('A')
  await history.fetch('B')
  history.clear()
  finish({ data: { time: 5400 } })
  await pending
  expect(history.lastTime.value).toBe(0)
  expect(history.isinit.value).toBe(false)
})
