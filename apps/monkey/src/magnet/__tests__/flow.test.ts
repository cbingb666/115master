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

it.each(['一键下载', '选择位置下载', '复制链接', '用默认应用打开'])('passes the full corrected link to %s', async (action) => {
  mount()
  await click('编辑')
  expect(root.querySelector('.actions')).toBeNull()
  for (const text of ['', `${initial}。`, initial.slice(0, -1)]) {
    await fill(text)
    expect(root.querySelector<HTMLButtonElement>('.btn-primary')!.disabled).toBe(true)
  }
  await fill(changed)
  expect(lookup).toHaveBeenCalledTimes(1)
  await click('应用并查询')
  expect(lookup).toHaveBeenLastCalledWith('b'.repeat(40), 1, expect.any(AbortSignal), undefined)
  expect(magnetService.quickDownload).not.toHaveBeenCalled()
  await click(action)
  if (action === '一键下载')
    expect(magnetService.quickDownload).toHaveBeenCalledWith(changed, '1001')
  if (action === '选择位置下载')
    expect(choose).toHaveBeenCalledWith(changed)
  if (action === '复制链接')
    expect(gm.copy).toHaveBeenCalledWith(changed, 'text')
  if (action === '用默认应用打开')
    expect(gm.open).toHaveBeenCalledWith(changed, { active: true })
})

it('keeps a second-page selection on cancel and removes it on apply', async () => {
  vi.mocked(lookup).mockResolvedValueOnce({ kind: 'more' }).mockResolvedValueOnce(ready)
  const content = mount()
  await nextTick()
  await click('继续查询')
  await click('切换视频')
  await click('花絮')
  await click('编辑')
  await fill(changed)
  expect(root.querySelector('.play')).toBeNull()
  content.escape()
  await nextTick()
  await nextTick()
  expect(root.querySelector('.filename')?.textContent).toBe('花絮')
  await click('编辑')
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
  expect(root.querySelectorAll('.actions button:disabled')).toHaveLength(2)
  await click('编辑')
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
    await click('编辑')
    await click('取消')
  }
  else {
    await click('查看目录')
  }
  await nextTick()
  expect(root.textContent).toContain('账号已切换')
  expect(root.querySelectorAll('.actions button:disabled')).toHaveLength(2)
  expect(root.querySelector('.play')).toBeNull()
  expect(gm.open).not.toHaveBeenCalled()
})
