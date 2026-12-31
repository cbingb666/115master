// @vitest-environment jsdom

import type { Lookup } from '../lookup'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { lookup, recheck } from '../lookup'
import { registerOfflineMagnetIcons } from '../offlineIcons'
import { createPanelContent } from '../PanelContent'
import { magnetService } from '../service'

const gm = vi.hoisted(() => ({ open: vi.fn(), copy: vi.fn() }))
vi.mock('$', () => ({ GM_openInTab: gm.open, GM_setClipboard: gm.copy }))
vi.mock('../lookup', () => ({ lookup: vi.fn(), recheck: vi.fn() }))
vi.mock('../feedback', () => ({ toast: () => ({ loading: vi.fn() }), showReceipt: vi.fn() }))
vi.mock('../service', () => ({ magnetService: { account: vi.fn(async () => '1001'), quickDownload: vi.fn(async () => 'accepted') } }))
vi.mock('../PrivateField', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    PrivateField: defineComponent({
      emits: ['change', 'ready'],
      setup(_, { attrs, emit }) {
        emit('ready')
        return () => h('textarea', { ...attrs, onInput: (e: Event) => emit('change', (e.target as HTMLTextAreaElement).value) })
      },
    }),
  }
})

const initial = `magnet:?xt=urn:btih:${'a'.repeat(40)}`
const changed = `magnet:?xt=urn:btih:${'b'.repeat(40)}&dn=A%20B+C&tr=udp://tracker.example:80&tr=https://tracker.example/`
const ready: Lookup = {
  kind: 'ready',
  uid: '1001',
  videos: ['正片', '花絮'].map((name, i) => ({ id: String(i + 1), name, size: 200 - i, directory: '33', pick: `pc${i}` })),
}
const root = document.createElement('div')
const choose = vi.fn()
let app: ReturnType<typeof createApp>
let close: () => void
function mount() {
  registerOfflineMagnetIcons()
  let current = true
  close = () => {
    if (current)
      app.unmount()
    current = false
  }
  const content = createPanelContent({ raw: initial, inferred: false, theme: 'dark', current: () => current, close, hooks: { onChooseLocation: choose } })
  app = createApp(content.component)
  app.mount(root)
  content.start()
  return content
}
async function click(text: string) {
  await nextTick()
  await nextTick()
  const button = Array.from(root.querySelectorAll('button')).find(item => item.textContent?.includes(text))
  expect(button, text).toBeDefined()
  button!.click()
  await nextTick()
  await nextTick()
}
async function fill(text: string) {
  const field = root.querySelector('textarea')!
  field.value = text
  field.dispatchEvent(new Event('input'))
  await nextTick()
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(lookup).mockResolvedValue({ kind: 'empty', uid: '1001' })
})
afterEach(() => {
  close?.()
  vi.unstubAllGlobals()
})

it.each(['一键下载', '选择位置下载', '复制链接', '用其他应用打开'])('passes the full corrected link to %s', async (action) => {
  mount()
  await click('更多')
  await click('编辑链接')
  expect(root.querySelector('.actions:not(.edit-actions)')).toBeNull()
  for (const text of ['', `${initial}。`, initial.slice(0, -1)]) {
    await fill(text)
    expect(root.querySelector<HTMLButtonElement>('.btn-primary')!.disabled).toBe(true)
  }
  await fill(changed)
  expect(lookup).toHaveBeenCalledTimes(1)
  await click('应用并查询')
  expect(lookup).toHaveBeenLastCalledWith('b'.repeat(40), 1, expect.any(AbortSignal), undefined, undefined, expect.anything())
  expect(magnetService.quickDownload).not.toHaveBeenCalled()
  expect(root.querySelector('h1')?.textContent).toBe('A B C')
  if (action === '复制链接' || action === '用其他应用打开')
    await click('更多')
  await click(action)
  if (action === '一键下载')
    expect(magnetService.quickDownload).toHaveBeenCalledWith(changed, '1001', expect.anything())
  if (action === '选择位置下载')
    expect(choose).toHaveBeenCalledWith(changed)
  if (action === '复制链接')
    expect(gm.copy).toHaveBeenCalledWith(changed, 'text')
  if (action === '用其他应用打开')
    expect(gm.open).toHaveBeenCalledWith(changed, { active: true })
})

it('keeps a second-page selection on cancel and removes it on apply', async () => {
  vi.mocked(lookup).mockResolvedValueOnce({ kind: 'more' }).mockResolvedValueOnce(ready)
  const content = mount()
  await nextTick()
  await click('继续查询')
  await click('切换视频')
  await click('花絮')
  await click('更多')
  await click('编辑链接')
  await fill(changed)
  expect(root.querySelector('.play')).toBeNull()
  content.escape()
  await nextTick()
  await nextTick()
  expect(root.querySelector('.filename')?.textContent).toBe('花絮')
  await click('更多')
  await click('编辑链接')
  await fill(changed)
  await click('应用并查询')
  expect(root.textContent).not.toContain('花絮')
  expect(vi.mocked(lookup).mock.calls.map(([, page]) => page)).toEqual([1, 2, 1])
})

it('ignores late completion on apply and on close even when transport ignores abort', async () => {
  let resolve!: (state: Lookup) => void
  vi.mocked(lookup).mockReturnValueOnce(new Promise((done) => {
    resolve = done
  }))
  mount()
  expect(root.querySelectorAll('.actions button:disabled')).toHaveLength(0)
  await click('更多')
  await click('编辑链接')
  await fill(changed)
  await click('应用并查询')
  resolve(ready)
  await nextTick()
  await nextTick()
  expect(root.textContent).toContain('未找到下载记录')
  expect(vi.mocked(lookup).mock.calls[0]![2].aborted).toBe(true)
  close()
  vi.mocked(lookup).mockResolvedValueOnce(ready)
  vi.mocked(recheck).mockReturnValueOnce(new Promise((done) => {
    resolve = done
  }))
  mount()
  await nextTick()
  await click('播放')
  close()
  resolve({ kind: 'ready' })
  await nextTick()
  expect(gm.open).not.toHaveBeenCalled()
})

it.each(['cancel', 'folder'])('discards stale account before %s and blocks download', async (action) => {
  vi.mocked(lookup).mockResolvedValueOnce(action === 'folder' ? { kind: 'folder', uid: '1001', folder: '9' } : ready)
  vi.mocked(magnetService.account).mockResolvedValueOnce('1002')
  mount()
  if (action === 'cancel') {
    await click('更多')
    await click('编辑链接')
    await click('取消')
  }
  else {
    await click('打开文件夹')
  }
  await nextTick()
  expect(root.textContent).toContain('账号已切换')
  expect(root.querySelectorAll('.actions button:disabled')).toHaveLength(0)
  expect(root.textContent).not.toContain('一键下载')
  expect(root.querySelector('.play')).toBeNull()
  expect(gm.open).not.toHaveBeenCalled()
})

it('submits once while history is pending, then ignores its late result', async () => {
  let settle!: (state: Lookup) => void
  vi.mocked(lookup).mockReturnValueOnce(new Promise((resolve) => {
    settle = resolve
  }))
  vi.mocked(magnetService.quickDownload).mockImplementationOnce(async (_, __, guard) => {
    expect(guard?.beforeSubmit('1001')).toBeUndefined()
    guard?.onDestination?.({ cid: '33', name: '演示目录' })
    return 'accepted'
  })
  mount()
  const [, , signal, , , observer] = vi.mocked(lookup).mock.calls[0]!
  observer!.account('1001')
  const button = root.querySelector<HTMLButtonElement>('.actions button')!
  button.click()
  button.click()
  await nextTick()
  expect(magnetService.quickDownload).toHaveBeenCalledTimes(1)
  expect(signal.aborted).toBe(true)
  settle(ready)
  await nextTick()
  await nextTick()
  expect(root.textContent).toContain('已加入下载，保存到「演示目录」')
  expect(root.textContent).not.toContain('播放')
  vi.mocked(lookup).mockResolvedValueOnce({ kind: 'busy', progress: 42, uid: '1001' })
  await click('刷新进度')
  expect(root.textContent).toContain('下载中')
  expect(root.textContent).toContain('42%')
  expect(magnetService.quickDownload).toHaveBeenCalledTimes(1)
})

it('honors a match arriving before submission and does not reuse the pressed action for play', async () => {
  let settle!: (state: Lookup) => void
  vi.mocked(lookup).mockReturnValueOnce(new Promise((resolve) => {
    settle = resolve
  }))
  mount()
  const observer = vi.mocked(lookup).mock.calls[0]![5]!
  observer.account('1001')
  const button = root.querySelector<HTMLButtonElement>('.actions button')!
  vi.mocked(magnetService.quickDownload).mockImplementationOnce(async (_, __, guard) => {
    observer.matched()
    expect(guard?.beforeSubmit('1001')).toBe('exists')
    return 'exists'
  })
  await click('一键下载')
  settle(ready)
  await nextTick()
  await nextTick()
  expect(root.querySelector('.play')).toBeTruthy()
  expect(root.contains(button)).toBe(false)
  expect(recheck).not.toHaveBeenCalled()
  expect(gm.open).not.toHaveBeenCalled()
})

it('detects a switched account even when the first lookup resolves after clicking download', async () => {
  vi.mocked(lookup).mockReturnValueOnce(new Promise(() => {}))
  mount()
  const observer = vi.mocked(lookup).mock.calls[0]![5]!
  vi.mocked(magnetService.quickDownload).mockImplementationOnce(async (_, __, guard) => {
    observer.account('1001')
    expect(guard?.beforeSubmit('1002')).toBe('account')
    return 'account'
  })
  await click('一键下载')
  await nextTick()
  expect(root.textContent).toContain('账号已切换')
  expect(root.textContent).not.toContain('一键下载')
  expect(gm.open).not.toHaveBeenCalled()
})

it('prevents a stuck history request from holding the submission queue', async () => {
  vi.useFakeTimers()
  try {
    vi.mocked(lookup).mockReturnValueOnce(new Promise(() => {}))
    vi.mocked(magnetService.quickDownload).mockReturnValueOnce(new Promise(() => {}))
    mount()
    expect(root.querySelector('.record [data-ui-loading] .ui-loading-ring')).toBeTruthy()
    expect(root.querySelector('.record [inert]')?.textContent).toBe('正在查下载记录…')
    const [, , signal, , , observer] = vi.mocked(lookup).mock.calls[0]!
    observer!.account('1001')
    await click('一键下载')
    expect(root.querySelector('.record [data-ui-loading]')).toBeNull()
    expect(root.querySelector('.actions button:disabled[aria-busy="true"] .loading-spinner')).toBeTruthy()
    expect(magnetService.quickDownload).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(signal.aborted).toBe(true)
    expect(root.textContent).toContain('提交中')
  }
  finally {
    vi.useRealTimers()
  }
})

it('does not expose another submission if the queued task is outside the first page', async () => {
  vi.mocked(lookup).mockResolvedValueOnce({ kind: 'empty', uid: '1001' }).mockResolvedValueOnce({ kind: 'more', uid: '1001' }).mockResolvedValueOnce({ kind: 'waiting', uid: '1001' })
  mount()
  await click('一键下载')
  await click('刷新进度')
  expect(root.textContent).not.toContain('一键下载')
  await click('继续查询')
  expect(root.textContent).toContain('已加入下载')
  expect(vi.mocked(lookup).mock.calls.map(([, page]) => page)).toEqual([1, 1, 2])
  expect(magnetService.quickDownload).toHaveBeenCalledTimes(1)
})
