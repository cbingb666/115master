// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

let systemReduced = false
let media: EventTarget

beforeEach(() => {
  vi.resetModules()
  systemReduced = false
  media = new EventTarget()
  Object.defineProperty(media, 'matches', { get: () => systemReduced })
  vi.stubGlobal('matchMedia', vi.fn(() => media))
  document.documentElement.removeAttribute('data-ui-motion')
})

afterEach(() => {
  document.documentElement.removeAttribute('data-ui-motion')
  vi.unstubAllGlobals()
})

function system(value: boolean) {
  systemReduced = value
  media.dispatchEvent(new Event('change'))
}

it.each([
  ['system', false, false],
  ['system', true, true],
  ['reduce', false, true],
  ['reduce', true, true],
  ['standard', false, false],
  ['standard', true, false],
] as const)('resolves %s with system reduce=%s to reduce=%s', async (mode, preferred, expected) => {
  systemReduced = preferred
  const { setMotionPreference, useReducedMotion } = await import('../motion')
  setMotionPreference(mode)
  expect(useReducedMotion().value).toBe(expected)
  expect(document.documentElement.dataset.uiMotion).toBe(expected ? 'reduce' : 'standard')
})

it('follows the system without application initialization', async () => {
  const { useReducedMotion } = await import('../motion')
  const reduced = useReducedMotion()
  expect(reduced.value).toBe(false)
  system(true)
  expect(reduced.value).toBe(true)
})

it('reacts to system changes only while following the system', async () => {
  const { setMotionPreference, useReducedMotion } = await import('../motion')
  const reduced = useReducedMotion()
  setMotionPreference('standard')
  system(true)
  expect(reduced.value).toBe(false)
  expect(document.documentElement.dataset.uiMotion).toBe('standard')
  setMotionPreference('system')
  expect(reduced.value).toBe(true)
  system(false)
  expect(reduced.value).toBe(false)
  expect(document.documentElement.dataset.uiMotion).toBe('standard')
  setMotionPreference('reduce')
  system(true)
  system(false)
  expect(reduced.value).toBe(true)
  expect(document.documentElement.dataset.uiMotion).toBe('reduce')
})

it('keeps the document projection alive after the initializing caller is disposed', async () => {
  const { setMotionPreference } = await import('../motion')
  const caller = effectScope()
  caller.run(() => setMotionPreference('reduce'))
  caller.stop()
  setMotionPreference('standard')
  expect(document.documentElement.dataset.uiMotion).toBe('standard')
})

it.each([null, 'original'])('binds an extra root and restores its previous attribute %s on cleanup', async (previous) => {
  const { bindMotionRoot, setMotionPreference } = await import('../motion')
  const root = document.createElement('div')
  if (previous !== null)
    root.setAttribute('data-ui-motion', previous)
  const dispose = bindMotionRoot(root)
  expect(root.dataset.uiMotion).toBe('standard')
  setMotionPreference('reduce')
  expect(root.dataset.uiMotion).toBe('reduce')
  dispose()
  setMotionPreference('standard')
  expect(root.getAttribute('data-ui-motion')).toBe(previous)
})
