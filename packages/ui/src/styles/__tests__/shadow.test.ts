import { describe, expect, it } from 'vitest'
import { normalizeShadowCss } from '../shadow'

describe('normalizeShadowCss', () => {
  it('converts standard, decimal, negative, leading-dot, zero, and calc rem values to px', () => {
    const input = [
      ':host { --spacing: .25rem; --text-sm: 0.875rem; margin: -0.5rem -.375rem 0rem 1.25rem; }',
      '.panel { width: min(44rem, calc(100dvh - 1rem)); padding: calc(var(--spacing) * 4); }',
    ].join('\n')

    const result = normalizeShadowCss(input)
    expect(result).toContain('--spacing: 4px;')
    expect(result).toContain('--text-sm: 14px;')
    expect(result).toContain('margin: -8px -6px 0px 20px;')
    expect(result).toContain('width: min(704px, calc(100dvh - 16px));')
    expect(result).toContain('padding: calc(var(--spacing) * 4);')
  })

  it('converts @media and @container rem breakpoints while leaving selectors untouched', () => {
    const input = [
      '@media (min-width: 40rem) { .rounded-\\[1\\.375rem\\] { border-radius: 1.375rem; } }',
      '@media (width>=40rem) { .max-h-\\[calc\\(100dvh-1rem\\)\\] { max-height: calc(100dvh - 1rem); } }',
      '@container (min-width: 28rem) { .card { gap: .5rem; } }',
    ].join('\n')

    const result = normalizeShadowCss(input)
    expect(result).toContain('@media (min-width: 640px)')
    expect(result).toContain('.rounded-\\[1\\.375rem\\] { border-radius: 22px; }')
    expect(result).toContain('@media (width>=640px)')
    expect(result).toContain('.max-h-\\[calc\\(100dvh-1rem\\)\\] { max-height: calc(100dvh - 16px); }')
    expect(result).toContain('@container (min-width: 448px) { .card { gap: 8px; } }')
  })

  it('never corrupts identifiers, custom property names, strings, or comments containing rem', () => {
    const input = [
      '/* Keep 2rem inside comments untouched */',
      '.lorem-remnant { --rem-foo: 1rem; --my-2rem: 0.5rem; content: "1rem lorem remnant"; font-family: lorem, remnant, sans-serif; }',
      '.btn { &:hover { padding-inline: .75rem; } }',
    ].join('\n')

    const result = normalizeShadowCss(input)
    expect(result).toContain('/* Keep 2rem inside comments untouched */')
    expect(result).toContain('.lorem-remnant {')
    expect(result).toContain('--rem-foo: 16px;')
    expect(result).toContain('--my-2rem: 8px;')
    expect(result).toContain('content: "1rem lorem remnant";')
    expect(result).toContain('font-family: lorem, remnant, sans-serif;')
    expect(result).toContain('&:hover { padding-inline: 12px; }')
  })
})
