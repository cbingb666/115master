// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import FileName from '../index'

const apps: ReturnType<typeof createApp>[] = []

function mountFileName(props: InstanceType<typeof FileName>['$props'], slots?: Record<string, (...args: any[]) => any>) {
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    setup: () => () => h(FileName, props, slots),
  })
  apps.push(app)
  app.mount(container)
  return container.firstElementChild as HTMLElement
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

describe('fileName component', () => {
  it('默认单行中间省略使用 bdi 包裹尾部并保留完整 textContent', () => {
    const name = 'hhd800.com@SSIS-001-C_4K_60fps.mp4'
    const el = mountFileName({ name })

    expect(el.getAttribute('dir')).toBe('auto')
    expect(el.getAttribute('title')).toBe(name)
    expect(el.getAttribute('aria-label')).toBe(name)
    expect(el.textContent).toBe(name)
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('60fps.mp4')
  })

  it('title 为 false 时不渲染原生 title 属性', () => {
    const el = mountFileName({ name: 'demo.mp4', title: false })
    expect(el.hasAttribute('title')).toBe(false)
    expect(el.getAttribute('aria-label')).toBe('demo.mp4')
  })

  it('truncate="end" 时使用单行尾截断不拆分尾部', () => {
    const name = '超长目录名用来测试窄容器尾截断'
    const el = mountFileName({ name, directory: true, truncate: 'end' })

    expect(el.className).toContain('truncate')
    expect(el.querySelector('bdi.app-file-name-tail')).toBeNull()
    expect(el.textContent).toBe(name)
  })

  it('lines=0 时进行全量语义折行且不加 line-clamp', () => {
    const name = '[SubGroup][Frieren][S01E01].mkv'
    const el = mountFileName({ name, lines: 0 })

    expect(el.className).toContain('app-file-name-wrap')
    expect(el.className).not.toContain('line-clamp-')
    expect(el.querySelectorAll('wbr').length).toBeGreaterThanOrEqual(2)
    expect(el.querySelector('.app-file-name-join')).not.toBeNull()
    expect(el.textContent).toBe(name)
  })

  it('lines=2 时应用 line-clamp-2 且不使用 inline-block ending', () => {
    const name = 'x@ABP-178_tag_60fps.mp4'
    const el = mountFileName({ name, lines: 2 })

    expect(el.className).toContain('line-clamp-2')
    expect(el.querySelector('.inline-block')).toBeNull()
    expect(el.textContent).toBe(name)
  })

  it('单行中段 matchRange 保持 mark 高亮可见且 textContent 完整无损', () => {
    const name = 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv'
    const start = name.indexOf('BluRay')
    const end = start + 'BluRay'.length

    const el = mountFileName(
      { name, matchRange: { start, end } },
      {
        default: (part: { text: string, start: number, end: number }) => {
          if (part.start <= start && part.end >= end) {
            return [
              part.text.slice(0, start - part.start),
              h('mark', part.text.slice(start - part.start, end - part.start)),
              part.text.slice(end - part.start),
            ]
          }
          return part.text
        },
      },
    )

    expect(el.textContent).toBe(name)
    expect(el.querySelector('mark')?.textContent).toBe('BluRay')
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('GROUP.mkv')
  })
})
