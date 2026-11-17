import { afterEach, expect, it, vi } from 'vitest'
import { randomUUID } from '../randomUUID'

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])('generates distinct UUID v4 identifiers (native UUID: %s)', (nativeUUID) => {
  if (!nativeUUID)
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })

  const first = randomUUID()
  const second = randomUUID()
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  expect(first).toMatch(uuid)
  expect(second).toMatch(uuid)
  expect(first).not.toBe(second)
})
