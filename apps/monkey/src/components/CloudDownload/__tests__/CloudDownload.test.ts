// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import CloudDownload from '../CloudDownload'
import TorrentDownload from '../TorrentDownload.vue'

vi.hoisted(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: {
    init: vi.fn(),
    findActress: vi.fn().mockResolvedValue(null),
  },
}))

const apps: ReturnType<typeof createApp>[] = []
const read = vi.fn<() => Promise<string>>()

beforeEach(() => {
  read.mockReset()
  vi.stubGlobal('navigator', { clipboard: { readText: read } })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ state: true, surplus: 10, count: 20 }))))
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  document.elementFromPoint = () => null
  HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function mount(value = '', path: Partial<Share.Entity.PathItem>[] = []) {
  const input = ref(value)
  const root = document.createElement('div')
  document.body.append(root)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }),
    }),
  })
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  service.open({
    title: '离线下载',
    content: () => h(CloudDownload, {
      inputValue: input.value,
      path,
      onInput: value => input.value = value,
      onSelectDirectory: () => {},
      onSelectPath: () => {},
    }),
  })
  await vi.waitFor(() => expect(document.querySelector('dialog[open] textarea')).not.toBeNull())
  return document.querySelector<HTMLDialogElement>('dialog[open]')!
}

function button(root: ParentNode, name: string) {
  const result = [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === name)
  expect(result, `按钮：${name}`).toBeDefined()
  return result!
}

it('剪贴板操作使用非 glass 按钮', async () => {
  const dialog = await mount()
  const paste = button(dialog, '从剪贴板粘贴')
  expect(paste.classList.contains('btn')).toBe(true)
  expect([...paste.classList].some(name => name.startsWith('ui-glass-'))).toBe(false)
})

it('保存目录使用与种子文件一致的紧凑尺寸', async () => {
  const dialog = await mount('', [{ cid: '42', name: '云下载' }])
  const destination = dialog.querySelector<HTMLButtonElement>('button[aria-label^="选择保存目录"]')!
  expect(destination.querySelector('.size-10')).not.toBeNull()
  expect(destination.querySelector('.size-14')).toBeNull()
  const name = [...destination.querySelectorAll('span')].find(item => item.textContent === '云下载')!
  expect([...name.classList]).toContain('text-sm')
})

it('种子文件的全选和清空使用 ghost 按钮', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const state: TorrentDownloadState = {
    filename: '旅行.torrent',
    phase: 'ready',
    error: '',
    files: [{ path: '旅行/第一天.jpg', size: 1024, wanted: 1 }],
    selected: [0],
    savepath: '旅行',
    uploaded: '云下载',
  }
  const app = createApp({ render: () => h(TorrentDownload, { state }) })
  app.mount(root)
  apps.push(app)

  for (const name of ['全选', '清空']) {
    const action = button(root, name)
    expect(action.classList.contains('btn-ghost')).toBe(true)
    expect([...action.classList].some(value => value.startsWith('ui-glass-'))).toBe(false)
  }
})

it('整个种子文件块使用箭头并打开文件选择', () => {
  const root = document.createElement('div')
  document.body.append(root)
  const state: TorrentDownloadState = {
    filename: '',
    phase: 'idle',
    error: '',
    files: [],
    selected: [],
    savepath: '',
    uploaded: '',
  }
  const app = createApp({ render: () => h(TorrentDownload, { state }) })
  app.mount(root)
  apps.push(app)

  const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
  const open = vi.spyOn(input, 'click')
  const surface = root.querySelector<HTMLButtonElement>('button[aria-label="选择种子文件"]')!
  expect(surface.textContent).toContain('选择 .torrent 文件')
  expect(surface.textContent).not.toContain('选择文件')
  expect(surface.querySelector('svg')).not.toBeNull()
  surface.click()
  expect(open).toHaveBeenCalledOnce()
  const icon = surface.querySelector<HTMLElement>('[aria-hidden="true"]')!
  expect(icon.classList.contains('bg-primary/10')).toBe(false)
  expect(icon.classList.contains('rounded-lg')).toBe(false)
})

it('仅在点击后读取剪贴板，追加链接并跳过重复项', async () => {
  read.mockResolvedValue('https://example.com/a\nhttps://example.com/b\nhttps://example.com/b')
  const dialog = await mount('https://example.com/a')
  expect(read).not.toHaveBeenCalled()
  button(dialog, '从剪贴板追加').click()
  await vi.waitFor(() => {
    expect(dialog.querySelector('textarea')!.value).toBe('https://example.com/a\nhttps://example.com/b')
    expect(dialog.textContent).not.toContain('已添加')
    expect(dialog.textContent).not.toContain('跳过')
    expect(dialog.textContent).not.toContain('撤销')
  })
})

it('空输入框可粘贴多种链接，不显示导入提示和撤销入口', async () => {
  const text = 'magnet:?xt=urn:btih:0123456789012345678901234567890123456789\nftp://example.com/a\ned2k://|file|a|1|01234567890123456789012345678901|/'
  read.mockResolvedValue(text)
  const dialog = await mount()
  button(dialog, '从剪贴板粘贴').click()
  await vi.waitFor(() => expect(dialog.querySelector('textarea')!.value).toBe(text))
  expect(dialog.textContent).not.toContain('已添加')
  expect(dialog.textContent).not.toContain('撤销')
})

it.each(['拒绝授权', '不支持剪贴板'])('读取失败时保留原内容并支持手动粘贴：%s', async (reason) => {
  read.mockRejectedValue(new Error('NotAllowedError'))
  if (reason === '不支持剪贴板')
    vi.stubGlobal('navigator', {})
  const dialog = await mount('https://example.com/original')
  button(dialog, '从剪贴板追加').click()
  await vi.waitFor(() => expect(dialog.textContent).toContain('无法读取剪贴板，请在输入框内粘贴（⌘V / Ctrl+V）'))
  const textarea = dialog.querySelector('textarea')!
  expect(textarea.value).toBe('https://example.com/original')
  textarea.value = 'https://example.com/manual'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.waitFor(() => expect(dialog.textContent).not.toContain('无法读取剪贴板'))
  expect(textarea.value).toBe('https://example.com/manual')
})

it.each([
  { text: ' \n ', message: '剪贴板中没有文本' },
  { text: '这是一段普通文字 javascript:alert(1)', message: '未识别到支持的下载链接' },
])('没有可添加链接时保留原输入：$message', async ({ text, message }) => {
  read.mockResolvedValue(text)
  const dialog = await mount('https://example.com/original')
  button(dialog, '从剪贴板追加').click()
  await vi.waitFor(() => expect(dialog.textContent).toContain(message))
  expect(dialog.querySelector('textarea')!.value).toBe('https://example.com/original')
  expect(dialog.textContent).not.toContain('撤销')
})

it('读取期间阻止重复点击，完成后追加到最新输入', async () => {
  let complete: (value: string) => void = () => {}
  read.mockImplementation(() => new Promise((resolve) => {
    complete = resolve
  }))
  const dialog = await mount('https://example.com/original')
  button(dialog, '从剪贴板追加').click()
  await vi.waitFor(() => expect(button(dialog, '读取中…').disabled).toBe(true))
  const textarea = dialog.querySelector('textarea')!
  textarea.value = 'https://example.com/manual'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  complete('https://example.com/new')
  await vi.waitFor(() => expect(textarea.value).toBe('https://example.com/manual\nhttps://example.com/new'))
  expect(button(dialog, '从剪贴板追加').disabled).toBe(false)
})
