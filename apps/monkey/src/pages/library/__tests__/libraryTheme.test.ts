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
  it('只让沉浸模式固定深蓝黑 token，普通影库跟随全局主题', () => {
    const immersiveTokens = block('.app-library-immersive {', '.app-library-immersive .app-sider-space')
    expect(immersiveTokens).toContain('--color-base-100: #0b0d14')
    expect(immersiveTokens).toContain('color-scheme: dark')
    expect(immersiveTokens).not.toContain('.lib-page')

    const page = block('.lib-page {', '.app-library-immersive .lib-page,')
    expect(page).not.toMatch(/color-scheme\s*:\s*dark/)
    expect(page).not.toContain('#0b0d14')
    expect(page).toContain('background: var(--color-base-200)')
    expect(page).toContain('color: var(--color-base-content)')
  })

  it('为普通深浅主题与沉浸模式提供对应的语义变量', () => {
    const light = block('.lib-page {', '.app-library-immersive .lib-page,')
    const themed = block('.app-library-immersive .lib-page,', '.app-library-immersive .lib-page {')

    expect(light).toContain('--lib-primary-soft: var(--color-primary)')
    expect(light).toContain('--lib-overlay-strong: var(--color-base-content)')
    expect(light).toContain('--lib-hero-shade:')
    expect(light).toContain('var(--color-base-200)')
    expect(light).toContain('--lib-ambient-tint: rgb(255 255 255 / 58%)')

    expect(themed).toContain(`[data-theme='dark'] .lib-page`)
    expect(themed).toContain('--lib-primary-soft: #cfe0ff')
    expect(themed).toContain('--lib-overlay-strong: #fff')
    expect(themed).toContain('--lib-hero-fallback: #141826')
    expect(themed).toContain('--lib-ambient-strength: 1')

    expect(css).toContain('background: var(--lib-hero-shade)')
    expect(css).toContain('mask-image: var(--lib-hero-shade-mask)')
    expect(css).toContain('background-color: var(--lib-hero-fallback)')
    expect(css).toContain('background: var(--lib-empty-bg)')
    expect(css).toContain('background: var(--lib-glass-bg)')
  })
})
