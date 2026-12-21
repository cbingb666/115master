// @vitest-environment jsdom

import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import CloudDownload from '../CloudDownload'
import TorrentDownload from '../TorrentDownload'

vi.hoisted(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

vi.mock('@/adapters/movieSource/actress', () => ({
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

async function mount(value = '') {
  const input = ref(value)
  const root = document.createElement('div')
  document.body.append(root)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const toastService = createToastService()
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ToastHost, { service: toastService }, {
        default: () => h(ModalHost, { service }),
      }),
    }),
  })
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  service.open({
    title: '离线下载',
    content: () => h(CloudDownload, {
      inputValue: input.value,
      onInput: value => input.value = value,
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

it('种子文件的全选和清空更新下载选择', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const state: TorrentDownloadState = {
    filename: '旅行.torrent',
    phase: 'ready',
    files: [{ path: '旅行/第一天.jpg', size: 1024, wanted: 1 }],
    selected: [0],
    savepath: '旅行',
    uploaded: '云下载',
  }
  const selection = vi.fn()
  const app = createApp({ render: () => h(TorrentDownload, { state, onSelection: selection }) })
  app.mount(root)
  apps.push(app)

  button(root, '全选').click()
  expect(selection).toHaveBeenLastCalledWith([0])
  button(root, '清空').click()
  expect(selection).toHaveBeenLastCalledWith([])
})

it('种子文件列表将文件名与相对目录分层展示', () => {
  const root = document.createElement('div')
  document.body.append(root)
  const state: TorrentDownloadState = {
    filename: '剧集.torrent',
    phase: 'ready',
    files: [{ path: 'Season 01/Extras/BehindTheScenes/Episode_01.mkv', size: 2048, wanted: 1 }],
    selected: [0],
    savepath: '剧集',
    uploaded: '云下载',
  }
  const app = createApp({ render: () => h(TorrentDownload, { state }) })
  app.mount(root)
  apps.push(app)

  const item = root.querySelector('ul[aria-label="种子文件列表"] li')!
  expect(item.querySelector('[title="Episode_01.mkv"]')?.textContent).toBe('Episode_01.mkv')
  expect(item.querySelector('[title="Season 01 / Extras / BehindTheScenes"]')?.textContent).toBe('Season 01 / … / BehindTheScenes')
})

it('种子文件入口打开原生选择，选中后移除种子才能再次选择', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const state: TorrentDownloadState = {
    filename: '',
    phase: 'idle',
    files: [],
    selected: [],
    savepath: '',
    uploaded: '',
  }
  const current = ref(state)
  const app = createApp({ render: () => h(TorrentDownload, { state: current.value, onRemove: () => current.value = state }) })
  app.mount(root)
  apps.push(app)

  const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
  const open = vi.spyOn(input, 'click')
  button(root, '选择种子文件').click()
  expect(open).toHaveBeenCalledOnce()

  current.value = { ...state, filename: '旅行.torrent' }
  await vi.waitFor(() => expect(root.textContent).toContain('旅行.torrent'))
  expect(root.querySelector('input[type="file"]')).toBeNull()
  expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('移除种子')
  root.querySelector<HTMLButtonElement>('button[aria-label="移除种子"]')?.click()
  await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).not.toBeNull())
  const reopen = vi.spyOn(root.querySelector<HTMLInputElement>('input[type="file"]')!, 'click')
  button(root, '选择种子文件').click()
  expect(reopen).toHaveBeenCalledOnce()
})

it('仅在点击后读取剪贴板，追加链接并跳过重复项', async () => {
  read.mockResolvedValue('https://example.com/a\nhttps://example.com/b\nhttps://example.com/b')
  const dialog = await mount('https://example.com/a')
  expect(read).not.toHaveBeenCalled()
  button(dialog, '追加链接').click()
  await vi.waitFor(() => {
    expect(dialog.querySelector('textarea')!.value).toBe('https://example.com/a\nhttps://example.com/b')
  })
})

it('空输入框可粘贴多种链接', async () => {
  const text = 'magnet:?xt=urn:btih:0123456789012345678901234567890123456789\nftp://example.com/a\ned2k://|file|a|1|01234567890123456789012345678901|/'
  read.mockResolvedValue(text)
  const dialog = await mount()
  button(dialog, '粘贴链接').click()
  await vi.waitFor(() => expect(dialog.querySelector('textarea')!.value).toBe(text))
})

it.each(['拒绝授权', '不支持剪贴板'])('读取失败时保留原内容并支持手动粘贴：%s', async (reason) => {
  read.mockRejectedValue(new Error('NotAllowedError'))
  if (reason === '不支持剪贴板')
    vi.stubGlobal('navigator', {})
  const dialog = await mount('https://example.com/original')
  button(dialog, '追加链接').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('无法读取剪贴板，请手动粘贴'))
  expect(dialog.querySelector('.app-cloud-download [role=alert]')).toBeNull()
  const textarea = dialog.querySelector('textarea')!
  expect(textarea.value).toBe('https://example.com/original')
  textarea.value = 'https://example.com/manual'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  expect(textarea.value).toBe('https://example.com/manual')
})

it.each([
  { text: ' \n ', message: '剪贴板中没有文本' },
  { text: '这是一段普通文字 javascript:alert(1)', message: '未识别到支持的下载链接' },
])('没有可添加链接时保留原输入：$message', async ({ text, message }) => {
  read.mockResolvedValue(text)
  const dialog = await mount('https://example.com/original')
  button(dialog, '追加链接').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain(message))
  expect(dialog.querySelector('textarea')!.value).toBe('https://example.com/original')
})

it('读取期间阻止重复点击，完成后追加到最新输入', async () => {
  let complete: (value: string) => void = () => {}
  read.mockImplementation(() => new Promise((resolve) => {
    complete = resolve
  }))
  const dialog = await mount('https://example.com/original')
  button(dialog, '追加链接').click()
  await vi.waitFor(() => expect(button(dialog, '读取中…').disabled).toBe(true))
  const textarea = dialog.querySelector('textarea')!
  textarea.value = 'https://example.com/manual'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  complete('https://example.com/new')
  await vi.waitFor(() => expect(textarea.value).toBe('https://example.com/manual\nhttps://example.com/new'))
  expect(button(dialog, '追加链接').disabled).toBe(false)
})
