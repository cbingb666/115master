// @vitest-environment jsdom
import type { VNode } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { useFileBrowserDialog } from '../useFileBrowserDialog'

const mocks = vi.hoisted(() => ({
  modal: { open: vi.fn() },
  dispose: vi.fn(),
}))

vi.mock('@/app/modal', () => ({ useAppModal: () => mocks.modal }))
vi.mock('@/app/router', () => ({ router: {} }))
vi.mock('../FileBroswer', () => ({ default: {} }))
vi.mock('@/hooks/useDriveNav', () => ({
  useQueryNav: () => ({ dispose: mocks.dispose }),
}))
vi.mock('@/store/shortcutList', () => ({
  useShortcutStore: () => ({ items: [], error: null, load: vi.fn().mockResolvedValue(undefined) }),
}))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    offline: { getOfflineDownloadPath: vi.fn().mockResolvedValue({ state: true, data: [] }) },
    file: { getMoveTargets: vi.fn().mockResolvedValue({ state: true, data: { list: [] } }) },
  },
}))

beforeEach(() => {
  mocks.modal.open.mockReset()
  mocks.dispose.mockReset()
  mocks.modal.open.mockReturnValue({
    close: vi.fn(),
    closed: Promise.resolve({ reason: 'dismiss' }),
  })
})

it('uses upload wording and folder-only empty copy when choosing an upload destination', async () => {
  const result = useFileBrowserDialog().pick({ intent: 'upload', initialCid: '42' })
  expect(mocks.modal.open).toHaveBeenCalledWith(expect.objectContaining({
    label: '上传到',
    confirmText: '上传到此目录',
  }))
  const options = mocks.modal.open.mock.calls[0]![0]
  const content: VNode = options.content()
  const browser = (content.children as VNode[])[0]!
  expect(browser.props?.emptyTitle).toBe('没有子文件夹，可上传到这里')
  await expect(result).resolves.toBe(false)
  expect(mocks.dispose).toHaveBeenCalledOnce()
})

it('passes intent-specific empty copy for save, move, and file pickers', async () => {
  const picker = useFileBrowserDialog()
  for (const [intent, expected] of [
    ['save', '没有子文件夹，可保存到这里'],
    ['move', '没有子文件夹，可移动到这里'],
    ['file', undefined],
  ] as const) {
    mocks.modal.open.mockClear()
    const promise = intent === 'file'
      ? picker.pick({ intent, initialCid: '42' })
      : intent === 'move'
        ? picker.pick({ intent, initialCid: '42' })
        : picker.pick({ intent, initialCid: '42' })
    const options = mocks.modal.open.mock.calls[0]![0]
    const content: VNode = options.content()
    const browser = (content.children as VNode[])[0]!
    expect(browser.props?.emptyTitle).toBe(expected)
    await expect(promise).resolves.toBe(false)
  }
})

it.each(['save', 'upload'] as const)('disposes the %s picker navigation and closes the child when its owning task is cancelled', async (intent) => {
  let finish!: (value: { reason: string }) => void
  const close = vi.fn(() => finish({ reason: 'dismiss' }))
  mocks.modal.open.mockReturnValue({ close, closed: new Promise(resolve => finish = resolve) })
  const controller = new AbortController()
  const result = useFileBrowserDialog().pick({ intent, initialCid: '42', signal: controller.signal })
  controller.abort()
  expect(mocks.dispose).toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  await expect(result).resolves.toBe(false)
})

it('offers a single-file picker and returns cancellation without choosing a directory', async () => {
  await expect(useFileBrowserDialog().pick({
    intent: 'file',
    initialCid: '42',
    title: '选择字幕',
    extensions: ['srt', 'vtt', 'ass'],
  })).resolves.toBe(false)

  expect(mocks.modal.open).toHaveBeenCalledWith(expect.objectContaining({
    label: '选择字幕',
    showConfirm: false,
    showCancel: true,
  }))
  expect(mocks.dispose).toHaveBeenCalledOnce()
})

it('returns the chosen file only after the picker closes', async () => {
  let finish!: (value: { reason: string }) => void
  const close = vi.fn()
  mocks.modal.open.mockReturnValue({ close, closed: new Promise(resolve => finish = resolve) })
  const chosen = { fc: 1, fid: 'subtitle-1', n: '字幕.SRT', ico: 'srt', pc: 'pick-1' }
  const result = useFileBrowserDialog().pick({ intent: 'file', initialCid: '42', extensions: ['srt'] })
  let settled = false
  void result.then(() => {
    settled = true
  })
  const options = mocks.modal.open.mock.calls[0]![0]
  const content: VNode = options.content()
  const browser = (content.children as VNode[])[0]!

  browser.props?.onPickFile(chosen)
  expect(close).toHaveBeenCalledOnce()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  expect(settled).toBe(false)
  expect(mocks.dispose).not.toHaveBeenCalled()

  finish({ reason: 'dismiss' })
  await expect(result).resolves.toEqual(chosen)
  expect(settled).toBe(true)
  expect(mocks.dispose).toHaveBeenCalledOnce()
})

it.each(['save', 'upload', 'move'] as const)('keeps the %s directory selection result', async (intent) => {
  let finish!: (value: { reason: string }) => void
  mocks.modal.open.mockReturnValue({ close: vi.fn(), closed: new Promise(resolve => finish = resolve) })
  const picker = useFileBrowserDialog()
  const result = intent === 'move'
    ? picker.pick({ intent, initialCid: '42' })
    : picker.pick({ intent, initialCid: '42' })
  const options = mocks.modal.open.mock.calls[0]![0]
  const content: VNode = options.content()
  const browser = (content.children as VNode[])[0]!
  browser.props!.currentPathRef.value = [{ cid: '42', name: '电影' }]
  options.onConfirm()
  finish({ reason: 'confirm' })

  await expect(result).resolves.toEqual(intent === 'move'
    ? { cid: '42' }
    : { cid: '42', path: [{ cid: '42', name: '电影' }] })
  expect(mocks.dispose).toHaveBeenCalledOnce()
})

it.each(['save', 'upload'] as const)('%s 禁止确认无写入权限、路径尚未加载或搜索中的目录', async (intent) => {
  const picker = useFileBrowserDialog()
  const result = picker.pick({ intent, initialCid: '0', transfer: true, blocked: { cid: '42', message: '无权写入' } })
  const options = mocks.modal.open.mock.calls[0]![0]
  const content: VNode = options.content()
  const browser = (content.children as VNode[])[0]!
  expect(options.showConfirm).toBe(false)
  browser.props!.currentPathRef.value = []
  expect(options.showConfirm).toBe(true)
  browser.props!.currentPathRef.value = [{ cid: '0', name: '全部文件' }]
  expect(options.showConfirm).toBe(true)
  browser.props!.keyword.value = '电影'
  expect(options.showConfirm).toBe(false)
  browser.props!.keyword.value = ''
  browser.props!.cid.value = '42'
  browser.props!.currentPathRef.value = [{ cid: '42', name: '电影' }]
  expect(options.showConfirm).toBe(false)
  expect(options.onConfirm()).toBe(false)
  await expect(result).resolves.toBe(false)
})

it.each(['save', 'upload'] as const)('横屏 %s 选择器可收起单页分页条，多页仍可翻页', async (intent) => {
  const result = useFileBrowserDialog().pick({ intent, transfer: true, initialCid: '0' })
  const options = mocks.modal.open.mock.calls[0]![0]
  const browser = (options.content().children as VNode[])[0]!
  browser.props!.mode.value = 'pagination'
  browser.props!.size.value = 30
  const pagination = () => (options.actions().children as VNode[]).find(node => node?.props && 'data-file-browser-pagination' in node.props)
  browser.props!.total.value = 6
  expect(pagination()?.props?.['data-single-page']).toBe(true)
  browser.props!.total.value = 31
  expect(pagination()?.props?.['data-single-page']).toBe(false)
  await result
})
