import type { CdnModuleLoaderFn, CdnUrl } from './index.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertExactVersion,
  CDN_BASE_URL,
  CDN_HOST,
  createCdnBlobModuleLoader,
  createCdnModuleLoader,
  EXTERNAL_CDN_ASSETS,
  githubCdnUrl,
  isCdnUrl,
  isJsDelivrHost,
  npmCdnUrl,
  withSriHash,
} from './index.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('cdn origins', () => {
  it('exposes canonical fastly jsDelivr constants and external assets', () => {
    expect(CDN_HOST).toBe('fastly.jsdelivr.net')
    expect(CDN_BASE_URL).toBe('https://fastly.jsdelivr.net')
    expect(EXTERNAL_CDN_ASSETS.mediaPipeSkinModel).toBe(
      'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
    )
  })

  it.each([
    'https://fastly.jsdelivr.net/npm/chardet@2.2.0/+esm',
    'https://FASTLY.JSDELIVR.NET/gh/cbingb666/115master@cdn-v2.2.1/115master.vendor.js',
    'https://fastly.jsdelivr.net:443/npm/@cbingb666/libmedia@1.3.4/avplayer.js?foo=1#bar',
  ])('isCdnUrl accepts %s', (url) => {
    expect(isCdnUrl(url)).toBe(true)
  })

  it.each([
    'https://cdn.jsdelivr.net/npm/chardet@2.2.0/+esm',
    'http://fastly.jsdelivr.net/npm/chardet@2.2.0/+esm',
    'https://fastly.jsdelivr.net:8443/npm/chardet@2.2.0/+esm',
    'https://fastly.jsdelivr.net.evil.com/npm/chardet@2.2.0/+esm',
    'https://evilfastly.jsdelivr.net/npm/chardet@2.2.0/+esm',
    'not-a-url',
    '',
  ])('isCdnUrl rejects %j', (url) => {
    expect(isCdnUrl(url)).toBe(false)
  })

  it.each([
    'fastly.jsdelivr.net',
    'cdn.jsdelivr.net',
    'gcore.jsdelivr.net',
    'testingcf.jsdelivr.net',
    'sub.cdn.jsdelivr.net',
    'FASTLY.JSDELIVR.NET',
  ])('isJsDelivrHost accepts %s', (host) => {
    expect(isJsDelivrHost(host)).toBe(true)
  })

  it.each([
    'jsdelivr.net',
    '.jsdelivr.net',
    '..jsdelivr.net',
    'bad..jsdelivr.net',
    '-bad.jsdelivr.net',
    'bad-.jsdelivr.net',
    'eviljsdelivr.net',
    'fastly.jsdelivr.net.evil.com',
    'fastly.jsdelivr.net:443',
    ' fastly.jsdelivr.net',
    '',
  ])('isJsDelivrHost rejects %j', (host) => {
    expect(isJsDelivrHost(host)).toBe(false)
  })
})

describe('assertExactVersion', () => {
  it.each([
    '0.0.0',
    '1.2.3',
    '10.20.30',
    '1.2.3-alpha.1',
    '1.2.3-beta.0',
    '1.2.3-rc.1+build.123',
  ])('accepts exact semver %s', (version) => {
    expect(assertExactVersion(version, 'pkg')).toBe(version)
  })

  it.each([
    '^1.2.3',
    '~1.2.3',
    '*',
    'latest',
    'next',
    '>=1.2.3',
    '>1.2.3',
    '<=1.2.3',
    '<2.0.0',
    '=1.2.3',
    '1.2.x',
    '1.2',
    '1',
    '1.2.3 || 2.0.0',
    ' 1.2.3',
    '1.2.3 ',
    'v1.2.3',
    '01.2.3',
    'workspace:*',
    '1.2.3/injected',
    '',
  ])('rejects non-exact version %j', (version) => {
    expect(() => assertExactVersion(version)).toThrow(/Expected exact semver version/)
    expect(() => assertExactVersion(version, 'hls.js')).toThrow(`hls.js@${version}`)
  })
})

describe('cdn URL builders', () => {
  it('builds npm CDN URLs for unscoped and scoped packages', () => {
    expect(npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: '+esm' }))
      .toBe('https://fastly.jsdelivr.net/npm/chardet@2.2.0/+esm')
    expect(npmCdnUrl({ pkg: '@cbingb666/libmedia', version: '1.3.4' }))
      .toBe('https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4')
    expect(npmCdnUrl({ pkg: '@cbingb666/libmedia', version: '1.3.4', path: '/avplayer.js' }))
      .toBe('https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4/avplayer.js')
    expect(npmCdnUrl({ pkg: '@cbingb666/libmedia', version: '1.3.4', path: '/' }))
      .toBe('https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4')
  })

  it('uses custom baseUrl when non-empty and strips trailing slashes', () => {
    expect(npmCdnUrl({
      pkg: '@cbingb666/libmedia',
      version: '^1.3.4',
      path: 'avplayer.js',
      baseUrl: '/local/libmedia///',
    })).toBe('/local/libmedia/avplayer.js')

    expect(npmCdnUrl({
      pkg: '@cbingb666/libmedia',
      version: '1.3.4',
      baseUrl: 'http://127.0.0.1:4173/libmedia/',
    })).toBe('http://127.0.0.1:4173/libmedia')

    expect(npmCdnUrl({
      pkg: '@cbingb666/libmedia',
      version: '1.3.4',
      baseUrl: '/',
    })).toBe('/')

    expect(npmCdnUrl({
      pkg: '@cbingb666/libmedia',
      version: '1.3.4',
      path: 'avplayer.js',
      baseUrl: '/',
    })).toBe('/avplayer.js')

    expect(npmCdnUrl({
      pkg: '@cbingb666/libmedia',
      version: '1.3.4',
      path: '/',
      baseUrl: '///',
    })).toBe('/')
  })

  it('falls back to CDN_BASE_URL when baseUrl is empty and validates version, pkg, and path', () => {
    expect(npmCdnUrl({
      pkg: 'chardet',
      version: '2.2.0',
      path: '+esm',
      baseUrl: '',
    })).toBe('https://fastly.jsdelivr.net/npm/chardet@2.2.0/+esm')

    expect(() => npmCdnUrl({ pkg: 'hls.js', version: '^1.6.15', path: 'dist/hls.mjs' }))
      .toThrow('hls.js@^1.6.15')

    for (const invalidPkg of [
      '',
      'bad/pkg',
      '@',
      '@scope',
      '@scope/',
      '@scope/a/b',
      'chardet@2.2.0',
      '@cbingb666/libmedia@1.3.4',
      'chardet?foo=1',
      'chardet#hash',
      '..',
      '@../libmedia',
      '@cbingb666/..',
    ]) {
      expect(() => npmCdnUrl({ pkg: invalidPkg, version: '1.0.0' }))
        .toThrow(/Invalid CDN package name/)
    }

    for (const invalidPath of ['../secret.js', 'dist/../../secret.js', 'file.js?x=1', 'file.js#frag']) {
      expect(() => npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: invalidPath }))
        .toThrow(/Invalid CDN path/)
    }
  })

  it('builds GitHub CDN URLs', () => {
    expect(githubCdnUrl({
      owner: 'cbingb666',
      repo: '115master',
      ref: 'cdn-v2.2.1',
      path: '115master.vendor.js',
    })).toBe('https://fastly.jsdelivr.net/gh/cbingb666/115master@cdn-v2.2.1/115master.vendor.js')

    expect(githubCdnUrl({
      owner: 'gfriends',
      repo: 'gfriends',
      ref: 'latest',
      path: '/Filetree.json',
    })).toBe('https://fastly.jsdelivr.net/gh/gfriends/gfriends@latest/Filetree.json')

    expect(githubCdnUrl({
      owner: 'cbingb666',
      repo: '115master',
      ref: 'release/v2',
    })).toBe('https://fastly.jsdelivr.net/gh/cbingb666/115master@release/v2')

    expect(() => githubCdnUrl({ owner: 'bad/owner', repo: '115master', ref: 'main' }))
      .toThrow(/Invalid CDN GitHub owner/)
    expect(() => githubCdnUrl({ owner: '..', repo: '115master', ref: 'main' }))
      .toThrow(/Invalid CDN GitHub owner/)
    expect(() => githubCdnUrl({ owner: 'cbingb666', repo: '', ref: 'main' }))
      .toThrow(/Invalid CDN GitHub repo/)
    expect(() => githubCdnUrl({ owner: 'cbingb666', repo: '115master@evil', ref: 'main' }))
      .toThrow(/Invalid CDN GitHub repo/)
    for (const invalidRef of ['bad ref', 'main@1', 'main?x=1', 'main#frag', 'release/../main', '/main', 'main/']) {
      expect(() => githubCdnUrl({ owner: 'cbingb666', repo: '115master', ref: invalidRef }))
        .toThrow(/Invalid CDN GitHub ref/)
    }
  })

  it('appends SRI sha256 hashes and rejects invalid digests or existing fragments', () => {
    const vendorUrl = githubCdnUrl({
      owner: 'cbingb666',
      repo: '115master',
      ref: 'cdn-v2.2.1',
      path: '115master.vendor.js',
    })
    const digest = 'yQZPKztKJocZH0Uo3uQuzAZ980vZnFbjTrU4eU3kz7g='
    const signedUrl = withSriHash(vendorUrl, digest)

    expect(signedUrl).toBe(
      `https://fastly.jsdelivr.net/gh/cbingb666/115master@cdn-v2.2.1/115master.vendor.js#sha256-${digest}`,
    )

    expect(() => withSriHash(vendorUrl, '')).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, 'dGVzdA==')).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, 'a'.repeat(64))).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, digest.slice(0, -1))).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, `${digest}=`)).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, `sha256-${digest}`)).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, 'abc#def')).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(vendorUrl, 'abc def')).toThrow(/Invalid SHA-256 base64 digest/)
    expect(() => withSriHash(signedUrl, digest)).toThrow(/already contains a fragment/)
  })
})

describe('createCdnModuleLoader', () => {
  it('deduplicates concurrent calls and caches resolved modules', async () => {
    let resolveLoad!: (value: { ok: boolean }) => void
    const load = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => {
      resolveLoad = resolve
    }))
    const moduleUrl = npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: '+esm' })
    const loader = createCdnModuleLoader({
      pkgName: 'chardet',
      moduleUrl,
      load,
    })

    const first = loader()
    const second = loader()
    expect(first).toBe(second)
    expect(load).toHaveBeenCalledExactlyOnceWith({
      pkgName: 'chardet',
      moduleUrl,
    })

    const expected = { ok: true }
    resolveLoad(expected)
    await expect(first).resolves.toBe(expected)
    await expect(loader()).resolves.toBe(expected)
    expect(load).toHaveBeenCalledOnce()
  })

  it('clears cache on failure and appends retry fragments on subsequent attempts', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('network 1'))
      .mockRejectedValueOnce(new Error('network 2'))
      .mockResolvedValueOnce({ ready: true })

    const baseUrl = npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: '+esm' })
    const loader = createCdnModuleLoader<{ ready: boolean }>({
      pkgName: 'chardet',
      moduleUrl: () => baseUrl,
      load,
    })

    await expect(loader()).rejects.toThrow('network 1')
    await expect(loader()).rejects.toThrow('network 2')
    await expect(loader()).resolves.toEqual({ ready: true })
    await expect(loader()).resolves.toEqual({ ready: true })

    expect(load).toHaveBeenCalledTimes(3)
    expect(load).toHaveBeenNthCalledWith(1, {
      pkgName: 'chardet',
      moduleUrl: baseUrl,
    })
    expect(load).toHaveBeenNthCalledWith(2, {
      pkgName: 'chardet',
      moduleUrl: `${baseUrl}#115master-retry=1`,
    })
    expect(load).toHaveBeenNthCalledWith(3, {
      pkgName: 'chardet',
      moduleUrl: `${baseUrl}#115master-retry=2`,
    })
  })

  it('preserves existing URL fragments when appending retry markers', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce({ ok: true })

    const signedUrl = withSriHash(
      npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: '+esm' }),
      'yQZPKztKJocZH0Uo3uQuzAZ980vZnFbjTrU4eU3kz7g=',
    )
    const loader = createCdnModuleLoader<{ ok: boolean }>({
      pkgName: 'chardet',
      moduleUrl: signedUrl,
      load,
    })

    await expect(loader()).rejects.toThrow('fail')
    await expect(loader()).resolves.toEqual({ ok: true })
    expect(load).toHaveBeenNthCalledWith(2, {
      pkgName: 'chardet',
      moduleUrl: `${signedUrl}&115master-retry=1`,
    })
  })

  it('uses local loader when provided without calling remote or lazy moduleUrl', async () => {
    const moduleUrl = vi.fn(() => npmCdnUrl({ pkg: 'chardet', version: '2.2.0', path: '+esm' }))
    const load = vi.fn()
    const local = vi.fn().mockResolvedValue({ source: 'local' })

    const loader = createCdnModuleLoader({
      pkgName: 'chardet',
      moduleUrl,
      local,
      load,
    })

    await expect(loader()).resolves.toEqual({ source: 'local' })
    await expect(loader()).resolves.toEqual({ source: 'local' })
    expect(local).toHaveBeenCalledOnce()
    expect(load).not.toHaveBeenCalled()
    expect(moduleUrl).not.toHaveBeenCalled()
  })

  it('defaults to dynamic import when no custom load function is passed', async () => {
    const dataUrl = 'data:text/javascript,export const answer = 42' as CdnUrl
    const loader = createCdnModuleLoader<{ answer: number }>({
      pkgName: 'inline-test',
      moduleUrl: dataUrl,
    })

    const mod = await loader()
    expect(mod.answer).toBe(42)
  })
})

describe('createCdnBlobModuleLoader', () => {
  it('fetches with integrity and credentials: omit, caches by loader and URL, and retains Blob URL on success', async () => {
    const integrity = 'sha256-yQZPKztKJocZH0Uo3uQuzAZ980vZnFbjTrU4eU3kz7g='
    let blobSeq = 0
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:module-${++blobSeq}`)
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => new Response('export default {}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const loadModuleA = vi.fn(async () => ({ id: 'a' })) as unknown as CdnModuleLoaderFn
    const loadModuleB = vi.fn(async () => ({ id: 'b' })) as unknown as CdnModuleLoaderFn

    const loader = createCdnBlobModuleLoader<{ id: string }>({
      pkgName: '@cbingb666/libmedia',
      integrity,
      resolveUrl: baseUrl => npmCdnUrl({
        pkg: '@cbingb666/libmedia',
        version: '1.3.4',
        path: 'avplayer.js',
        baseUrl,
      }),
    })

    const [first, second] = await Promise.all([
      loader({ loadModule: loadModuleA }),
      loader({ loadModule: loadModuleA }),
    ])
    expect(first).toBe(second)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4/avplayer.js',
      { credentials: 'omit', integrity },
    )
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(loadModuleA).toHaveBeenCalledExactlyOnceWith({
      pkgName: '@cbingb666/libmedia',
      moduleUrl: 'blob:module-1',
    })
    expect(revokeObjectURL).not.toHaveBeenCalled()

    // Different baseUrl creates an independent cache entry
    await loader({ baseUrl: '/local/libmedia/', loadModule: loadModuleA })
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/local/libmedia/avplayer.js',
      { credentials: 'omit', integrity },
    )

    // Same normalized URL with trailing slash variation hits cache
    await loader({ baseUrl: '/local/libmedia', loadModule: loadModuleA })
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Different loadModule function has its own WeakMap cache bucket
    await loader({ loadModule: loadModuleB })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(loadModuleB).toHaveBeenCalledExactlyOnceWith({
      pkgName: '@cbingb666/libmedia',
      moduleUrl: 'blob:module-3',
    })
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('omits integrity from fetch init when not configured and honors custom credentials', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:custom-creds')
    const fetchMock = vi.fn(async () => new Response('export {}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const loadModule = vi.fn(async () => ({ ok: true })) as unknown as CdnModuleLoaderFn

    const loader = createCdnBlobModuleLoader<{ ok: boolean }>({
      pkgName: 'example',
      credentials: 'same-origin',
      resolveUrl: baseUrl => npmCdnUrl({ pkg: 'example', version: '1.0.0', path: 'index.js', baseUrl }),
    })

    await loader({ loadModule })
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://fastly.jsdelivr.net/npm/example@1.0.0/index.js',
      { credentials: 'same-origin' },
    )
  })

  it('revokes Blob URL and clears cache when loadModule fails so next call retries', async () => {
    let blobSeq = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:retry-${++blobSeq}`)
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => new Response('export {}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const loadModule = vi.fn()
      .mockRejectedValueOnce(new Error('module execution failed'))
      .mockResolvedValueOnce({ recovered: true }) as unknown as CdnModuleLoaderFn

    const loader = createCdnBlobModuleLoader<{ recovered: boolean }>({
      pkgName: '@cbingb666/libmedia',
      resolveUrl: baseUrl => npmCdnUrl({
        pkg: '@cbingb666/libmedia',
        version: '1.3.4',
        path: 'avplayer.js',
        baseUrl,
      }),
    })

    await expect(loader({ loadModule })).rejects.toThrow('module execution failed')
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:retry-1')

    await expect(loader({ loadModule })).resolves.toEqual({ recovered: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenCalledOnce()
  })

  it('clears cache and throws HTTP error on non-OK response without calling loadModule', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:ok')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('export {}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const loadModule = vi.fn(async () => ({ ok: true })) as unknown as CdnModuleLoaderFn

    const loader = createCdnBlobModuleLoader<{ ok: boolean }>({
      pkgName: '@cbingb666/libmedia',
      resolveUrl: baseUrl => npmCdnUrl({
        pkg: '@cbingb666/libmedia',
        version: '1.3.4',
        path: 'avplayer.js',
        baseUrl,
      }),
    })

    await expect(loader({ loadModule })).rejects.toThrow('HTTP 503')
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(loadModule).not.toHaveBeenCalled()

    await expect(loader({ loadModule })).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
