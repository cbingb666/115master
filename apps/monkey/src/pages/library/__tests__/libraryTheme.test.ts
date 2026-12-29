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
  it('沉浸模式跟随全局主题，仅深色主题保留深蓝黑 token', () => {
    const darkImmersiveTokens = block('[data-theme=\'dark\'] .app-library-immersive {', '.app-library-immersive .app-sider-space')
    expect(darkImmersiveTokens).toContain('--color-base-100: #0b0d14')
    expect(darkImmersiveTokens).toContain('color-scheme: dark')
    expect(darkImmersiveTokens).not.toContain('.lib-page')
    expect(css).not.toMatch(/^\.app-library-immersive\s*\{/m)

    const page = block('.lib-page {', '[data-theme=\'dark\'] .lib-page {')
    expect(page).not.toMatch(/color-scheme\s*:\s*dark/)
    expect(page).not.toContain('#0b0d14')
    expect(page).toContain('--lib-paper: #fafafc')
    expect(page).toContain('--lib-ink: #18191e')
    expect(page).toContain('background: var(--lib-paper)')
    expect(page).toContain('color: var(--lib-ink)')
    expect(css).not.toMatch(/^(?:\[data-theme='(?:dark|light)'\] )?\.app-library-immersive \.lib-page\s*\{/m)
  })

  it('普通与沉浸模式都从同一主题语义变量取色', () => {
    const themed = block('[data-theme=\'dark\'] [data-app-library-shell],', '[data-app-library-shell]:not(.app-library-immersive) .lib-page--detail')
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

  it('沉浸模式的深浅色表面与控件按 data-theme 区分且不禁用过渡', () => {
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .lib-toolbar')
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .lib-pill')
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .lib-search')
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .lib-icon-btn')
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .ver-play')
    expect(css).toContain('[data-theme=\'dark\'] .app-library-immersive .lib-dt-hero__shade')

    const immersiveRules = css.match(/(?:^|\n)(?:\[data-theme='[a-z]+'\]\s+)?\.app-library-immersive[^{]*\{[^}]*\}/g) ?? []
    for (const rule of immersiveRules) {
      const selector = rule.slice(0, rule.indexOf('{'))
      if (selector.includes('.lib-toolbar') || selector.includes('.lib-pill') || selector.includes('.lib-search') || selector.includes('.lib-icon-btn') || selector.includes('.lib-immersive'))
        continue
      expect(rule, `沉浸规则不应禁用过渡：${selector.trim()}`).not.toMatch(/transition:\s*none/)
    }
    expect(css).not.toContain('@variant motion-safe {\n  .app-library-immersive')
  })

  it('首页与详情保留模糊工具栏，列表只用半透明底色和渐隐遮罩', () => {
    const toolbar = block('.lib-toolbar {', '.lib-toolbar::before')
    expect(toolbar).toContain('position: absolute')
    const backdrop = block('.lib-toolbar::before,', '.lib-toolbar:is(.lib-home-header')
    expect(backdrop).not.toContain('.lib-list-filters::before,')
    expect(backdrop).toContain('backdrop-filter: blur(')
    expect(backdrop).toContain('var(--lib-header-strength')
    const listing = block('.lib-content--listing > :first-child .lib-list-filters::before', '@keyframes lib-list-backdrop')
    expect(listing).toContain('background: color-mix(in srgb, var(--lib-paper)')
    expect(listing).toContain('mask-image: linear-gradient(')
    expect(listing).not.toContain('backdrop-filter')
    expect(css).toContain('padding-top: var(--lib-filters-top)')
  })

  it('沉浸模式保留窄屏换行、卡片覆盖按钮与轨道禁用样式', () => {
    expect(css).toContain('.app-library-immersive .lib-page--immersive-flow .lib-toolbar .ui-header__content')
    expect(css).toContain('@media (max-width: 680px)')
    expect(css).toMatch(/\.app-library-immersive \.lib-page--immersive-flow \.lib-toolbar \.ui-header__content \{[^}]*flex-wrap: wrap/)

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
