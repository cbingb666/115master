// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootstrapOffsiteMagnet, resetOffsiteMagnetForTest } from '../entry'

const gm = vi.hoisted(() => ({
  getValue: vi.fn(),
  registerMenu: vi.fn(),
  addListener: vi.fn(),
}))

vi.mock('$', () => ({
  GM_getValue: gm.getValue,
  GM_setValue: vi.fn(),
  GM_deleteValue: vi.fn(),
  GM_registerMenuCommand: gm.registerMenu,
  GM_unregisterMenuCommand: vi.fn(),
  GM_addValueChangeListener: gm.addListener,
  GM_removeValueChangeListener: vi.fn(),
}))

describe('offsite magnet entry short-circuit', () => {
  afterEach(() => {
    resetOffsiteMagnetForTest()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    gm.getValue.mockReset()
    gm.registerMenu.mockReset()
    gm.addListener.mockReset()
  })

  it('short-circuits immediately inside third-party iframes with zero listeners, storage reads, or menus', () => {
    const fakeParent = {} as Window
    vi.spyOn(window, 'top', 'get').mockReturnValue(fakeParent)
    const addListenerSpy = vi.spyOn(window, 'addEventListener')

    const runtime = bootstrapOffsiteMagnet()
    expect(runtime).toBeUndefined()
    expect(gm.getValue).not.toHaveBeenCalled()
    expect(gm.registerMenu).not.toHaveBeenCalled()
    expect(gm.addListener).not.toHaveBeenCalled()
    expect(addListenerSpy).not.toHaveBeenCalled()
  })
})
