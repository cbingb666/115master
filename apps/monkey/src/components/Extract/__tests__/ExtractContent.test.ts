// @vitest-environment jsdom
import type { Drive115 } from '@115master/drive115'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import ExtractActions from '../ExtractActions.vue'
import ExtractContent from '../ExtractContent.vue'

import { viewport } from './viewport'

let restore: () => void
beforeEach(() => {
  restore = viewport()
})

let app: ReturnType<typeof createApp> | undefined

async function mount(extraction: ReturnType<typeof createExtraction>) {
  const host = document.createElement('div')
  document.body.append(host)
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (cause) => { throw cause },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service: modal }, () => [h(ExtractContent, {
      name: '资料.zip',
      state: extraction.state,
      onToggle: extraction.toggle,
      onNavigate: extraction.browse,
      onQuick: () => extraction.save('20'),
    }), h(ExtractActions, { state: extraction.state, onSave: () => extraction.save('20'), onClose: extraction.close })])),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('[role="listitem"]')).not.toBeNull())
  return host
}

afterEach(() => {
  app?.unmount()
  document.body.innerHTML = ''
  restore()
})

it('默认不选择，按钮在全部解压和解压所选之间切换', async () => {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: {
      list: [
        { file_name: '文档', file_category: 0, size: 0, time: '' },
        { file_name: '图片', file_category: 0, size: 0, time: '' },
      ],
      has_file: 'false',
      next_marker: '',
    } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  await extraction.start()
  const host = await mount(extraction)
  expect(host.querySelector('button[aria-label="查看路径，当前：资料.zip"]')).not.toBeNull()
  const save = host.querySelector<HTMLButtonElement>('button[aria-label="全部解压"]')!
  expect(save).not.toBeNull()
  expect(save.disabled).toBe(false)
  expect(host.querySelector('input[type="checkbox"]')).toBeNull()
  const folder = host.querySelector<HTMLAnchorElement>('a[aria-label="打开文件夹 文档"]')!
  folder.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))
  await nextTick()
  expect(save.textContent).toContain('解压到…')
  host.querySelector<HTMLButtonElement>('button[aria-label="退出多选"]')!.click()
  await nextTick()
  expect(save.textContent).toContain('全部解压')
  folder.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))
  await nextTick()
  save.click()
  await vi.waitFor(() => expect(host.textContent).toContain('已保存到网盘'))
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '20', extract_dir: ['文档'], extract_file: [] }))
  extraction.close()
})

it('像 Drive 一样打开目录、返回上级，并在多选时切换选择而不导航', async () => {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn()
      .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '文档', size: 0, time: '' }], has_file: 'false', next_marker: '' } })
      .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 1, file_name: '说明.txt', size: 10, time: '' }], has_file: 'false', next_marker: '' } })
      .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '文档', size: 0, time: '' }], has_file: 'false', next_marker: '' } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  await extraction.start()
  const host = await mount(extraction)
  await nextTick()
  const scroll = host.querySelector<HTMLElement>('[aria-label="压缩包文件浏览"]')!
  scroll.scrollTop = 300
  host.querySelector<HTMLAnchorElement>('a[aria-label="打开文件夹 文档"]')!.click()
  await vi.waitFor(() => expect(host.textContent).toContain('说明.txt'))
  expect(scroll.scrollTop).toBe(0)
  await nextTick()
  expect(host.querySelector('button[aria-label="查看路径，当前：文档"]')).not.toBeNull()
  host.querySelector<HTMLButtonElement>('button[aria-label="返回上级目录"]')!.click()
  await vi.waitFor(() => expect(host.querySelector('a[aria-label="打开文件夹 文档"]')).not.toBeNull())
  const folder = host.querySelector<HTMLAnchorElement>('a[aria-label="打开文件夹 文档"]')!
  folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }))
  await nextTick()
  expect(host.querySelector('input[aria-label="选择 文档"]')).not.toBeNull()
  folder.click()
  await nextTick()
  expect(host.querySelector('button[aria-label="查看路径，当前：资料.zip"]')).not.toBeNull()
  expect(host.textContent).not.toContain('说明.txt')
  const background = vi.fn()
  document.addEventListener('keydown', background)
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  folder.dispatchEvent(escape)
  document.removeEventListener('keydown', background)
  expect(escape.defaultPrevented).toBe(false)
  expect(background).not.toHaveBeenCalled()
  extraction.close()
})

it('多选时通过文件夹入口浏览，进入后清空当前选择', async () => {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn()
      .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '文档', size: 0, time: '' }], has_file: 'false', next_marker: '' } })
      .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 1, file_name: '说明.txt', size: 10, time: '' }], has_file: 'false', next_marker: '' } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  await extraction.start()
  const host = await mount(extraction)
  host.querySelector<HTMLButtonElement>('button[aria-label="全选已加载项"]')!.click()
  await nextTick()
  const enter = host.querySelector<HTMLButtonElement>('button[aria-label="进入文件夹 文档"]')
  expect(enter).not.toBeNull()
  enter!.click()
  await vi.waitFor(() => expect(host.textContent).toContain('说明.txt'))
  expect(host.querySelector('input[aria-label="选择 说明.txt"]')).toBeNull()
  expect(host.querySelector('button[aria-label="查看路径，当前：文档"]')).not.toBeNull()
  extraction.close()
})

it.each(['list', 'card'])('在 %s 布局中从文件名和图标起拖时不会启用浏览器原生拖动', async (view) => {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: {
      list: [{ file_name: '说明.txt', file_category: 1, size: 10, time: '' }],
      has_file: 'false',
      next_marker: '',
    } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  await extraction.start()
  const host = await mount(extraction)
  if (view === 'card') {
    host.querySelector<HTMLButtonElement>('button[aria-label="切换布局，当前列表"]')!.click()
    await nextTick()
  }
  const file = host.querySelector<HTMLAnchorElement>('a[aria-label="选择文件 说明.txt"]')!
  expect(file.draggable).toBe(false)
  expect(file.querySelector('img')).not.toBeNull()
  expect(file.querySelector('img')!.draggable).toBe(false)
  file.click()
  await nextTick()
  expect(host.querySelector<HTMLInputElement>('input[aria-label="选择 说明.txt"]')!.checked).toBe(true)
  extraction.close()
})
