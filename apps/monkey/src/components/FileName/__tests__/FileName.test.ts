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
    expect(el.className).toContain('app-file-name')
    expect(el.className).toContain('overflow-hidden')
    expect(el.className).not.toContain('max-w-full')
    expect(el.textContent).toBe(name)
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('60fps.mp4')
  })

  it('所有渲染分支统一使用 app-file-name 而不内联 max-w-full，允许调用方 max-w-* 覆盖', () => {
    const cases: Array<InstanceType<typeof FileName>['$props']> = [
      { name: 'ab.mp4' },
      { name: 'hhd800.com@SSIS-001-C_4K_60fps.mp4' },
      { name: '超长目录名用来测试窄容器尾截断', directory: true, truncate: 'end' },
      { name: '[SubGroup][Frieren][S01E01].mkv', lines: 0 },
      { name: 'x@ABP-178_tag_60fps.mp4', lines: 2 },
      { name: 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv', matchRange: { start: 20, end: 26 } },
    ]
    for (const props of cases) {
      const el = mountFileName({ ...props, class: 'max-w-28' } as InstanceType<typeof FileName>['$props'])
      expect(el.classList.contains('app-file-name')).toBe(true)
      expect(el.classList.contains('max-w-28')).toBe(true)
      expect(el.classList.contains('max-w-full')).toBe(false)
    }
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

  it('lines=0 时进行全量语义折行、使用 block 布局且不加 line-clamp', () => {
    const name = '[SubGroup][Frieren][S01E01].mkv'
    const el = mountFileName({ name, lines: 0 })

    expect(el.className).toContain('app-file-name')
    expect(el.className).toContain('app-file-name-wrap')
    expect(el.classList.contains('block')).toBe(true)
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

  it('单行中段 matchRange 保持 mark 高亮和尾部完整且总上限不超过容器宽度', () => {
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

    const matchSpan = el.querySelector('mark')?.parentElement
    const tailBdi = el.querySelector('bdi.app-file-name-tail')
    expect(el.textContent).toBe(name)
    expect(el.classList.contains('overflow-hidden')).toBe(true)
    expect(el.querySelector('mark')?.textContent).toBe('BluRay')
    expect(matchSpan?.classList.contains('shrink-0')).toBe(true)
    expect(matchSpan?.classList.contains('max-w-[55%]')).toBe(true)
    expect(tailBdi?.textContent).toBe('GROUP.mkv')
    expect(tailBdi?.classList.contains('max-w-[45%]')).toBe(true)
  })
})
