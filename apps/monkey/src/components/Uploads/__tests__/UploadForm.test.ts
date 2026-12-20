// @vitest-environment jsdom
import type { UploadDraftItem } from '@/uploads/entries'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import UploadForm from '../UploadForm'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function makeItems(count: number, start = 1): UploadDraftItem[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = start + idx
    const name = `file-${String(n).padStart(4, '0')}.txt`
    return {
      id: `item-${n}`,
      name,
      directory: false,
      entries: [{ path: name, file: new File(['sample'], name) }],
    }
  })
}

it('virtualizes large pending upload lists while preserving accessible list semantics and count', async () => {
  const items = shallowRef<UploadDraftItem[]>(makeItems(500))
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({
    render: () => h(UploadForm, { items: items.value, destination: '全部文件 / 工作' }),
  })
  app.mount(host)
  await nextTick()

  const list = host.querySelector<HTMLUListElement>('ul[aria-label="待上传内容"]')
  expect(list).not.toBeNull()
  expect(host.textContent).toContain('共 500 项')
  const rendered500 = list!.querySelectorAll(':scope > li')
  expect(rendered500.length).toBeGreaterThan(0)
  expect(rendered500.length).toBeLessThan(20)
  const height500 = Number.parseFloat(list!.style.height)
  expect(height500).toBeGreaterThan(20_000)

  items.value = [...items.value, ...makeItems(500, 501)]
  await nextTick()

  expect(host.textContent).toContain('共 1000 项')
  const rendered1000 = list!.querySelectorAll(':scope > li')
  expect(rendered1000.length).toBeGreaterThan(0)
  expect(rendered1000.length).toBeLessThan(20)
  expect(Number.parseFloat(list!.style.height)).toBeGreaterThan(height500 * 1.9)
})

it('supports removing individual items, folder badges, emptying, and re-adding items', async () => {
  const folderItem: UploadDraftItem = {
    id: 'folder-1',
    name: '旅行相册',
    directory: true,
    entries: [
      { path: '旅行相册', root: 'trip' },
      { path: '旅行相册/a.jpg', file: new File(['a'], 'a.jpg'), root: 'trip' },
    ],
  }
  const items = shallowRef<UploadDraftItem[]>([folderItem, ...makeItems(3)])
  const onRemove = vi.fn((id: string) => {
    items.value = items.value.filter(item => item.id !== id)
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({
    render: () => h(UploadForm, { items: items.value, destination: '全部文件', onRemove }),
  })
  app.mount(host)
  await nextTick()

  expect(host.textContent).toContain('共 4 项')
  expect(host.textContent).toContain('旅行相册')
  expect(host.querySelectorAll('ul[aria-label="待上传内容"] > li')).toHaveLength(4)

  host.querySelector<HTMLButtonElement>('button[aria-label="移除 file-0001.txt"]')!.click()
  await nextTick()
  expect(onRemove).toHaveBeenCalledExactlyOnceWith('item-1')
  expect(host.textContent).toContain('共 3 项')
  expect(host.textContent).not.toContain('file-0001.txt')

  items.value = []
  await nextTick()
  expect(host.querySelector('ul[aria-label="待上传内容"]')).toBeNull()

  items.value = makeItems(600)
  await nextTick()
  expect(host.textContent).toContain('共 600 项')
  const reRendered = host.querySelectorAll('ul[aria-label="待上传内容"] > li')
  expect(reRendered.length).toBeGreaterThan(0)
  expect(reRendered.length).toBeLessThan(20)
})
