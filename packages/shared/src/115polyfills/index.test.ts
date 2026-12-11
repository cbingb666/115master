import { expect, it, vi } from 'vitest'

it('restores missing Number properties from 115 without overwriting existing ones', async () => {
  const isFinite = Number.isFinite
  const original = Object.defineProperty({ isFinite: () => false }, 'missingOn115', {
    value: 42,
    configurable: true,
  })
  vi.stubGlobal('OOF_NUMBER', original)
  try {
    await import('./index.ts')
    expect(Object.getOwnPropertyDescriptor(Number, 'missingOn115')).toEqual(Object.getOwnPropertyDescriptor(original, 'missingOn115'))
    expect(Number.isFinite).toBe(isFinite)
  }
  finally {
    Reflect.deleteProperty(Number, 'missingOn115')
    vi.unstubAllGlobals()
  }
})
