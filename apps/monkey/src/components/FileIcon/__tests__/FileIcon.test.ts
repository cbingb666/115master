// @vitest-environment jsdom
import type { FileBrowserRuntime } from '@/components/FileBroswer/runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, provide } from 'vue'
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

it('列表使用本地 SVG，保留鼠标按下事件', () => {
  const onMouseDown = vi.fn()
  const root = mount(() => h(FileIcon, {
    data: { fc: 1, ico: 'pdf' },
    onMouseDown,
  }))
  const icon = root.querySelector('[data-file-kind="document"] svg')!

  expect(icon).not.toBeNull()
  expect(root.querySelector('img')).toBeNull()
  icon.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  expect(onMouseDown).toHaveBeenCalledOnce()
})

it('拖拽首帧显示首项文件夹图标和文件总数', () => {
  const items = [{ fc: 0 }, { fc: 1, iv: 1 }, { fc: 1, ico: 'png' }]
  const root = mount(() => h(FileDragPreview, { items }))

  expect(root.querySelector('[data-file-kind="folder"].size-8 svg')).not.toBeNull()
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
  await vi.waitFor(() => expect(root.querySelector('.size-10 [data-file-kind="folder"].size-6 svg')).not.toBeNull())
})

it('解压中的未知文件使用本地通用图标', () => {
  const root = mount(() => h(FileIcon, {
    data: { fc: 1, n: 'backup.qqq' },
    context: 'extract',
  }))

  expect(root.querySelector('[data-file-kind="unknown"] svg')).not.toBeNull()
  expect(root.querySelector('img')).toBeNull()
})

it('站外长廊渲染本地 SVG，每个实例的渐变引用独立', () => {
  const root = mount({
    setup() {
      provide(fileBrowserRuntimeKey, { offsite: true } as FileBrowserRuntime)
      const data = { fc: 1, iv: 1, vdi: 5 }
      return () => [h(FileIcon, { data, context: 'gallery' }), h(FileIcon, { data, context: 'gallery' })]
    },
  })

  const icons = [...root.querySelectorAll('[data-file-kind="video"] svg')]
  const ids = icons.map(svg => svg.querySelector('linearGradient')?.id)
  expect(root.querySelectorAll('[data-file-kind].size-full')).toHaveLength(2)
  expect(root.querySelector('.gallery-video-icon')).toBeNull()
  expect(icons).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)
  icons.forEach((svg, index) => expect(svg.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${ids[index]})`))
  expect(root.querySelector('img')).toBeNull()
})
