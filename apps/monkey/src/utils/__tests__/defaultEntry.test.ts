// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://115.com/"}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MASTER_BASE_URL } from '@/constants'
import {
  buildMasterDriveUrl,
  buildOfficialDriveUrl,
  clearStayOfficial,
  detectOfficialEntryKind,
  evaluateDefaultEntry,
  extractOfficialCid,
  getLastOfficialEntry,
  isStayingOfficial,
  LAST_OFFICIAL_ENTRY_STORAGE_KEY,
  markStayOfficial,
  OFFICIAL_INTENT_PARAM,
  parseOfficialDriveEntry,
  readDefaultOpenMasterSetting,
  REDIRECT_GUARD_SESSION_KEY,
  REDIRECT_LOOP_WINDOW_MS,
  runDefaultEntryRedirect,
  setLastOfficialEntry,
  STAY_OFFICIAL_SESSION_KEY,
  USER_SETTINGS_STORAGE_KEY,
} from '../defaultEntry'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', 'https://115.com/')
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', 'https://115.com/')
})

describe('parseOfficialDriveEntry', () => {
  it.each([
    ['https://115.com/?cid=0&offset=0&mode=wangpan', { entryKind: 'classic', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/?cid=123456&offset=0&tab=&mode=wangpan', { entryKind: 'classic', cid: '123456', hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/?mode=wangpan', { entryKind: 'classic', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/storage', { entryKind: 'modern', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/storage/', { entryKind: 'modern', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/storage/allfiles', { entryKind: 'modern', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/storage/allfiles/?cid=987654&mode=wangpan&tab=', { entryKind: 'modern', cid: '987654', hasOfficialIntent: false, cleanUrl: undefined }],
    ['https://115.com/storage/allfiles?cid=0&mode=', { entryKind: 'modern', cid: undefined, hasOfficialIntent: false, cleanUrl: undefined }],
  ])('matches whitelisted official drive home %s', (href, expected) => {
    expect(parseOfficialDriveEntry(href)).toEqual(expected)
  })

  it.each([
    'not-a-url',
    'http://115.com/?mode=wangpan',
    'https://q.115.com/?mode=wangpan',
    'https://115.com:8443/?mode=wangpan',
    'https://115.com/',
    'https://115.com/?mode=search&cid=123',
    'https://115.com/?ct=file&ac=userfile&mode=wangpan',
    'https://115.com/?ac=userfile&mode=wangpan',
    'https://115.com/?nav=1&mode=wangpan',
    'https://115.com/?child=1&mode=wangpan',
    'https://115.com/?open=1&mode=wangpan',
    'https://115.com/?mode=wangpan&tab=photo',
    'https://115.com/?mode=wangpan&tab=&tab=video',
    'https://115.com/?mode=wangpan&mode=my_set',
    'https://115.com/?aid=1&cid=123',
    'https://115.com/?aid=1&cid=123&mode=wangpan',
    'https://115.com/storage/setting',
    'https://115.com/storage/activity',
    'https://115.com/storage/share',
    'https://115.com/storage/allfiles?mode=search',
    'https://115.com/storage/allfiles?tab=video',
    'https://115.com/web/lixian/master/#/drive',
    'https://115.com/login',
  ])('rejects non-home or excluded page %s', (href) => {
    expect(parseOfficialDriveEntry(href)).toBeNull()
  })

  it('extracts official intent and builds cleanUrl without the intent parameter', () => {
    const parsed = parseOfficialDriveEntry(
      `https://115.com/?cid=456&offset=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1#top`,
    )
    expect(parsed).toEqual({
      entryKind: 'classic',
      cid: '456',
      hasOfficialIntent: true,
      cleanUrl: 'https://115.com/?cid=456&offset=0&mode=wangpan#top',
    })
  })

  it.each(['0', '-12', 'abc', '12.3', '012'])('treats invalid cid %s as undefined', (cid) => {
    expect(extractOfficialCid(`https://115.com/?cid=${cid}&mode=wangpan`)).toBeUndefined()
  })
})

describe('url builders and entry detectors', () => {
  it('builds Master drive URL with valid positive integer cid or falls back to root', () => {
    expect(buildMasterDriveUrl('12345')).toBe(`${MASTER_BASE_URL}/#/drive/all/12345`)
    expect(buildMasterDriveUrl('0')).toBe(`${MASTER_BASE_URL}/#/drive`)
    expect(buildMasterDriveUrl('')).toBe(`${MASTER_BASE_URL}/#/drive`)
    expect(buildMasterDriveUrl('abc')).toBe(`${MASTER_BASE_URL}/#/drive`)
    expect(buildMasterDriveUrl(undefined)).toBe(`${MASTER_BASE_URL}/#/drive`)
  })

  it('detects official entry kind and cid from valid URLs', () => {
    expect(detectOfficialEntryKind('https://115.com/?cid=100&mode=wangpan')).toBe('classic')
    expect(detectOfficialEntryKind('https://115.com/storage/allfiles?cid=200')).toBe('modern')
    expect(detectOfficialEntryKind('https://115.com/storage/setting')).toBeUndefined()
    expect(extractOfficialCid('https://115.com/storage/allfiles?cid=200')).toBe('200')
  })

  it('builds official drive URL remembering last official version and stay-official flag', () => {
    expect(getLastOfficialEntry()).toBe('classic')
    expect(buildOfficialDriveUrl()).toBe(`https://115.com/?cid=0&offset=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`)

    setLastOfficialEntry('modern')
    expect(getLastOfficialEntry()).toBe('modern')
    expect(buildOfficialDriveUrl()).toBe(`https://115.com/storage/allfiles?cid=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`)

    expect(buildOfficialDriveUrl({ cid: '888', entryKind: 'classic', stayOfficial: false }))
      .toBe('https://115.com/?cid=888&offset=0&mode=wangpan')
    expect(buildOfficialDriveUrl({ cid: '0', entryKind: 'modern', stayOfficial: true }))
      .toBe(`https://115.com/storage/allfiles?cid=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`)
  })
})

describe('evaluateDefaultEntry', () => {
  const baseCtx = {
    href: 'https://115.com/?cid=777&offset=0&mode=wangpan',
    isTopWindow: true,
    enabled: true,
    stayOfficial: false,
    lastRedirectAt: null,
    now: 10000,
  }

  it('ignores iframes and unrecognized URLs', () => {
    expect(evaluateDefaultEntry({ ...baseCtx, isTopWindow: false })).toEqual({ kind: 'ignore' })
    expect(evaluateDefaultEntry({ ...baseCtx, href: 'https://115.com/storage/activity' })).toEqual({ kind: 'ignore' })
  })

  it('only handles the bare site homepage when enabled and unblocked', () => {
    const home = { ...baseCtx, href: 'https://115.com/' }
    for (const change of [
      { enabled: false },
      { isTopWindow: false },
      { stayOfficial: true },
      { lastRedirectAt: home.now },
      { href: 'https://115.com/#activity' },
      { href: 'https://115.com/?mode=my_set' },
    ]) {
      expect(evaluateDefaultEntry({ ...home, ...change }).kind).not.toBe('redirect')
    }
  })

  it('redirects to Master with cid when enabled and unblocked', () => {
    expect(evaluateDefaultEntry(baseCtx)).toEqual({
      kind: 'redirect',
      entryKind: 'classic',
      targetUrl: `${MASTER_BASE_URL}/#/drive/all/777`,
    })
    expect(evaluateDefaultEntry({ ...baseCtx, href: 'https://115.com/storage' })).toEqual({
      kind: 'redirect',
      entryKind: 'modern',
      targetUrl: `${MASTER_BASE_URL}/#/drive`,
    })
  })

  it('honors one-time official intent even when default redirect is disabled', () => {
    expect(evaluateDefaultEntry({
      ...baseCtx,
      enabled: false,
      href: `https://115.com/storage/allfiles?cid=12&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`,
    })).toEqual({
      kind: 'stay-official',
      entryKind: 'modern',
      cleanUrl: 'https://115.com/storage/allfiles?cid=12&mode=wangpan',
    })
  })

  it('ignores when disabled without official intent', () => {
    expect(evaluateDefaultEntry({ ...baseCtx, enabled: false })).toEqual({ kind: 'ignore' })
  })

  it('stays on official when tab session stayOfficial is set', () => {
    expect(evaluateDefaultEntry({ ...baseCtx, stayOfficial: true })).toEqual({
      kind: 'stay-official',
      entryKind: 'classic',
    })
  })

  it('breaks redirect loops within 5 seconds and allows redirect once window expires', () => {
    expect(evaluateDefaultEntry({ ...baseCtx, lastRedirectAt: 10000, now: 10000 })).toEqual({
      kind: 'stay-official',
      entryKind: 'classic',
    })
    expect(evaluateDefaultEntry({ ...baseCtx, lastRedirectAt: 10000, now: 10000 + REDIRECT_LOOP_WINDOW_MS - 1 })).toEqual({
      kind: 'stay-official',
      entryKind: 'classic',
    })
    expect(evaluateDefaultEntry({ ...baseCtx, lastRedirectAt: 10000, now: 10000 + REDIRECT_LOOP_WINDOW_MS })).toEqual({
      kind: 'redirect',
      entryKind: 'classic',
      targetUrl: `${MASTER_BASE_URL}/#/drive/all/777`,
    })
    expect(evaluateDefaultEntry({ ...baseCtx, lastRedirectAt: 12000, now: 10000 })).toEqual({
      kind: 'redirect',
      entryKind: 'classic',
      targetUrl: `${MASTER_BASE_URL}/#/drive/all/777`,
    })
  })
})

describe('runtime storage helpers and runDefaultEntryRedirect', () => {
  it('reads defaultOpenMaster directly from localStorage and handles malformed data safely', () => {
    expect(readDefaultOpenMasterSetting()).toBe(false)
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: true }))
    expect(readDefaultOpenMasterSetting()).toBe(true)
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: 'true' }))
    expect(readDefaultOpenMasterSetting()).toBe(false)
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, '{broken')
    expect(readDefaultOpenMasterSetting()).toBe(false)
  })

  it('manages tab stay-official state in sessionStorage', () => {
    expect(isStayingOfficial()).toBe(false)
    markStayOfficial()
    expect(sessionStorage.getItem(STAY_OFFICIAL_SESSION_KEY)).toBe('1')
    expect(isStayingOfficial()).toBe(true)
    clearStayOfficial()
    expect(isStayingOfficial()).toBe(false)
  })

  it('routes direct visits to 115.com through the Space login guard without changing the last drive version', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: true }))
    setLastOfficialEntry('modern')
    const replaceLocation = vi.fn()
    expect(runDefaultEntryRedirect({ isTopWindow: true, stop: vi.fn(), replaceLocation })).toBe(true)
    expect(replaceLocation).toHaveBeenCalledWith(`${MASTER_BASE_URL}/#/login?redirect=/drive`)
    expect(getLastOfficialEntry()).toBe('modern')
  })

  it('uses the existing default entry and loop guard on mobile without recording a desktop drive version', () => {
    setLastOfficialEntry('modern')
    const replaceLocation = vi.fn()
    const runtime = {
      href: 'https://m.115.com/?ct=index',
      isTopWindow: true,
      now: 50000,
      stop: vi.fn(),
      replaceLocation,
    }

    expect(runDefaultEntryRedirect({ ...runtime, enabled: false })).toBe(false)
    expect(runDefaultEntryRedirect({ ...runtime, enabled: true, isTopWindow: false })).toBe(false)
    expect(runDefaultEntryRedirect({ ...runtime, enabled: true })).toBe(true)
    expect(runDefaultEntryRedirect({ ...runtime, enabled: true, now: 51000 })).toBe(false)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(`${MASTER_BASE_URL}/#/login?redirect=/drive`)
    expect(getLastOfficialEntry()).toBe('modern')
  })

  it('stays on mobile when the redirect guard cannot be stored', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })
    const replaceLocation = vi.fn()
    expect(runDefaultEntryRedirect({
      href: 'https://m.115.com/',
      isTopWindow: true,
      enabled: true,
      replaceLocation,
    })).toBe(false)
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('remembers last official entry kind even when default redirect is disabled', () => {
    window.history.replaceState(null, '', 'https://115.com/storage/allfiles?cid=42')
    const redirected = runDefaultEntryRedirect({ isTopWindow: true })

    expect(redirected).toBe(false)
    expect(localStorage.getItem(LAST_OFFICIAL_ENTRY_STORAGE_KEY)).toBe('modern')
  })

  it('consumes official intent, marks stay-official, and cleans URL with history.replaceState', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: true }))
    window.history.replaceState({ keep: true }, '', `https://115.com/?cid=55&offset=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`)
    const replaceLocation = vi.fn()

    const redirected = runDefaultEntryRedirect({
      isTopWindow: true,
      replaceLocation,
    })

    expect(redirected).toBe(false)
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(isStayingOfficial()).toBe(true)
    expect(window.location.href).toBe('https://115.com/?cid=55&offset=0&mode=wangpan')
    expect(window.history.state).toEqual({ keep: true })
  })

  it('records loop guard timestamp and calls stop() before location.replace() on redirect', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: true }))
    const callOrder: string[] = []
    const stop = vi.fn(() => callOrder.push('stop'))
    const replaceLocation = vi.fn(() => callOrder.push('replace'))

    const redirected = runDefaultEntryRedirect({
      href: 'https://115.com/storage/allfiles?cid=321',
      isTopWindow: true,
      now: 50000,
      stop,
      replaceLocation,
    })

    expect(redirected).toBe(true)
    expect(callOrder).toEqual(['stop', 'replace'])
    expect(replaceLocation).toHaveBeenCalledWith(`${MASTER_BASE_URL}/#/drive/all/321`)
    expect(sessionStorage.getItem(REDIRECT_GUARD_SESSION_KEY)).toBe('50000')
    expect(localStorage.getItem(LAST_OFFICIAL_ENTRY_STORAGE_KEY)).toBe('modern')

    const secondAttempt = runDefaultEntryRedirect({
      href: 'https://115.com/storage/allfiles?cid=321',
      isTopWindow: true,
      now: 51000,
      stop,
      replaceLocation,
    })
    expect(secondAttempt).toBe(false)
    expect(replaceLocation).toHaveBeenCalledTimes(1)
  })
})
