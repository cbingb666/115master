// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import {
  buildMagnetBookmarklet,
  buildMagnetProbeUri,
  buildMagnetRelayUrl,
  buildSpaceOfflineUrl,
  detectMagnetEnvironment,
  isMagnetRelayHref,
  MAGNET_HANDLER_URL,
  MAGNET_MIGRATED_QUERY_KEY,
  MAGNET_SCHEME,
  parseMagnetProbeId,
  readOfflineLandingQuery,
  registerMagnetProtocol,
  stripOfflineLandingQuery,
  unregisterMagnetProtocol,
} from '../protocol'

describe('magnet protocol boundary helpers', () => {
  it('registers and unregisters only in top-level https://115.com secure context using exact legacy template URL', () => {
    const registerProtocolHandler = vi.fn()
    const unregisterProtocolHandler = vi.fn()
    const base = {
      navigator: { registerProtocolHandler, unregisterProtocolHandler },
      location: { origin: 'https://115.com' },
      isSecureContext: true,
      isTopWindow: true,
    }

    expect(registerMagnetProtocol(base)).toEqual({ status: 'ok' })
    expect(registerProtocolHandler).toHaveBeenCalledExactlyOnceWith(MAGNET_SCHEME, MAGNET_HANDLER_URL)
    expect(MAGNET_HANDLER_URL).toBe('https://115.com/web/lixian/master/magnet/?url=%s')

    expect(unregisterMagnetProtocol(base)).toEqual({ status: 'ok' })
    expect(unregisterProtocolHandler).toHaveBeenCalledExactlyOnceWith(MAGNET_SCHEME, MAGNET_HANDLER_URL)

    expect(registerMagnetProtocol({ ...base, location: { origin: 'https://dl.115cdn.net' } })).toEqual({
      status: 'invalid-context',
      reason: 'wrong-origin',
    })
    expect(registerMagnetProtocol({ ...base, isTopWindow: false })).toEqual({
      status: 'invalid-context',
      reason: 'not-top-window',
    })
    expect(registerMagnetProtocol({ ...base, isSecureContext: false })).toEqual({
      status: 'invalid-context',
      reason: 'insecure-context',
    })
    expect(registerMagnetProtocol({ ...base, navigator: {} })).toEqual({ status: 'unsupported' })
    expect(unregisterMagnetProtocol({ ...base, navigator: { registerProtocolHandler } })).toEqual({
      status: 'unsupported',
    })

    const error = new DOMException('Blocked', 'SecurityError')
    const failing = vi.fn(() => {
      throw error
    })
    expect(registerMagnetProtocol({ ...base, navigator: { registerProtocolHandler: failing } })).toEqual({
      status: 'failed',
      error,
    })
    expect(unregisterMagnetProtocol({ ...base, navigator: { unregisterProtocolHandler: failing } })).toEqual({
      status: 'failed',
      error,
    })
  })

  it('matches only exact magnet relay paths on https://115.com so MASTER and MAGNET stay mutually exclusive', () => {
    expect(isMagnetRelayHref('https://115.com/web/lixian/master/magnet/?url=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc')).toBe(true)
    expect(isMagnetRelayHref('https://115.com/web/lixian/master/magnet?url=test')).toBe(true)
    expect(isMagnetRelayHref('https://115.com/web/lixian/master/magnet/')).toBe(true)
    expect(isMagnetRelayHref('https://115.com/web/lixian/master/#/drive')).toBe(false)
    expect(isMagnetRelayHref('https://115.com/web/lixian/master/magnet-extra/')).toBe(false)
    expect(isMagnetRelayHref('https://dl.115cdn.net/web/lixian/master/magnet/?url=x')).toBe(false)
    expect(isMagnetRelayHref('not-a-url')).toBe(false)
  })

  it('builds a harmless probe magnet URI without xt infohash and round-trips valid probe ids', () => {
    const probeId = '12345678-1234-4123-8123-123456789abc'
    const uri = buildMagnetProbeUri(probeId)
    expect(uri).toMatch(/^magnet:\?/)
    expect(uri).not.toContain('xt=')
    expect(parseMagnetProbeId(uri)).toBe(probeId)

    expect(parseMagnetProbeId('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567')).toBeNull()
    expect(parseMagnetProbeId('magnet:?x.115master_probe=bad')).toBeNull()
    expect(parseMagnetProbeId('https://115.com/?x.115master_probe=12345678-1234-4123-8123-123456789abc')).toBeNull()
  })

  it('preserves full magnet parameters including dn-before-xt, trackers, and hybrid bt v2 hashes across URL encoding', () => {
    const magnet = `magnet:?dn=Sample+Movie+%E6%B5%8B%E8%AF%95&xt=urn:btmh:1220${'ab'.repeat(32)}&xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A6969%2Fannounce`

    const spaceUrl = buildSpaceOfflineUrl(magnet, { migrated: true })
    const hashQuery = new URLSearchParams(spaceUrl.split('?')[1]!)
    expect(spaceUrl).toContain('/#/drive?')
    expect(hashQuery.get('offline_url')).toBe(magnet)
    expect(hashQuery.get(MAGNET_MIGRATED_QUERY_KEY)).toBe('1')
    expect(hashQuery.has('dn')).toBe(false)
    expect(hashQuery.has('tr')).toBe(false)
    expect(hashQuery.has('xt')).toBe(false)

    const parsed = readOfflineLandingQuery(Object.fromEntries(hashQuery.entries()))
    expect(parsed).toEqual({ offlineUrl: magnet, migrated: true })

    const stripped = stripOfflineLandingQuery({
      offline_url: magnet,
      [MAGNET_MIGRATED_QUERY_KEY]: '1',
      page: '2',
      tags: '10',
    })
    expect(stripped).toEqual({ page: '2', tags: '10' })

    const relayUrl = buildMagnetRelayUrl(magnet)
    expect(new URL(relayUrl).searchParams.get('url')).toBe(magnet)
  })

  it.each([
    ['Chrome on Windows', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', platform: 'Win32', registerProtocolHandler: vi.fn(), unregisterProtocolHandler: vi.fn() }, { browser: 'chrome', os: 'windows', canRegister: true, canUnregister: true }],
    ['HeadlessChrome on Linux', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/143.0.7499.4 Safari/537.36', platform: 'Linux x86_64', registerProtocolHandler: vi.fn(), unregisterProtocolHandler: vi.fn() }, { browser: 'chrome', os: 'linux', canRegister: true, canUnregister: true }],
    ['Chromium via userAgentData brands', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Safari/537.36', userAgentData: { platform: 'Linux', brands: [{ brand: 'Chromium' }] }, registerProtocolHandler: vi.fn(), unregisterProtocolHandler: vi.fn() }, { browser: 'chrome', os: 'linux', canRegister: true, canUnregister: true }],
    ['Edge on Windows', { userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0', platform: 'Win32', registerProtocolHandler: vi.fn(), unregisterProtocolHandler: vi.fn() }, { browser: 'edge', os: 'windows', canRegister: true, canUnregister: true }],
    ['115Browser on macOS', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/125.0.0.0 115Browser/36.0.0 Safari/537.36', platform: 'MacIntel', registerProtocolHandler: vi.fn(), unregisterProtocolHandler: vi.fn() }, { browser: 'browser115', os: 'macos', canRegister: true, canUnregister: true }],
    ['Firefox on Linux', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0', platform: 'Linux x86_64', registerProtocolHandler: vi.fn() }, { browser: 'firefox', os: 'linux', canRegister: true, canUnregister: false }],
    ['Safari on macOS', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15', platform: 'MacIntel' }, { browser: 'safari', os: 'macos', canRegister: false, canUnregister: false }],
  ])('detects browser and OS capabilities accurately (%s)', (_, nav, expected) => {
    const env = detectMagnetEnvironment({
      navigator: nav,
      location: { origin: 'https://115.com' },
      isSecureContext: true,
      isTopWindow: true,
    })
    expect(env).toMatchObject(expected)
  })

  it('builds a valid javascript bookmarklet targeting the Space offline download entry directly', () => {
    const bookmarklet = buildMagnetBookmarklet()
    expect(bookmarklet.startsWith('javascript:')).toBe(true)
    expect(bookmarklet).toContain('https://115.com/web/lixian/master/#/drive?offline_url=')
  })
})
