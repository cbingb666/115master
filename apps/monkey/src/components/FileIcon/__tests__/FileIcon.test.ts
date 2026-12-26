// @vitest-environment jsdom
import type { FileBrowserRuntime } from '@/components/FileBroswer/runtime'
import { addIcon } from '@iconify/vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide } from 'vue'
import CloudDownloadDestinationCard from '@/components/CloudDownload/CloudDownloadDestinationCard'
import { fileBrowserRuntimeKey } from '@/components/FileBroswer/runtime'
import FileDragPreview from '@/components/FileDnd/FileDragPreview'
import FileIcon from '../FileIcon'

const apps: ReturnType<typeof createApp>[] = []

function mount(render: Parameters<typeof createApp>[0]) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(render)
  app.mount(root)
  apps.push(app)
  return root
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

it('115 图标加载失败时显示文档图标', async () => {
  addIcon('ion:document-text-outline', { body: '<path d="M0 0h16v16H0z"/>' })
  const onMouseDown = vi.fn()
  const root = mount(() => h(FileIcon, {
    data: { fc: 1, iv: 0, ico: 'pdf' },
    onMouseDown,
  }))

  const image = root.querySelector('img')!
  expect(image.src).toContain('/document/pdf.svg')
  expect(image.draggable).toBe(false)
  image.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  expect(onMouseDown).toHaveBeenCalledOnce()
  image.dispatchEvent(new Event('error'))
  await nextTick()
  const fallback = root.querySelector('svg')!
  expect(fallback).not.toBeNull()
})

it('拖拽首帧显示首项文件夹图标和文件总数', () => {
  const items = [{ fc: 0 }, { fc: 1, iv: 1 }, { fc: 1, ico: 'png' }]
  const root = mount(() => h(FileDragPreview, { items }))

  expect(root.querySelector('svg.size-8')).not.toBeNull()
  expect(root.textContent?.trim()).toBe('3')
})

it('离线保存位置头像占 40，失败后居中显示 24 的目录图标', async () => {
  const root = mount(() => h(CloudDownloadDestinationCard, {
    path: [{ cid: '1', name: '示例目录' }],
    avatar: 'blob:avatar',
    onSelectDirectory: vi.fn(),
  }))

  const image = root.querySelector('img')!
  expect(image.closest('.size-10')).not.toBeNull()
  image.dispatchEvent(new Event('error'))
  await vi.waitFor(() => expect(root.querySelector('.size-10 svg.size-6')).not.toBeNull())
})

it('解压列表的 115 图片加载失败后仍在原图标位置显示文档图标', async () => {
  addIcon('ion:document-text-outline', { body: '<path d="M0 0h16v16H0z"/>' })
  const root = mount(() => h(FileIcon, {
    data: { fc: 1, n: 'readme.txt' },
    context: 'extract',
  }))

  const icon = root.querySelector('[data-ui-image]')!
  const image = icon.querySelector('img')!
  expect(image.src).toContain('/document/txt.svg')
  image.dispatchEvent(new Event('error'))
  await nextTick()

  expect(icon.querySelector('img')).toBeNull()
  expect(icon.querySelector('svg')).not.toBeNull()
})

it('站外长廊回退使用 115 图片填满封面区域', () => {
  const root = mount({
    setup() {
      provide(fileBrowserRuntimeKey, { offsite: true } as FileBrowserRuntime)
      return () => h(FileIcon, { data: { fc: 1, iv: 1, vdi: 5 }, context: 'gallery' })
    },
  })

  const image = root.querySelector<HTMLImageElement>('img')
  expect(image?.src).toContain('/video_quality/4k.svg')
  expect(image?.closest('.h-full.w-full')).not.toBeNull()
  expect(root.querySelector('[data-file-kind]')).toBeNull()
  expect(root.querySelector('.cursor-grab')).toBeNull()
})
