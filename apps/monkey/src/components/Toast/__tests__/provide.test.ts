// @vitest-environment jsdom
import type { ToastContainerContext } from '../types'
import { expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useToastContainer, useToastContainerProvide } from '../provide'

function createContainer(): ToastContainerContext {
  return {
    addToast: vi.fn(),
    removeToast: vi.fn(),
    clearToasts: vi.fn(),
    updateToast: vi.fn(),
  }
}

it('falls back to the most recently mounted container and removes containers on scope dispose', () => {
  const first = createContainer()
  const second = createContainer()
  const outer = effectScope()
  const inner = effectScope()

  outer.run(() => useToastContainerProvide(first))
  expect(useToastContainer()).toBe(first)

  inner.run(() => useToastContainerProvide(second))
  expect(useToastContainer()).toBe(second)

  inner.stop()
  expect(useToastContainer()).toBe(first)

  outer.stop()
  expect(useToastContainer()).toBeUndefined()
})
