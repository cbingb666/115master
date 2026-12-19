// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { ActionMenu, createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue'
import ActionBar from '@/components/ActionBar/ActionBar'
import { useDownloadAction } from '@/hooks/useDriveAction/useDownloadAction'
import { useDrivePageActions } from '../useDrivePageActions'

const boundary = vi.hoisted(() => ({
  resolve: vi.fn(),
  send: vi.fn(),
}))

vi.mock('$', () => ({ GM_openInTab: boundary.send }))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: boundary.resolve } },
}))

const apps: ReturnType<typeof createApp>[] = []

function file(fid = '1', n = '电影.mp4'): Share.Entity.FileItem {
  return { fc: 1, fid, n, pc: `pick-${fid}` } as Share.Entity.FileItem
}

function mount(items: Share.Entity.FilesItem[]) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const store = reactive({
    nav: { cid: '10' },
    selection: { values: items },
    beginRefresh: vi.fn(() => vi.fn()),
  })
  const content = defineComponent({
    setup() {
      const menu = ref(false)
      const actions = useDrivePageActions(
        store as unknown as Parameters<typeof useDrivePageActions>[0],
        useDownloadAction() as Parameters<typeof useDrivePageActions>[1],
        { has: () => false },
      )
      return () => h('div', [
        h('button', { onClick: () => menu.value = true }, '文件菜单'),
        h(ActionMenu, {
          'aria-label': '文件操作',
          'groups': actions.groups,
          'open': menu.value,
          'position': { x: 0, y: 0 },
          'onUpdate:open': value => menu.value = value,
        }),
        h(ActionBar, { groups: actions.groups }),
        h('output', `已选 ${store.selection.values.length} 项`),
      ])
    },
  })
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, { default: () => h(content) }),
    }),
  })
  app.mount(root)
  apps.push(app)
  return { root, service, store }
}

function button(name: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name)
  expect(found, `按钮：${name}`).toBeDefined()
  return found!
}

beforeEach(() => {
  vi.clearAllMocks()
  boundary.resolve.mockResolvedValue({ url: { url: 'https://download.example/film.mp4' } })
  boundary.send.mockReturnValue({ close: vi.fn() })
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
  document.body.innerHTML = ''
})

describe('网盘文件下载', () => {
  it('从操作栏将单文件交给浏览器，保留列表与选择', async () => {
    const { root, store } = mount([file()])

    expect([...root.querySelectorAll('button[aria-label]')].map(button => button.getAttribute('aria-label'))).toEqual([
      '置顶',
      '收藏',
      '打标签',
      '移动',
      '重命名',
      '下载',
      '文件信息',
      '删除',
    ])
    button('下载').click()

    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledWith(
      'https://download.example/film.mp4',
      expect.objectContaining({ active: false }),
    ))
    expect(boundary.resolve).toHaveBeenCalledWith('pick-1')
    await vi.waitFor(() => expect(document.body.textContent).toContain('已交给浏览器'))
    expect(root.textContent).toContain('已选 1 项')
    expect(store.beginRefresh).not.toHaveBeenCalled()
  })

  it('从文件菜单批量下载，单项失败后继续处理其余文件，重试只下载失败项', async () => {
    boundary.resolve
      .mockResolvedValueOnce({ url: { url: 'https://download.example/film.mp4' } })
      .mockRejectedValueOnce(new Error('网络暂时不可用'))
      .mockResolvedValueOnce({ url: { url: 'https://download.example/cover.jpg' } })
    mount([file(), file('2', '字幕.srt'), file('3', '封面.jpg')])

    button('文件菜单').click()
    await vi.waitFor(() => {
      const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      expect(items.map(item => item.textContent?.trim())).toEqual([
        '置顶',
        '收藏',
        '打标签',
        '移动',
        '下载',
        '删除',
      ])
      const item = items
        .find(item => item.textContent?.trim() === '下载')
      expect(item).toBeDefined()
      item!.click()
    })

    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(2))
    expect(document.body.textContent).toContain('网络暂时不可用')
    boundary.resolve.mockResolvedValueOnce({ url: { url: 'https://download.example/subtitle.srt' } })

    button('重试下载 字幕.srt').click()

    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(3))
    expect(boundary.resolve.mock.calls).toEqual([['pick-1'], ['pick-2'], ['pick-3'], ['pick-2']])
    expect(boundary.send.mock.calls.map(call => call[0])).toEqual([
      'https://download.example/film.mp4',
      'https://download.example/cover.jpg',
      'https://download.example/subtitle.srt',
    ])
    await vi.waitFor(() => expect(document.body.textContent).not.toContain('网络暂时不可用'))
  })

  it('混选时跳过文件夹并去重，只有文件夹或没有选择时不提供下载', async () => {
    const folder = { fc: 0, cid: '20', n: '文件夹' } as Share.Entity.FolderItem
    const { store } = mount([folder, file(), file()])
    button('下载').click()

    await vi.waitFor(() => expect(document.body.textContent).toContain('已跳过 1 个文件夹'))
    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(1))
    button('关闭').click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())

    store.selection.values = [folder]
    await vi.waitFor(() => expect(document.querySelector('button[aria-label="下载"]')).toBeNull())
    store.selection.values = []
    await vi.waitFor(() => expect(document.querySelector('button[aria-label="下载"]')).toBeNull())
  })

  it.each(['', 'javascript:alert(1)', 'data:text/html,example', '/relative-path'])(
    '下载链接无效时显示失败，不交给浏览器：%s',
    async (url) => {
      boundary.resolve.mockResolvedValue({ url: { url } })
      mount([file()])
      button('下载').click()

      await vi.waitFor(() => expect(document.body.textContent).toContain('下载链接无效'))
      expect(boundary.send).not.toHaveBeenCalled()
      expect(button('重试下载 电影.mp4')).toBeDefined()
    },
  )

  it('连续点击只创建一批，关闭窗口后不再发起等待中的下载', async () => {
    let complete!: (value: { url: { url: string } }) => void
    const pending = new Promise<{ url: { url: string } }>((resolve) => {
      complete = resolve
    })
    boundary.resolve.mockReturnValueOnce(pending)
    mount([file(), file('2', '字幕.srt')])
    const trigger = button('下载')
    trigger.click()
    trigger.click()
    await vi.waitFor(() => expect(boundary.resolve).toHaveBeenCalledTimes(1))

    button('关闭').click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
    complete({ url: { url: 'https://download.example/film.mp4' } })
    await pending
    await nextTick()

    expect(boundary.send).not.toHaveBeenCalled()
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
    expect(document.querySelector('dialog[open]')).toBeNull()

    trigger.click()
    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(2))
  })

  it.each([
    [Core.Drive115ErrorCode.CaptchaRequired, '请完成安全验证后重试'],
    [Core.Drive115ErrorCode.SessionExpired, '请重新登录后重试'],
  ])('认证异常 %s 暂停批量任务，恢复后仅重试未完成项', async (code, message) => {
    const { service } = mount([file(), file('2', '字幕.srt'), file('3', '封面.jpg')])
    boundary.resolve
      .mockResolvedValueOnce({ url: { url: 'https://download.example/film.mp4' } })
      .mockImplementationOnce(async () => {
        void service.alert({ title: '账户验证', content: '模拟 API 触发的账户验证' })
        throw new Core.Drive115Error('需要验证账户', code)
      })
    button('下载').click()

    await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('账户验证'))
    button('确认').click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain(message))
    expect(boundary.resolve.mock.calls).toEqual([['pick-1'], ['pick-2']])
    expect(boundary.send).toHaveBeenCalledTimes(1)

    button('重试未完成项').click()

    await vi.waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(3))
    expect(boundary.resolve.mock.calls).toEqual([['pick-1'], ['pick-2'], ['pick-2'], ['pick-3']])
  })

  it('缺少文件提取码时提示刷新文件列表，不请求下载', async () => {
    mount([{ ...file(), pc: '' }])
    button('下载').click()

    await vi.waitFor(() => expect(document.body.textContent).toContain('缺少文件提取码，请刷新文件列表后重试'))
    expect(boundary.resolve).not.toHaveBeenCalled()
    expect(boundary.send).not.toHaveBeenCalled()
  })
})
