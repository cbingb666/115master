// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), all: vi.fn(), one: vi.fn(), clear: vi.fn(), clearAll: vi.fn() }))
vi.mock('@/app/modal', () => ({ useAppModal: () => ({ confirm: mocks.confirm }) }))
vi.mock('@/utils/cache/cacheManagement', () => ({
  CACHE_LAYER_INFO: {
    data: { label: '数据缓存', description: '已缓存的影片资料、演员索引、字幕结果与接口数据' },
    image: { label: '图像缓存', description: '已缓存的封面、剧照、头像与视频截帧' },
  },
  getAllCacheLayerStats: mocks.all,
  getCacheLayerStats: mocks.one,
  clearCacheLayer: mocks.clear,
  clearAllCacheLayers: mocks.clearAll,
}))
vi.mock('@115master/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@115master/ui')>()
  return {
    ...ui,
    Button: defineComponent({ setup: (_, { slots, attrs }) => () => h('button', attrs, slots.default?.()) }),
  }
})
const { default: CachePreferences } = await import('../CachePreferences')
let app: ReturnType<typeof createApp>
const stats = { itemCount: 2, estimatedSize: 0 }
function success() {
  return [
    { id: 'data', status: 'fulfilled', value: stats },
    { id: 'image', status: 'fulfilled', value: stats },
  ]
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
async function settle() {
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}
function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp(CachePreferences)
  app.mount(root)
  return root
}
function button(root: HTMLElement, text: string) {
  return [...root.querySelectorAll('button')].find(el => el.getAttribute('aria-label') === text || el.textContent === text)!
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.all.mockResolvedValue(success())
  mocks.one.mockResolvedValue(stats)
  mocks.confirm.mockResolvedValue(false)
  mocks.clear.mockResolvedValue(undefined)
  mocks.clearAll.mockResolvedValue(success())
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

it('展示两层缓存（数据缓存与图像缓存），并在统计失败时单独重试', async () => {
  mocks.all.mockResolvedValueOnce([
    { id: 'data', status: 'rejected' },
    { id: 'image', status: 'fulfilled', value: stats },
  ])
  const root = mount()
  expect(root.textContent).toContain('数据缓存')
  expect(root.textContent).toContain('图像缓存')
  expect(root.textContent).toContain('正在统计')
  await settle()
  expect(root.textContent).toContain('统计失败')
  expect(root.textContent).toContain('0 KB')
  button(root, '重试数据缓存统计').click()
  await settle()
  expect(mocks.one).toHaveBeenCalledWith('data', expect.any(AbortSignal))
  expect(root.textContent).not.toContain('统计失败')
  button(root, '刷新').click()
  await settle()
  expect(mocks.all).toHaveBeenCalledTimes(2)
})

it('取消不清除，确认后清除单层并重新统计', async () => {
  const root = mount()
  await settle()
  button(root, '清除图像缓存').click()
  await settle()
  expect(mocks.clear).not.toHaveBeenCalled()
  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: '清除缓存', confirmColor: 'error', confirmOnEnter: false }))
  mocks.confirm.mockResolvedValue(true)
  button(root, '清除图像缓存').click()
  await settle()
  expect(mocks.clear).toHaveBeenCalledWith('image')
  expect(mocks.all).toHaveBeenCalledTimes(2)
  expect(root.querySelector('[role="status"]')?.textContent).toContain('图像缓存已清除')
})

it('全部清除报告部分失败，并在操作期间禁用冲突操作', async () => {
  let resolveClear!: (value: unknown) => void
  mocks.confirm.mockResolvedValue(true)
  mocks.clearAll.mockReturnValue(new Promise(resolve => resolveClear = resolve))
  const root = mount()
  await settle()
  button(root, '全部清除').click()
  await settle()
  expect(button(root, '刷新').disabled).toBe(true)
  expect(button(root, '清除图像缓存').disabled).toBe(true)
  resolveClear([
    { id: 'data', status: 'fulfilled' },
    { id: 'image', status: 'rejected' },
  ])
  await settle()
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('图像缓存')
  expect(mocks.all).toHaveBeenCalledTimes(2)
  expect(button(root, '刷新').disabled).toBe(false)
})

it('全部清除可取消，确认成功后显示结果', async () => {
  const root = mount()
  await settle()
  button(root, '全部清除').click()
  await settle()
  expect(mocks.clearAll).not.toHaveBeenCalled()
  mocks.confirm.mockResolvedValue(true)
  button(root, '全部清除').click()
  await settle()
  expect(mocks.clearAll).toHaveBeenCalledOnce()
  expect(root.querySelector('[role="status"]')?.textContent).toContain('全部缓存已清除')
})

it('单层清除失败时仍重新统计并显示错误', async () => {
  mocks.confirm.mockResolvedValue(true)
  mocks.clear.mockRejectedValue(new Error('failed'))
  const root = mount()
  await settle()
  button(root, '清除数据缓存').click()
  await settle()
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('清除失败')
  expect(mocks.all).toHaveBeenCalledTimes(2)
})

it('卸载时中止尚未完成的统计', async () => {
  const pending = deferred<ReturnType<typeof success>>()
  mocks.all.mockReturnValueOnce(pending.promise)
  mount()
  await nextTick()
  const signal = mocks.all.mock.calls[0]?.[0] as AbortSignal | undefined

  expect(signal).toBeInstanceOf(AbortSignal)
  expect(signal?.aborted).toBe(false)
  app.unmount()
  expect(signal?.aborted).toBe(true)
  pending.resolve(success())
  await settle()
})
