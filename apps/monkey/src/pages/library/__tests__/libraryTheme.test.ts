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
    expect(page).toContain('background: var(--color-base-200)')
    expect(page).toContain('color: var(--color-base-content)')

    const darkPage = block('[data-theme=\'dark\'] .app-library-immersive .lib-page {', '.lib-toolbar {')
    expect(darkPage).toContain('#0b0d14')
    expect(darkPage).toContain('rgba(62, 100, 214, 0.34)')
    expect(darkPage).toContain('color: #fff')
    expect(css).not.toMatch(/^\.app-library-immersive \.lib-page\s*\{/m)
  })

  it('普通与沉浸模式都从同一主题语义变量取色', () => {
    const themed = block('[data-theme=\'dark\'] .lib-page {', '[data-theme=\'dark\'] .app-library-immersive .lib-page {')
    const light = block('.lib-page {', '[data-theme=\'dark\'] .lib-page {')

    expect(light).toContain('--lib-primary-soft: var(--color-primary)')
    expect(light).toContain('--lib-overlay-strong: var(--color-base-content)')
    expect(light).toContain('--lib-hero-shade:')
    expect(light).toContain('--lib-ambient-tint: rgb(255 255 255 / 58%)')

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
    expect(css).toContain('[data-theme=\'light\'] .app-library-immersive .lib-toolbar')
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
})
