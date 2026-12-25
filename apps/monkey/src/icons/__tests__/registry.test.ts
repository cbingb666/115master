import { expect, it } from 'vitest'
import { I } from '../registry'

it('keeps custom icons and registry entries in sync', () => {
  const files = Object.keys(import.meta.glob('../custom/*.svg'))
  const registered = Object.values(I)
    .filter(name => name.startsWith('custom:'))
    .map(name => `../custom/${name.slice('custom:'.length)}.svg`)

  expect(new Set(registered), '在 icons/registry.ts 登记 custom:<文件名> 并提供对应 SVG').toEqual(new Set(files))
})

it('uses glasses and wand icons for library visual controls', () => {
  expect(I.LIBRARY_IMMERSIVE).toBe('ion:glasses-outline')
  expect(I.LIBRARY_EXIT_IMMERSIVE).toBe('ion:glasses')
  expect(I.LIBRARY_SCAN).toBe('ion:color-wand-outline')
})
