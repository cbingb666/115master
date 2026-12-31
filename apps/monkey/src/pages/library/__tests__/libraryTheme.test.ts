// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../library.css', import.meta.url), 'utf8')

function block(start: string, end: string): string {
  const from = css.indexOf(start)
  const to = css.indexOf(end, from)
  expect(from, `缺少 ${start}`).toBeGreaterThanOrEqual(0)
  expect(to, `缺少 ${end}`).toBeGreaterThan(from)
  return css.slice(from, to)
}

describe('library theme styles', () => {
  it('影库跟随全局主题，收起侧栏不会改变配色或隐藏任务入口', () => {
    expect(css).not.toContain('app-immersive')
    expect(css).not.toContain('app-library-immersive')
    const page = block('.lib-page {', '[data-theme=\'dark\'] .lib-page {')
    expect(page).not.toMatch(/color-scheme\s*:\s*dark/)
    expect(page).not.toContain('#0b0d14')
    expect(page).toContain('--lib-paper: #fafafc')
    expect(page).toContain('--lib-ink: #18191e')
    expect(page).toContain('background: var(--lib-paper)')
    expect(page).toContain('color: var(--lib-ink)')
    expect(css).not.toMatch(/^(?:\[data-theme='(?:dark|light)'\] )?\.app-library-immersive \.lib-page\s*\{/m)
  })

  it('明暗主题各自定义大图渐影和文字颜色', () => {
    const themed = block('[data-theme=\'dark\'] [data-app-library-shell],', '[data-app-library-shell] .lib-page--detail')
    const light = block('.lib-page {', '[data-theme=\'dark\'] .lib-page {')

    expect(light).toContain('--lib-primary-soft: var(--color-primary)')
    expect(light).toContain('--lib-overlay-strong: var(--color-base-content)')
    expect(light).toContain('--lib-hero-shade:')
    expect(light).toContain('--lib-ambient-tint: rgb(255 255 255 / 58%)')

    expect(themed).toContain('--lib-paper: #0e0f14')
    expect(themed).toContain('--lib-ink: #f7f7fa')
    expect(themed).toContain('--lib-primary-soft: #cfe0ff')
    expect(themed).toContain('--lib-overlay-strong: #fff')
    expect(themed).toContain('--lib-hero-fallback: #141826')
    expect(themed).toContain('--lib-ambient-strength: 1')
    expect(themed).not.toContain('.app-library-immersive')

    expect(css).toContain('background: var(--lib-hero-shade)')
    expect(css).toContain('mask-image: var(--lib-hero-shade-mask)')
    expect(css).toContain('background-color: var(--lib-hero-fallback)')
    expect(css).toContain('background: var(--lib-empty-bg)')
    expect(css).toContain('background: var(--lib-glass-bg)')
  })

  it('桌面主区和侧栏共用网格，减少动态效果时不播放开合动画', () => {
    const shell = readFileSync(new URL('../libraryShell.css', import.meta.url), 'utf8')
    expect(shell).toContain('grid-template-columns: var(--sider-width) minmax(0, 1fr)')
    expect(shell).toContain('grid-template-columns: 0px minmax(0, 1fr)')
    expect(shell).toMatch(/@variant motion-safe[\s\S]*transition: grid-template-columns/)
  })

  it('首页与详情保留模糊工具栏，列表只用半透明底色和渐隐遮罩', () => {
    const toolbar = block('.lib-toolbar {', '.lib-toolbar::before')
    expect(toolbar).toContain('position: absolute')
    const backdrop = block('.lib-toolbar::before {', '.lib-toolbar[data-mode=\'onboarding\']')
    expect(backdrop).not.toContain('.lib-list-filters::before,')
    expect(backdrop).toContain('backdrop-filter: blur(')
    expect(backdrop).toContain('var(--lib-header-progress')
    const seam = block('.lib-home-header:has(~ .lib-page__scroll .lib-content--listing .lib-list-filters)::before', '\n}')
    expect(seam).toContain('bottom: -5px')
    expect(seam).toContain('clip-path: inset(0 0 4px)')
    expect(seam).toContain('mask-image: none')
    const listing = block('.lib-content--listing > :first-child .lib-list-filters::before', '@keyframes lib-list-backdrop')
    expect(listing).toContain('background: color-mix(in srgb, var(--lib-paper)')
    expect(listing).toContain('mask-image: linear-gradient(')
    expect(listing).not.toContain('backdrop-filter')
    expect(css).toContain('padding-top: var(--lib-filters-top)')
  })

  it('保留卡片覆盖按钮与轨道禁用样式', () => {
    const openButton = block('.lib-pcard__open,\n.lib-cwcard__open {\n  position: absolute', '\n.lib-pcard__art {')
    expect(openButton).toContain('position: absolute')
    expect(openButton).toContain('inset: 0')
    expect(openButton).toContain('z-index: var(--ui-z-cover)')
    expect(css).toMatch(/\.lib-card-play \{[^}]*z-index: var\(--ui-z-elevated\)/)
    expect(css).toMatch(/\.lib-card-play:disabled \{[^}]*opacity: 0\.45/)

    expect(css).toContain('.lib-rail-nav button:disabled')
    expect(css).toMatch(/@media \(hover: none\) \{[\s\S]*?\.lib-rail-nav \{\s*display: none;/)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.lib-rail-nav \{\s*display: none;\s*\}\s*\}/)
  })
})
