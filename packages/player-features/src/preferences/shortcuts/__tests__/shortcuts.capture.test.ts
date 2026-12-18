import type { ShortcutControls } from '../shortcuts.runtime.types.js'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_SHORTCUT_HANDLERS } from '../shortcuts.actions.js'
import { DEFAULT_ACTION_CATALOG } from '../shortcuts.catalog.js'
import { ACTION_GROUPS, DEFAULT_ACTION_KEY_BINDINGS } from '../shortcuts.const.js'
import { calculateAllConflicts, formatKeyDisplay, matchAction } from '../shortcuts.utils.js'

function createCaptureControls(clipModeActive = false) {
  const capture = {
    clipModeActive: shallowRef(clipModeActive),
    screenshot: vi.fn(),
    toggleQuickGif: vi.fn(),
    toggleClipMode: vi.fn(),
    setClipStartAtCurrent: vi.fn(),
    setClipEndAtCurrent: vi.fn(),
    toggleClipLoop: vi.fn(),
  }
  return {
    controls: { capture } as unknown as ShortcutControls,
    capture,
  }
}

describe('capture shortcuts', () => {
  it('registers the CAPTURE group with zero default binding conflicts', () => {
    expect(ACTION_GROUPS.CAPTURE).toEqual({ key: 'capture', name: '截图 / 截取' })

    const captureKeys = [
      'captureScreenshot',
      'captureQuickGif',
      'toggleClipMode',
      'clipSetStart',
      'clipSetEnd',
      'clipToggleLoop',
    ] as const

    for (const key of captureKeys) {
      expect(DEFAULT_ACTION_CATALOG[key].group).toEqual(ACTION_GROUPS.CAPTURE)
      expect(DEFAULT_SHORTCUT_HANDLERS[key]).toBeDefined()
    }

    expect(DEFAULT_ACTION_KEY_BINDINGS.captureScreenshot).toEqual(['Shift+c'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.captureQuickGif).toEqual(['g'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.toggleClipMode).toEqual(['x'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipSetStart).toEqual(['i'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipSetEnd).toEqual(['o'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipToggleLoop).toEqual(['l'])

    expect(formatKeyDisplay('Shift+c')).toBe('⇧ + C')
    expect(calculateAllConflicts(DEFAULT_ACTION_KEY_BINDINGS).size).toBe(0)
  })

  it('dispatches capture handlers and restricts clipToggleLoop to active clip mode', () => {
    const { controls, capture } = createCaptureControls(false)
    const fakeEvent = { code: 'KeyC', key: 'C', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false } as KeyboardEvent
    const match = matchAction(fakeEvent, DEFAULT_ACTION_KEY_BINDINGS, DEFAULT_SHORTCUT_HANDLERS)
    expect(match?.actionKey).toBe('captureScreenshot')

    DEFAULT_SHORTCUT_HANDLERS.captureScreenshot.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.captureQuickGif.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.toggleClipMode.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.clipSetStart.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.clipSetEnd.keydown(controls, fakeEvent, match!)

    expect(capture.screenshot).toHaveBeenCalledOnce()
    expect(capture.toggleQuickGif).toHaveBeenCalledOnce()
    expect(capture.toggleClipMode).toHaveBeenCalledOnce()
    expect(capture.setClipStartAtCurrent).toHaveBeenCalledOnce()
    expect(capture.setClipEndAtCurrent).toHaveBeenCalledOnce()

    expect(DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.when?.(controls)).toBe(false)
    capture.clipModeActive.value = true
    expect(DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.when?.(controls)).toBe(true)
    DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.keydown(controls, fakeEvent, match!)
    expect(capture.toggleClipLoop).toHaveBeenCalledOnce()
  })
})
