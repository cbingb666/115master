// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import FilePathSummary from '../FilePathSummary'

const apps: ReturnType<typeof createApp>[] = []

function mountSummary(props: InstanceType<typeof FilePathSummary>['$props']) {
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    setup: () => () => h(FilePathSummary, props),
  })
  apps.push(app)
  app.mount(container)
  return container.firstElementChild as HTMLElement | null
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

describe('filePathSummary', () => {
  it('空段数组不渲染节点，并自动过滤空白段', () => {
    expect(mountSummary({ segments: [] })).toBeNull()
    expect(mountSummary({ segments: ['', '   '] })).toBeNull()
  })

  it('单段路径直接委托给 FileName 目录模式', () => {
    const el = mountSummary({ segments: ['全部文件'] })!
    expect(el.textContent).toBe('全部文件')
    expect(el.getAttribute('title')).toBe('全部文件')
    expect(el.getAttribute('aria-label')).toBe('全部文件')
  })

  it('两段路径首段末尾截断，末段保留目录首尾省略', () => {
    const el = mountSummary({ segments: ['全部文件', '2026年度春季归档目录'] })!
    expect(el.textContent).toBe('全部文件 / 2026年度春季归档目录')
    expect(el.getAttribute('title')).toBe('全部文件 / 2026年度春季归档目录')
    expect(el.getAttribute('aria-label')).toBe('全部文件 / 2026年度春季归档目录')
    expect(el.querySelectorAll('[title]')).toHaveLength(0)
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('档目录')
  })

  it('三段及以上路径折叠中间段为单一省略号，保留首段与直接父目录且完整路径留在 title', () => {
    const el = mountSummary({
      segments: ['全部文件', '影视', '2026', '科幻', '导演剪辑版归档'],
    })!
    expect(el.textContent).toBe('全部文件 / … / 导演剪辑版归档')
    expect(el.getAttribute('title')).toBe('全部文件 / 影视 / 2026 / 科幻 / 导演剪辑版归档')
    expect(el.getAttribute('aria-label')).toBe('全部文件 / 影视 / 2026 / 科幻 / 导演剪辑版归档')
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('版归档')
  })

  it('title 为 false 时不渲染原生 title', () => {
    const el = mountSummary({ segments: ['全部文件', '资料', '文档'], title: false })!
    expect(el.hasAttribute('title')).toBe(false)
    expect(el.getAttribute('aria-label')).toBe('全部文件 / 资料 / 文档')
  })
})
