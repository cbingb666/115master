// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserSettings } from '../userSettings'

const mocks = vi.hoisted(() => ({
  getValue: vi.fn(),
  setValue: vi.fn(),
  warn: vi.fn(),
}))

vi.mock('$', () => ({ GM_getValue: mocks.getValue, GM_setValue: mocks.setValue }))
vi.mock('../logger', () => ({ appLogger: { warn: mocks.warn } }))

const storageKey = '115Master_user_settings'
const defaults = { theme: 'system', enableFilelistPreview: true }

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('user settings storage', () => {
  it('saves changes locally and restores them without accessing userscript storage', () => {
    const settings = new UserSettings()
    settings.value.theme = 'dark'
    settings.value.enableFilelistPreview = false

    const saved = { theme: 'dark', enableFilelistPreview: false }
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual(saved)
    expect(new UserSettings().value).toEqual(saved)
    expect(mocks.getValue).not.toHaveBeenCalled()
    expect(mocks.setValue).not.toHaveBeenCalled()
  })

  it('uses defaults without accessing userscript storage when local preferences are missing', () => {
    expect(new UserSettings().value).toEqual(defaults)
    expect(mocks.getValue).not.toHaveBeenCalled()
    expect(mocks.setValue).not.toHaveBeenCalled()
  })

  it.each([
    [null, defaults],
    [[], defaults],
    [{ theme: 'invalid', enableFilelistPreview: 'false' }, defaults],
    [{ theme: 'light', extra: 'ignored' }, { ...defaults, theme: 'light' }],
    [{ enableFilelistPreview: false }, { ...defaults, enableFilelistPreview: false }],
  ])('validates local preferences %j', (stored, expected) => {
    localStorage.setItem(storageKey, JSON.stringify(stored))

    expect(new UserSettings().value).toEqual(expected)
    expect(mocks.getValue).not.toHaveBeenCalled()
  })

  it('recovers from malformed local JSON and saves later changes locally', () => {
    localStorage.setItem(storageKey, '{invalid')
    const settings = new UserSettings()

    expect(settings.value).toEqual(defaults)
    expect(mocks.getValue).not.toHaveBeenCalled()
    settings.value.theme = 'dark'
    expect(new UserSettings().value.theme).toBe('dark')
  })

  it('keeps settings usable when local storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError')
    })

    expect(new UserSettings().value).toEqual(defaults)
    expect(mocks.setValue).not.toHaveBeenCalled()
    expect(mocks.warn).toHaveBeenCalled()
  })

  it('notifies listeners even when a local write fails, without writing to the userscript manager', () => {
    const settings = new UserSettings()
    const listener = vi.fn()
    settings.watch('theme', listener)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })

    settings.value.theme = 'dark'

    expect(settings.value.theme).toBe('dark')
    expect(listener).toHaveBeenCalledWith('system', 'dark')
    expect(mocks.setValue).not.toHaveBeenCalled()
    expect(mocks.warn).toHaveBeenCalled()
  })

  it('only notifies matching listeners and supports unsubscribing', () => {
    const settings = new UserSettings()
    const themeListener = vi.fn()
    const previewListener = vi.fn()
    const stop = settings.watch('theme', themeListener)
    settings.watch('enableFilelistPreview', previewListener)

    settings.value.theme = 'light'
    expect(themeListener).toHaveBeenCalledWith('system', 'light')
    expect(previewListener).not.toHaveBeenCalled()

    stop()
    settings.value.theme = 'dark'
    settings.value.enableFilelistPreview = false
    expect(themeListener).toHaveBeenCalledTimes(1)
    expect(previewListener).toHaveBeenCalledWith(true, false)
  })
})
