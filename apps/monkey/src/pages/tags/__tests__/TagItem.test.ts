// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import TagItem from '../TagItem'

const apps: ReturnType<typeof createApp>[] = []

function mountItem(options: {
  selected?: boolean
  selectMode?: boolean
  onToggle?: (selected: boolean) => void
  onClick?: (e: MouseEvent) => void
} = {}) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    render: () => h(TagItem, {
      tag: { id: '1', name: '电影', color: '#FF4B30', sort: 0 },
      selected: options.selected,
      selectMode: options.selectMode,
      onToggle: options.onToggle ?? vi.fn(),
      onClick: options.onClick,
      onMore: vi.fn(),
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('tagItem', () => {
  it('普通模式的选择框不进入 Tab 顺序', () => {
    const root = mountItem()
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.tabIndex).toBe(-1)
  })

  it('多选模式的选择框可以键盘聚焦', () => {
    const root = mountItem({ selectMode: true })
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.tabIndex).toBe(0)
  })

  it('在根元素建立层叠隔离边界，防止选择框越出压住框选框', () => {
    const root = mountItem({ selectMode: true })
    const item = root.querySelector<HTMLElement>('li')!

    expect(item.classList.contains('isolate')).toBe(true)
  })
})
