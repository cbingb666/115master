// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USER_SETTINGS_STORAGE_KEY } from '../defaultEntry'
import { userSettings } from '../userSettings'

const menuMocks = vi.hoisted(() => ({
  supported: true,
  nextId: 1,
  register: vi.fn(),
  unregister: vi.fn(),
}))

vi.mock('$', () => ({
  get GM_registerMenuCommand() {
    return menuMocks.supported ? menuMocks.register : undefined
  },
  get GM_unregisterMenuCommand() {
    return menuMocks.supported ? menuMocks.unregister : undefined
  },
}))

const { registerDefaultEntryMenu } = await import('../defaultEntryMenu')

beforeEach(() => {
  menuMocks.supported = true
  menuMocks.nextId = 1
  menuMocks.register.mockReset()
  menuMocks.unregister.mockReset()
  menuMocks.register.mockImplementation(() => `cmd-${menuMocks.nextId++}`)
  localStorage.clear()
  userSettings.value.defaultOpenMaster = false
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('registerDefaultEntryMenu', () => {
  it('registers command, toggles setting with persistence, and re-registers on change', () => {
    const dispose = registerDefaultEntryMenu()

    expect(menuMocks.register).toHaveBeenCalledTimes(1)
    expect(menuMocks.register.mock.calls[0]?.[0]).toBe('默认进入 115Master：已关闭')

    const onClick = menuMocks.register.mock.calls[0]?.[1] as () => void
    onClick()

    expect(userSettings.value.defaultOpenMaster).toBe(true)
    expect(JSON.parse(localStorage.getItem(USER_SETTINGS_STORAGE_KEY)!)).toMatchObject({
      defaultOpenMaster: true,
    })
    expect(menuMocks.unregister).toHaveBeenCalledExactlyOnceWith('cmd-1')
    expect(menuMocks.register).toHaveBeenCalledTimes(2)
    expect(menuMocks.register.mock.calls[1]?.[0]).toBe('默认进入 115Master：已开启')

    dispose()
    expect(menuMocks.unregister).toHaveBeenLastCalledWith('cmd-2')

    userSettings.value.defaultOpenMaster = false
    expect(menuMocks.register).toHaveBeenCalledTimes(2)
  })

  it('re-registers menu caption when updated from another tab via storage event', () => {
    const dispose = registerDefaultEntryMenu()
    expect(menuMocks.register.mock.calls[0]?.[0]).toBe('默认进入 115Master：已关闭')

    const incoming = JSON.stringify({ defaultOpenMaster: true })
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, incoming)
    window.dispatchEvent(new StorageEvent('storage', {
      key: USER_SETTINGS_STORAGE_KEY,
      newValue: incoming,
      storageArea: localStorage,
    }))

    expect(menuMocks.unregister).toHaveBeenCalledExactlyOnceWith('cmd-1')
    expect(menuMocks.register).toHaveBeenCalledTimes(2)
    expect(menuMocks.register.mock.calls[1]?.[0]).toBe('默认进入 115Master：已开启')

    dispose()
  })

  it('returns a safe no-op when GM_registerMenuCommand is unavailable', () => {
    menuMocks.supported = false
    const dispose = registerDefaultEntryMenu()

    expect(menuMocks.register).not.toHaveBeenCalled()
    expect(() => dispose()).not.toThrow()
  })
})
