// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeJavOrigin } from '@/preferences/jav'
import { normalizePlayerPreferences } from '../playerPreferences'
import { UserSettings } from '../userSettings'

const mocks = vi.hoisted(() => ({
  getValue: vi.fn(),
  setValue: vi.fn(),
  warn: vi.fn(),
}))

vi.mock('$', () => ({ GM_getValue: mocks.getValue, GM_setValue: mocks.setValue }))
vi.mock('../logger', () => ({ appLogger: { warn: mocks.warn } }))

const storageKey = '115Master_user_settings'
const defaults = {
  defaultOpenMaster: false,
  motion: 'system',
  theme: 'system',
  debugMode: false,
  enableFilelistPreview: true,
  showOfficialMoviePreview: false,
  showOfficialActressAvatar: false,
  showDriveActressAvatar: false,
  showPlayerMovieInfo: false,
  autoMatchNewVideos: false,
  autoResumeMatching: true,
  matchRetryLimit: 5,
  matchTimeoutSeconds: 5,
  imageClickZoom: 3,
  searchHistoryLimit: 10,
  searchHistory: [],
  driveShortcuts: { legacy: false, actionKeyBindings: {} },
  previewShortcuts: { actionKeyBindings: {} },
  player: normalizePlayerPreferences(),
  stashDB: { endpoint: 'https://stashdb.org/graphql', apiKey: '' },
  javOrigins: { JavDB: 'https://javdb.com', JavBus: 'https://www.javbus.com' },
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('user settings storage', () => {
  it('调试模式默认关闭，开启后保存并恢复，其他页面写入仍保留设置', () => {
    const home = new UserSettings()
    const video = new UserSettings()
    expect(home.value.debugMode).toBe(false)
    home.value.debugMode = true
    video.value.theme = 'dark'
    expect(new UserSettings().value).toMatchObject({ debugMode: true, theme: 'dark' })
    home.value.debugMode = false
    expect(new UserSettings().value.debugMode).toBe(false)
  })

  it.each([undefined, null, 'true', 1, {}, []])('无效调试模式 %j 回退到关闭', (debugMode) => {
    localStorage.setItem(storageKey, JSON.stringify({ debugMode }))
    expect(new UserSettings().value.debugMode).toBe(false)
  })

  it('saves changes locally and restores them without accessing userscript storage', () => {
    const settings = new UserSettings()
    settings.value.theme = 'dark'
    settings.value.enableFilelistPreview = false

    const saved = { ...defaults, theme: 'dark', enableFilelistPreview: false }
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual(saved)
    expect(new UserSettings().value).toEqual(saved)
    expect(mocks.getValue).not.toHaveBeenCalled()
    expect(mocks.setValue).not.toHaveBeenCalled()
  })

  it('keeps the old search shortcut until an existing user disables it', () => {
    localStorage.setItem(storageKey, JSON.stringify({ player: { shortcutsPreference: { actionKeyBindings: { statistics: null } } } }))
    const existing = new UserSettings()
    expect(existing.value.driveShortcuts).toEqual({ legacy: true, actionKeyBindings: {} })
    expect(existing.value.player.shortcutsPreference.actionKeyBindings).toEqual({ playbackInfo: [] })

    existing.value.driveShortcuts = { legacy: false, actionKeyBindings: { move: ['v'] } }
    const reloaded = new UserSettings()
    expect(reloaded.value.driveShortcuts).toEqual({ legacy: false, actionKeyBindings: { move: ['v'] } })
    expect(reloaded.value.player.shortcutsPreference.actionKeyBindings).toEqual({ playbackInfo: [] })
    existing.destroy()
    reloaded.destroy()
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
    [{ defaultOpenMaster: true }, { ...defaults, defaultOpenMaster: true }],
    [{ defaultOpenMaster: 'true' }, defaults],
    [{ enableFilelistPreview: false }, { ...defaults, enableFilelistPreview: false }],
    [{ imageClickZoom: 2 }, { ...defaults, imageClickZoom: 2 }],
    [{ imageClickZoom: 5 }, { ...defaults, imageClickZoom: 5 }],
    [{ imageClickZoom: 7 }, { ...defaults, imageClickZoom: 7 }],
    [{ imageClickZoom: 10 }, { ...defaults, imageClickZoom: 10 }],
    [{ imageClickZoom: 4 }, defaults],
    [{ imageClickZoom: '5' }, defaults],
  ])('validates local preferences %j', (stored, expected) => {
    localStorage.setItem(storageKey, JSON.stringify(stored))

    const legacy = stored !== null && !Array.isArray(stored)
    expect(new UserSettings().value).toEqual({ ...expected, driveShortcuts: { legacy, actionKeyBindings: {} } })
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

  it('falls back to defaults silently when window.localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)
    try {
      const listener = vi.fn()
      const settings = new UserSettings()
      settings.watch('theme', listener)

      expect(settings.value).toEqual(defaults)
      settings.value.theme = 'dark'

      expect(settings.value.theme).toBe('dark')
      expect(listener).toHaveBeenCalledWith('system', 'dark')
      expect(mocks.warn).not.toHaveBeenCalled()
      settings.destroy()
    }
    finally {
      vi.unstubAllGlobals()
    }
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

describe('用户设置中的 StashDB', () => {
  const config = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-stashdb-key' }

  it('读取统一设置时标准化 Endpoint 和 API Key', () => {
    localStorage.setItem(storageKey, JSON.stringify({
      stashDB: { endpoint: ' https://STASH.example.test/graphql ', apiKey: ' example-stashdb-key ' },
    }))
    const settings = new UserSettings()

    expect(settings.value.stashDB).toEqual(config)
    expect(settings.readStashDB()).toEqual(config)
    settings.destroy()
  })

  it.each([null, [], {}, { apiKey: 'example-stashdb-key' }, { endpoint: '/graphql', apiKey: 'example-stashdb-key' }, { endpoint: 'https://stash.example.test/graphql', apiKey: 42 }])(
    '无效的 StashDB 配置 %j 恢复默认值',
    (stashDB) => {
      localStorage.setItem(storageKey, JSON.stringify({ stashDB }))
      const settings = new UserSettings()

      expect(settings.value.stashDB).toEqual(defaults.stashDB)
      settings.destroy()
    },
  )

  it('跨标签页同步 StashDB 的保存和清除，其他偏好变更不触发重复查询', () => {
    const settings = new UserSettings()
    const changed = vi.fn()
    settings.watch('stashDB', changed)
    const sync = () => window.dispatchEvent(new StorageEvent('storage', { key: storageKey, storageArea: localStorage }))
    localStorage.setItem(storageKey, JSON.stringify({ stashDB: config }))
    sync()
    expect(settings.value.stashDB).toEqual(config)
    localStorage.setItem(storageKey, JSON.stringify({ stashDB: config, theme: 'dark' }))
    sync()
    expect(changed).toHaveBeenCalledOnce()
    localStorage.removeItem(storageKey)
    sync()
    expect(changed).toHaveBeenLastCalledWith(config, defaults.stashDB)
    settings.destroy()
  })

  it('从不同标签页保存 StashDB 和其他偏好时保留双方更新', () => {
    const first = new UserSettings()
    const second = new UserSettings()
    first.value.theme = 'dark'
    second.saveStashDB(defaults.stashDB, config)
    first.value.motion = 'reduce'

    expect(JSON.parse(localStorage.getItem(storageKey)!)).toMatchObject({
      theme: 'dark',
      motion: 'reduce',
      stashDB: config,
    })
    first.destroy()
    second.destroy()
  })

  it('统一设置被移除后，旧标签页保存其他偏好时使用默认 StashDB 配置', () => {
    localStorage.setItem(storageKey, JSON.stringify({ stashDB: config }))
    const settings = new UserSettings()
    localStorage.removeItem(storageKey)

    settings.value.theme = 'dark'

    expect(JSON.parse(localStorage.getItem(storageKey)!)).toMatchObject({
      theme: 'dark',
      stashDB: defaults.stashDB,
    })
    settings.destroy()
  })

  it('存储读取、解析和写入失败时只记录错误类型', () => {
    localStorage.setItem(storageKey, `{"stashDB":{"apiKey":"${config.apiKey}"}!`)
    const settings = new UserSettings()
    expect(mocks.warn).toHaveBeenLastCalledWith('读取用户设置失败')
    localStorage.removeItem(storageKey)

    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error(config.apiKey)
    })
    expect(settings.readStashDB()).toBeUndefined()
    expect(mocks.warn).toHaveBeenLastCalledWith('读取用户设置失败')

    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error(config.apiKey)
    })
    expect(settings.saveStashDB(defaults.stashDB, config)).toEqual({ status: 'failed' })
    expect(mocks.warn).toHaveBeenLastCalledWith('保存用户设置失败')
    expect(settings.value.stashDB).toEqual(defaults.stashDB)
    settings.destroy()
  })
})

describe('用户设置中的 JavDB 和 JavBus 主站地址', () => {
  const javDB = 'https://db.example.test'
  const javBus = 'http://bus.example.test:8080'

  it.each([
    [' HTTPS://DB.example.test:443/ ', javDB],
    ['http://bus.example.test:8080/', javBus],
    ['https://[2001:db8::1]:8443', 'https://[2001:db8::1]:8443'],
  ])('将 %s 标准化为主站地址', (input, expected) => {
    expect(normalizeJavOrigin(input)).toBe(expected)
  })

  it.each([
    null,
    ' ',
    'db.example.test',
    'https:///db.example.test',
    'ftp://db.example.test',
    'https://db.example.test:99999',
    'https://@db.example.test',
    'https://user:example@db.example.test',
    'https://db.example.test/.',
    'https://db.example.test//',
    'https://db.example.test?',
    'https://db.example.test#',
    'https://db.example.test\\',
  ])('拒绝无效主站地址 %j', (input) => {
    expect(normalizeJavOrigin(input)).toBeUndefined()
  })

  it.each([
    [undefined, defaults.javOrigins],
    [[], defaults.javOrigins],
    [{ JavDB: javDB, JavBus: 42 }, { ...defaults.javOrigins, JavDB: javDB }],
    [{ JavDB: '/invalid', JavBus: `${javBus}/` }, { ...defaults.javOrigins, JavBus: javBus }],
  ])('加载地址 %j 时为缺失和无效的站点使用默认值', (javOrigins, expected) => {
    localStorage.setItem(storageKey, JSON.stringify({ javOrigins }))
    const settings = new UserSettings()

    expect(settings.value.javOrigins).toEqual(expected)
    expect(Reflect.set(settings.value.javOrigins, 'JavDB', javDB)).toBe(false)
    expect(Reflect.set(settings.value, 'javOrigins', {})).toBe(false)
    settings.destroy()
  })

  it('分别保存两站地址并保留其他标签页已写入的偏好', () => {
    const first = new UserSettings()
    const second = new UserSettings()
    const changed = vi.fn()
    second.watch('javOrigins', changed)

    expect(first.saveJavOrigin('JavDB', javDB)).toBe(true)
    second.value.theme = 'dark'
    expect(second.saveJavOrigin('JavBus', ` ${javBus}/ `)).toBe(true)
    expect(second.value.javOrigins).toEqual({ JavDB: javDB, JavBus: javBus })
    expect(changed).toHaveBeenCalledExactlyOnceWith(defaults.javOrigins, { JavDB: javDB, JavBus: javBus })
    first.value.motion = 'reduce'

    const restored = new UserSettings()
    expect(restored.value).toMatchObject({
      theme: 'dark',
      motion: 'reduce',
      javOrigins: { JavDB: javDB, JavBus: javBus },
    })
    first.destroy()
    second.destroy()
    restored.destroy()
  })

  it('同步两站地址变化和移除统一设置，忽略其他偏好变化', () => {
    const settings = new UserSettings()
    const changed = vi.fn()
    const custom = { ...defaults.javOrigins, JavDB: javDB }
    settings.watch('javOrigins', changed)
    const sync = () => window.dispatchEvent(new StorageEvent('storage', { key: storageKey, storageArea: localStorage }))

    localStorage.setItem(storageKey, JSON.stringify({ javOrigins: custom }))
    sync()
    expect(settings.value.javOrigins).toEqual(custom)
    localStorage.setItem(storageKey, JSON.stringify({ javOrigins: custom, theme: 'dark' }))
    sync()
    expect(changed).toHaveBeenCalledExactlyOnceWith(defaults.javOrigins, custom)

    localStorage.removeItem(storageKey)
    sync()
    expect(settings.value.javOrigins).toEqual(defaults.javOrigins)
    expect(changed).toHaveBeenLastCalledWith(custom, defaults.javOrigins)
    settings.destroy()
  })

  it('地址无效或读取、写入失败时保留已有地址', () => {
    const settings = new UserSettings()
    const changed = vi.fn()
    settings.watch('javOrigins', changed)
    expect(settings.saveJavOrigin('JavDB', javDB)).toBe(true)
    const saved = localStorage.getItem(storageKey)
    const previous = settings.value.javOrigins
    changed.mockClear()

    expect(settings.saveJavOrigin('JavDB', '/invalid')).toBe(false)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new DOMException('Storage blocked', 'SecurityError')
    })
    expect(settings.saveJavOrigin('JavBus', javBus)).toBe(false)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    expect(settings.saveJavOrigin('JavBus', javBus)).toBe(false)

    expect(localStorage.getItem(storageKey)).toBe(saved)
    expect(settings.value.javOrigins).toBe(previous)
    expect(changed).not.toHaveBeenCalled()
    settings.destroy()
  })
})

it('validates and deduplicates stored search history within the configured limit', () => {
  localStorage.setItem(storageKey, JSON.stringify({ searchHistoryLimit: 2, searchHistory: ['一', 42, '', '一', '二', '三'] }))
  expect(new UserSettings().value.searchHistory).toEqual(['一', '二'])
})

it.each([-1, 1.5, '20', null])('rejects invalid search history limits: %j', (searchHistoryLimit) => {
  localStorage.setItem(storageKey, JSON.stringify({ searchHistoryLimit, searchHistory: {} }))
  expect(new UserSettings().value).toMatchObject({ searchHistoryLimit: defaults.searchHistoryLimit })
})

it('ignores the retired history key', () => {
  localStorage.setItem('115Master_search_history', JSON.stringify(['旧记录']))
  expect(new UserSettings().value.searchHistory).toEqual([])
})

it('已保存的统一播放器偏好优先于残留旧数据，清理失败也保留统一设置', () => {
  localStorage.setItem(storageKey, JSON.stringify({ theme: 'dark', player: { autoPlayNext: false, shortcutsPreference: { actionKeyBindings: { play: [] } } } }))
  localStorage.setItem('x-player-preferences', JSON.stringify({ autoPlayNext: true, shortcutsPreference: { actionKeyBindings: { play: ['Space'] } } }))
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new Error('storage blocked')
  })

  expect(new UserSettings().value).toMatchObject({
    theme: 'dark',
    player: { autoPlayNext: false, shortcutsPreference: { actionKeyBindings: { play: [] } } },
  })
  expect(new UserSettings().value.player.autoPlayNext).toBe(false)
})

it('迁移写入失败时保留旧数据并继续使用，后续可重试迁移', () => {
  localStorage.setItem(storageKey, JSON.stringify({ theme: 'light' }))
  localStorage.setItem('x-player-preferences', JSON.stringify({ volume: 35, autoPlay: false }))
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage full')
  })

  expect(new UserSettings().value).toMatchObject({ theme: 'light', player: { volume: 35, autoPlay: false } })
  expect(localStorage.getItem('x-player-preferences')).not.toBeNull()
  write.mockRestore()

  expect(new UserSettings().value.player.volume).toBe(35)
  expect(JSON.parse(localStorage.getItem(storageKey)!)).toMatchObject({ theme: 'light', player: { volume: 35 } })
  expect(localStorage.getItem('x-player-preferences')).toBeNull()
})

it('旧播放器数据损坏时保留统一设置并使用播放器默认值', () => {
  localStorage.setItem(storageKey, JSON.stringify({ theme: 'dark' }))
  localStorage.setItem('x-player-preferences', '{invalid')

  expect(new UserSettings().value).toMatchObject({ theme: 'dark', player: { autoPlayNext: true } })
})

it('不同页面保存播放器和其他偏好时，保留另一页面已经更新的分组', () => {
  const home = new UserSettings()
  const video = new UserSettings()
  home.value.theme = 'dark'
  video.value.player = { ...video.value.player, volume: 35, autoPlayNext: false }
  expect(new UserSettings().value.theme).toBe('dark')

  home.value.searchHistory = ['电影']
  expect(new UserSettings().value).toMatchObject({
    theme: 'dark',
    searchHistory: ['电影'],
    player: { volume: 35, autoPlayNext: false },
  })
})

it.each(['system', 'reduce', 'standard'] as const)('保存并恢复动画偏好 %s，同时保留其他页面设置', (motion) => {
  const first = new UserSettings()
  const second = new UserSettings()
  second.value.theme = 'dark'
  first.value.motion = motion

  expect(new UserSettings().value).toMatchObject({ motion, theme: 'dark' })
})

it.each([undefined, null, true, 'invalid', {}, []].map(motion => ({ motion })))('缺失或无效动画偏好 $motion 回退到跟随系统', ({ motion }) => {
  localStorage.setItem(storageKey, JSON.stringify({ motion }))
  expect(new UserSettings().value.motion).toBe('system')
})

it('保存并恢复自动匹配新视频偏好，默认关闭自动查新', () => {
  expect(new UserSettings().value.autoMatchNewVideos).toBe(false)
  const settings = new UserSettings()
  settings.value.autoMatchNewVideos = true
  expect(new UserSettings().value.autoMatchNewVideos).toBe(true)
  settings.destroy()
  localStorage.setItem(storageKey, JSON.stringify({ autoMatchNewVideos: 'false' }))
  expect(new UserSettings().value.autoMatchNewVideos).toBe(false)
})

it('保存续配、超时和重试偏好，旧配置使用默认值', () => {
  const settings = new UserSettings()
  expect(settings.value).toMatchObject({ autoResumeMatching: true, matchTimeoutSeconds: 5, matchRetryLimit: 5 })
  settings.value.autoResumeMatching = false
  settings.value.matchTimeoutSeconds = 10
  settings.value.matchRetryLimit = 0
  settings.destroy()
  const restored = new UserSettings()
  expect(restored.value).toMatchObject({ autoResumeMatching: false, matchTimeoutSeconds: 10, matchRetryLimit: 0 })
  restored.destroy()
})

describe('browsing and movie display preferences', () => {
  const instances: UserSettings[] = []

  afterEach(() => {
    instances.splice(0).forEach(instance => instance.destroy())
  })

  function createSettings() {
    const instance = new UserSettings()
    instances.push(instance)
    return instance
  }

  it('uses expected defaults and persists each preference independently across reloads', () => {
    const tabA = createSettings()
    const tabB = createSettings()
    expect(tabA.value).toMatchObject({
      showOfficialMoviePreview: false,
      showOfficialActressAvatar: false,
      showDriveActressAvatar: false,
      showPlayerMovieInfo: false,
    })

    tabA.value.showOfficialMoviePreview = true
    tabB.value.showDriveActressAvatar = true
    tabA.value.showPlayerMovieInfo = true
    tabB.value.showOfficialActressAvatar = true

    expect(createSettings().value).toMatchObject({
      showOfficialMoviePreview: true,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
      showPlayerMovieInfo: true,
    })

    tabA.value.showOfficialMoviePreview = false
    expect(createSettings().value).toMatchObject({
      showOfficialMoviePreview: false,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
      showPlayerMovieInfo: true,
    })
  })

  it.each([undefined, null, 'true', 1, {}, []])('invalid browsing preference values %j fall back to defaults', (bad) => {
    localStorage.setItem(storageKey, JSON.stringify({
      showOfficialMoviePreview: bad,
      showOfficialActressAvatar: bad,
      showDriveActressAvatar: bad,
      showPlayerMovieInfo: bad,
    }))
    expect(createSettings().value).toMatchObject({
      showOfficialMoviePreview: false,
      showOfficialActressAvatar: false,
      showDriveActressAvatar: false,
      showPlayerMovieInfo: false,
    })
  })

  it('syncs targeted browsing and preview keys from storage events without write-back loops', () => {
    const official = createSettings()
    const onDefaultOpenMaster = vi.fn()
    const onMovie = vi.fn()
    const onActress = vi.fn()
    const onDriveActress = vi.fn()
    const onPlayer = vi.fn()
    const onPreview = vi.fn()
    const onImageClickZoom = vi.fn()
    const onTheme = vi.fn()
    official.watch('defaultOpenMaster', onDefaultOpenMaster)
    official.watch('showOfficialMoviePreview', onMovie)
    official.watch('showOfficialActressAvatar', onActress)
    official.watch('showDriveActressAvatar', onDriveActress)
    official.watch('showPlayerMovieInfo', onPlayer)
    official.watch('enableFilelistPreview', onPreview)
    official.watch('imageClickZoom', onImageClickZoom)
    official.watch('theme', onTheme)

    const incoming = JSON.stringify({
      ...defaults,
      theme: 'dark',
      defaultOpenMaster: true,
      enableFilelistPreview: false,
      showOfficialMoviePreview: true,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
      showPlayerMovieInfo: true,
      imageClickZoom: 5,
    })
    localStorage.setItem(storageKey, incoming)
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    window.dispatchEvent(new StorageEvent('storage', {
      key: storageKey,
      newValue: incoming,
      storageArea: localStorage,
    }))

    expect(setItemSpy).not.toHaveBeenCalled()
    expect(official.value).toMatchObject({
      defaultOpenMaster: true,
      enableFilelistPreview: false,
      showOfficialMoviePreview: true,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
      showPlayerMovieInfo: true,
      imageClickZoom: 5,
    })
    expect(onDefaultOpenMaster).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(true, false)
    expect(onImageClickZoom).toHaveBeenCalledExactlyOnceWith(3, 5)
    expect(onMovie).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(onActress).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(onDriveActress).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(onPlayer).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(onTheme).not.toHaveBeenCalled()

    window.dispatchEvent(new StorageEvent('storage', {
      key: storageKey,
      newValue: incoming,
      storageArea: localStorage,
    }))
    expect(onMovie).toHaveBeenCalledTimes(1)

    official.destroy()
    localStorage.removeItem(storageKey)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, storageArea: localStorage }))
    expect(onMovie).toHaveBeenCalledTimes(1)
  })

  it('uses the latest stored preferences when an older event arrives after a local change', () => {
    const settings = createSettings()
    const previous = JSON.stringify({ showOfficialMoviePreview: true })
    localStorage.setItem(storageKey, previous)
    settings.value.showPlayerMovieInfo = true
    settings.value.showOfficialMoviePreview = false

    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue: previous, storageArea: localStorage }))

    expect(settings.value.showOfficialMoviePreview).toBe(false)
    expect(settings.value.showPlayerMovieInfo).toBe(true)
  })

  it('ignores malformed storage data without corrupting state', () => {
    const settings = createSettings()
    settings.value.showOfficialMoviePreview = true
    localStorage.setItem(storageKey, '{broken')
    window.dispatchEvent(new StorageEvent('storage', {
      key: storageKey,
      newValue: '{broken',
      storageArea: localStorage,
    }))
    expect(settings.value.showOfficialMoviePreview).toBe(true)
    expect(mocks.warn).toHaveBeenCalled()
  })
})
