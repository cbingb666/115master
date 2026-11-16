// @vitest-environment jsdom
import { movieCode } from '@115master/utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { FileItemModLoader } from '@/pages/home/FileListMod/FileItemLoader'
import { FileItemModAvNumberDebug } from '@/pages/home/FileListMod/FileItemMod/avNumberDebug'
import { FileListType } from '@/pages/home/types'
import AvNumberDebug from '../AvNumberDebug'

const enabled = shallowRef(false)
vi.mock('@/hooks/useDebugMode', () => ({ useDebugMode: () => enabled }))
vi.mock('@115master/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@115master/utils')>()
  return { ...actual, movieCode: { ...actual.movieCode, getAvNumber: vi.fn(actual.movieCode.getAvNumber) } }
})

const cleanup: (() => void)[] = []

function mount(name = 'IPX-853.mp4') {
  const filename = ref(name)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(AvNumberDebug, { filename: filename.value }) })
  app.mount(root)
  cleanup.push(() => app.unmount())
  return { root, filename }
}

afterEach(async () => {
  cleanup.splice(0).forEach(dispose => dispose())
  enabled.value = false
  await nextTick()
  const actual = await vi.importActual<typeof import('@115master/utils')>('@115master/utils')
  vi.mocked(movieCode.getAvNumber).mockImplementation(actual.movieCode.getAvNumber)
  vi.clearAllMocks()
  document.body.replaceChildren()
})

describe('番号调试提示', () => {
  it('默认隐藏且不执行提取，开关切换即时生效', async () => {
    const { root } = mount()
    expect(root.textContent).toBe('')
    expect(movieCode.getAvNumber).not.toHaveBeenCalled()
    enabled.value = true
    await nextTick()
    expect(root.textContent).toBe('番号：IPX-853')
    enabled.value = false
    await nextTick()
    expect(root.textContent).toBe('')
  })

  it('空结果显示简短提示', () => {
    enabled.value = true
    const { root } = mount('旅行记录.mp4')
    expect(root.textContent).toBe('番号：未识别')
    expect(root.querySelector('[data-app-av-number-debug="empty"]')).not.toBeNull()
  })

  it('提取异常显示失败提示，不泄露异常详情', () => {
    enabled.value = true
    vi.mocked(movieCode.getAvNumber).mockImplementationOnce(() => {
      throw new Error('synthetic failure detail')
    })
    const { root } = mount()
    expect(root.textContent).toBe('番号：提取失败')
    expect(root.querySelector('[data-app-av-number-debug="error"]')).not.toBeNull()
    expect(root.textContent).not.toContain('synthetic failure detail')
  })

  it('文件名变化后更新结果', async () => {
    enabled.value = true
    const { root, filename } = mount()
    filename.value = 'ABP-123.mp4'
    await nextTick()
    expect(root.textContent).toBe('番号：ABP-123')
  })

  it('官网条目响应开关、重命名及销毁', async () => {
    const item = document.createElement('li')
    item.title = 'IPX-853.mp4'
    item.innerHTML = '<span class="file-name-wrap">示例文件</span>'
    document.body.append(item)
    const loader = new FileItemModLoader(item, FileListType.list, document.body, [FileItemModAvNumberDebug])
    cleanup.push(() => loader.destroy())
    await loader.load()
    expect(item.querySelector('[data-app-av-number-debug-host]')).toBeNull()
    enabled.value = true
    await nextTick()
    const label = () => item.querySelector('[data-app-av-number-debug-host]')?.shadowRoot?.querySelector('[data-app-av-number-debug]')?.textContent
    expect(label()).toBe('番号：IPX-853')
    item.title = '旅行记录.mp4'
    await vi.waitFor(() => expect(label()).toBe('番号：未识别'))
    enabled.value = false
    await nextTick()
    expect(item.querySelector('[data-app-av-number-debug-host]')).toBeNull()
    loader.destroy()
    enabled.value = true
    await nextTick()
    expect(item.querySelector('[data-app-av-number-debug-host]')).toBeNull()
  })

  it('官网条目提取异常不阻止调试提示挂载', async () => {
    enabled.value = true
    vi.mocked(movieCode.getAvNumber).mockImplementation(() => {
      throw new Error('synthetic failure')
    })
    const item = document.createElement('li')
    item.title = '示例文件.mp4'
    document.body.append(item)
    const loader = new FileItemModLoader(item, FileListType.list, document.body, [FileItemModAvNumberDebug])
    cleanup.push(() => loader.destroy())
    await loader.load()
    expect(item.querySelector('[data-app-av-number-debug-host]')?.shadowRoot?.textContent).toContain('番号：提取失败')
  })
})
