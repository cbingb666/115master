// @vitest-environment jsdom
import type { Component } from 'vue'
import { createModalService, ModalHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createDestination } from '@/uploads/destination'
import { dropped } from '@/uploads/entries'
import UploadDropzone from '../UploadDropzone.vue'
import UploadPanel from '../UploadPanel.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function hosted(component: Component) {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  return createApp({ render: () => h(ModalHost, { service }, { default: () => h(component) }) })
}

it('accepts mixed files and folders through the same drop area and preserves their paths', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const loose = new File(['report'], '报告.txt')
  const nested = new File(['photo'], '照片.jpg')
  const file = (value: File) => ({ name: value.name, isFile: true, file: (resolve: (file: File) => void) => resolve(value) })
  const folder = (name: string, children: unknown[]) => ({
    name,
    isFile: false,
    createReader() {
      let pending = true
      return { readEntries(resolve: (entries: unknown[]) => void) {
        resolve(pending ? children : [])
        pending = false
      } }
    },
  })
  const receive = vi.fn(async (event: DragEvent) => dropped(event.dataTransfer!))
  app = hosted({ render: () => h(UploadDropzone, { onFiles: receive }, {
    default: () => h(UploadPanel, { tasks: [] }),
  }) })
  app.mount(host)
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: {
    types: ['Files'],
    items: [file(loose), folder('旅行', [folder('相册', [file(nested)]), folder('空目录', [])])].map(entry => ({
      kind: 'file',
      webkitGetAsEntry: () => entry,
      getAsFile: () => null,
    })),
  } })
  host.querySelector('[aria-label="文件上传拖放区域"]')!.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(receive).toHaveBeenCalledOnce()
  await expect(receive.mock.results[0].value).resolves.toEqual([
    { path: '报告.txt', file: loose, root: expect.any(String) },
    { path: '旅行', root: expect.any(String) },
    { path: '旅行/相册', root: expect.any(String) },
    { path: '旅行/相册/照片.jpg', file: nested, root: expect.any(String) },
    { path: '旅行/空目录', root: expect.any(String) },
  ])
})

it('offers a shared drop area and a file picker without asking for the upload kind', () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const select = vi.fn()
  app = hosted({ render: () => h(UploadPanel, { tasks: [], onFiles: select }) })
  app.mount(host)
  expect(host.textContent).toContain('拖入文件或文件夹')
  const buttons = Array.from(host.querySelectorAll('button'))
  expect(buttons.some(button => /上传文件夹|上传文件/.test(button.textContent!))).toBe(false)
  const picker = buttons.find(button => button.textContent?.trim() === '选择文件')
  expect(picker).toBeTruthy()
  picker!.click()
  expect(select).toHaveBeenCalledOnce()
})

it('uses the same compact destination size as offline downloads', () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = hosted({ render: () => h(UploadPanel, { tasks: [], destination: '根目录 / 工作' }) })
  app.mount(host)
  const destination = host.querySelector<HTMLButtonElement>('button[aria-label^="选择上传目录"]')!
  expect(destination.querySelector('.size-10')).not.toBeNull()
  expect(destination.querySelector('.size-14')).toBeNull()
  const name = [...destination.querySelectorAll('span')].find(item => item.textContent === '工作')!
  expect([...name.classList]).toContain('text-sm')
})

it.each(['needs-file', 'needs-permission'] as const)('offers only the appropriate action for a %s source', async (status) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const authorize = vi.fn()
  const cancel = vi.fn()
  app = hosted({ render: () => h(UploadPanel, {
    tasks: [{ id: 'photo', batch: 'trip', path: '旅行/照片.jpg', name: '照片.jpg', target: '0', size: 5, directory: false, status, sha1: 'saved', completed: 0, speed: 0 }],
    onAuthorize: authorize,
    onCancel: cancel,
  }) })
  app.mount(host)
  await nextTick()
  expect(host.textContent).not.toMatch(/选择原文件|重新拖入|等待选择|重新上传/)
  const buttons = Array.from(host.querySelectorAll('button'))
  if (status === 'needs-permission') {
    expect(host.textContent).toContain('等待授权')
    buttons.find(button => button.textContent?.trim().startsWith('继续上传'))!.click()
    expect(authorize).toHaveBeenCalledWith('trip', 'photo')
    return
  }
  expect(host.textContent).toContain('本地来源不可用')
  expect(buttons.some(button => button.textContent?.trim().startsWith('继续上传'))).toBe(false)
  buttons.find(button => button.textContent?.trim() === '放弃任务')!.click()
  expect(cancel).toHaveBeenCalledWith('photo')
})

it('uses the same current or explicitly selected directory for picking and dropping files', async () => {
  const destination = createDestination()
  destination.current.value = { cid: '42', label: '根目录 / 工作' }
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = hosted({ render: () => h(UploadDropzone, { destination: destination.value.value!.label }, {
    default: () => h(UploadPanel, { tasks: [], destination: destination.value.value!.label, customTarget: !!destination.selected.value, onFollow: () => destination.selected.value = null }),
  }) })
  app.mount(host)
  expect(host.querySelector('button[aria-label="选择上传目录，当前：工作"]')).not.toBeNull()
  destination.selected.value = { cid: '43', label: '根目录 / 归档' }
  destination.current.value = { cid: '44', label: '根目录 / 生活' }
  await nextTick()
  expect(host.querySelector('button[aria-label="选择上传目录，当前：归档"]')).not.toBeNull()
  const drag = new Event('dragenter', { bubbles: true, cancelable: true })
  Object.defineProperty(drag, 'dataTransfer', { value: { types: ['Files'] } })
  host.querySelector('[aria-label="文件上传拖放区域"]')!.dispatchEvent(drag)
  await nextTick()
  expect(host.textContent).toContain('上传到 根目录 / 归档')
  const follow = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('跟随当前目录'))
  expect(follow).toBeTruthy()
  follow!.click()
  await nextTick()
  expect(host.querySelector('button[aria-label="选择上传目录，当前：生活"]')).not.toBeNull()
  expect(host.textContent).toContain('上传到 根目录 / 生活')
})
