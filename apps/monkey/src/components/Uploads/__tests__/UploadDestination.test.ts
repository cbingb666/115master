// @vitest-environment jsdom
import type { Component } from 'vue'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createDestination } from '@/uploads/destination'
import { createUploadDraftItems, dropped } from '@/uploads/entries'
import UploadDropzone from '../UploadDropzone'
import UploadForm from '../UploadForm'
import UploadPanel from '../UploadPanel'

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
  return createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(component) })) })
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
    default: () => h(UploadForm),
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
  app = hosted({ render: () => h(UploadForm, { onFiles: select }) })
  app.mount(host)
  expect(host.textContent).toContain('拖入文件或文件夹')
  const buttons = Array.from(host.querySelectorAll('button'))
  expect(buttons.some(button => /上传文件夹|上传文件/.test(button.textContent!))).toBe(false)
  const picker = buttons.find(button => button.textContent?.trim() === '选择文件')
  expect(picker).toBeTruthy()
  picker!.click()
  expect(select).toHaveBeenCalledOnce()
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
    expect(host.textContent).toContain('等待访问授权')
    buttons.find(button => button.textContent?.trim() === '继续')!.click()
    expect(authorize).toHaveBeenCalledWith('trip', 'photo')
    return
  }
  expect(host.textContent).toContain('本地文件不可用')
  expect(buttons.some(button => button.textContent?.trim() === '继续')).toBe(false)
  host.querySelector<HTMLButtonElement>('[aria-label="更多操作：照片.jpg"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')?.textContent?.trim()).toBe('取消'))
  document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  expect(cancel).toHaveBeenCalledWith('photo')
})

it('keeps the selected upload directory within the form until resetting to the current directory', async () => {
  const destination = createDestination()
  destination.current.value = { cid: '42', label: '全部文件 / 工作' }
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = hosted({
    render: () => h(UploadForm, {
      destination: destination.value.value?.label ?? null,
      canResetTarget: destination.canFollowCurrent.value,
      onFollow: destination.reset,
    }),
  })
  app.mount(host)
  expect(host.querySelector('button[aria-label="选择上传目录，当前：工作"]')).not.toBeNull()
  expect(host.textContent).not.toContain('恢复当前目录')
  expect(host.textContent).not.toContain('跟随当前目录')

  // Selecting the current directory itself does not create a custom override
  destination.choose({ cid: '42', label: '全部文件 / 工作' })
  await nextTick()
  expect(destination.selected.value).toBeNull()
  expect(destination.canFollowCurrent.value).toBe(false)
  expect(host.textContent).not.toContain('恢复当前目录')

  destination.choose({ cid: '43', label: '全部文件 / 归档' })
  destination.current.value = { cid: '44', label: '全部文件 / 生活' }
  await nextTick()
  expect(host.querySelector('button[aria-label="选择上传目录，当前：归档"]')).not.toBeNull()
  const reset = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('恢复当前目录'))
  expect(reset).toBeTruthy()
  reset!.click()
  await nextTick()
  expect(host.querySelector('button[aria-label="选择上传目录，当前：生活"]')).not.toBeNull()
  expect(host.textContent).not.toContain('恢复当前目录')
})

it('does not offer resetting to the current directory when no current directory exists', async () => {
  const destination = createDestination()
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = hosted({
    render: () => h(UploadForm, {
      destination: destination.value.value?.label ?? null,
      canResetTarget: destination.canFollowCurrent.value,
      onFollow: destination.reset,
    }),
  })
  app.mount(host)
  expect(host.querySelector('button[aria-label="选择上传目录，尚未选择"]')).not.toBeNull()
  expect(host.textContent).toContain('请选择上传目录')

  destination.choose({ cid: '43', label: '全部文件 / 归档' })
  await nextTick()
  expect(host.querySelector('button[aria-label="选择上传目录，当前：归档"]')).not.toBeNull()
  expect(destination.canFollowCurrent.value).toBe(false)
  expect(host.textContent).not.toContain('恢复当前目录')
})

it('places the destination picker ahead of the file list and shows target path or detail on the dropzone overlay', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = hosted({
    render: () => h(UploadDropzone, {
      prompt: '松开上传到「文档与其他」',
      path: ['全部文件', '文档与其他'],
      detail: '确认路径',
    }, {
      default: () => h(UploadForm, {
        destination: '全部文件 / 文档与其他',
        items: createUploadDraftItems([
          { path: '照片-01.jpg', file: new File(['1'], '照片-01.jpg') },
          { path: '照片-02.jpg', file: new File(['2'], '照片-02.jpg') },
          { path: '照片-03.jpg', file: new File(['3'], '照片-03.jpg') },
        ]),
      }),
    }),
  })
  app.mount(host)

  const targetGroup = host.querySelector('[aria-label="上传位置"]')!
  const entriesSection = host.querySelector('[aria-label="上传内容"]')!
  expect(targetGroup.compareDocumentPosition(entriesSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  const region = host.querySelector('[aria-label="文件上传拖放区域"]')!
  const dragEnter = new Event('dragenter', { bubbles: true, cancelable: true })
  Object.defineProperty(dragEnter, 'dataTransfer', { value: { types: ['Files'] } })
  region.dispatchEvent(dragEnter)
  await nextTick()

  const status = host.querySelector('[role="status"]')
  expect(status?.textContent).toContain('松开上传到「文档与其他」')
  expect(status?.textContent).toContain('全部文件 / 文档与其他')
  expect(status?.textContent).toContain('确认路径')

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBeNull()
})
