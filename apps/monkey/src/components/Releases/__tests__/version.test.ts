import { beforeEach, expect, it, vi } from 'vitest'

const installation = vi.hoisted(() => ({
  script: { version: '' },
  record: undefined as unknown,
  getValue: vi.fn(),
  setValue: vi.fn(),
}))
vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: { script: installation.script },
  GM_getValue: (...args: unknown[]) => {
    installation.getValue(...args)
    return installation.record
  },
  GM_setValue: (_key: string, value: unknown) => {
    installation.setValue(_key, value)
    installation.record = value
  },
}))

async function start(version: string) {
  vi.resetModules()
  installation.script.version = version
  return import('../version')
}

beforeEach(() => {
  installation.record = undefined
  installation.getValue.mockClear()
  installation.setValue.mockClear()
})

it('silently establishes a baseline, retries a skipped update, and never replays it after rollback', async () => {
  expect((await start('1.9.1')).pendingUpdate()).toBe(false)
  expect((await start('1.10.0')).pendingUpdate()).toBe(true)
  const retry = await start('1.10.0')
  expect(retry.pendingUpdate()).toBe(true)
  retry.markCurrentSeen()
  expect((await start('1.9.2')).pendingUpdate()).toBe(false)
  expect((await start('1.10.0')).pendingUpdate()).toBe(false)
})

it('discards skipped versions and ignores stale tabs when a later release is pending', async () => {
  expect((await start('1.1.1')).pendingUpdate()).toBe(false)
  const stale = await start('2.0.0')
  expect(stale.pendingUpdate()).toBe(true)
  const current = await start('3.1.0')
  expect(current.pendingUpdate()).toBe(true)
  stale.markCurrentSeen()
  expect(current.pendingUpdate()).toBe(true)
  expect(stale.pendingUpdate()).toBe(false)
  current.markCurrentSeen()
  expect(current.pendingUpdate()).toBe(false)
})

it('skips pre-release versions without reading or overwriting the saved stable release record', async () => {
  const prBeforeBaseline = await start('2.2.2-pr.481.522')
  expect(prBeforeBaseline.pendingUpdate()).toBe(false)
  prBeforeBaseline.markCurrentSeen()
  expect(installation.getValue).not.toHaveBeenCalled()
  expect(installation.setValue).not.toHaveBeenCalled()
  expect(installation.record).toBeUndefined()

  expect((await start('2.2.1')).pendingUpdate()).toBe(false)
  expect(installation.record).toEqual({ version: '2.2.1', pending: false })

  installation.getValue.mockClear()
  installation.setValue.mockClear()

  const prBuild = await start('2.2.2-pr.481.522')
  expect(prBuild.pendingUpdate()).toBe(false)
  prBuild.markCurrentSeen()
  expect((await start('2.2.2-rc.1')).pendingUpdate()).toBe(false)
  expect(installation.getValue).not.toHaveBeenCalled()
  expect(installation.setValue).not.toHaveBeenCalled()
  expect(installation.record).toEqual({ version: '2.2.1', pending: false })

  expect((await start('2.2.2')).pendingUpdate()).toBe(true)
})

it('still treats a stable release as newer than a legacy saved pre-release record', async () => {
  installation.record = { version: '1.2.3-rc.9', pending: false }
  expect((await start('1.2.3')).pendingUpdate()).toBe(true)
})

it('skips preview canary builds without touching saved stable release state and identifies preview channel cleanly', async () => {
  expect((await start('2.3.1')).pendingUpdate()).toBe(false)
  expect(installation.record).toEqual({ version: '2.3.1', pending: false })

  installation.getValue.mockClear()
  installation.setValue.mockClear()

  const canary = await start('2.3.2-canary.42')
  expect(canary.pendingUpdate()).toBe(false)
  canary.markCurrentSeen()
  expect(installation.getValue).not.toHaveBeenCalled()
  expect(installation.setValue).not.toHaveBeenCalled()
  expect(installation.record).toEqual({ version: '2.3.1', pending: false })

  expect(canary.isPreviewVersion('2.3.2-canary.42')).toBe(true)
  expect(canary.isPreviewVersion('2.3.1')).toBe(false)
  expect(canary.isPreviewVersion('2.3.2-pr.481.522')).toBe(false)
  expect(canary.isPreviewVersion('2.3.2-canary.0')).toBe(false)

  expect(canary.isCurrentRelease({ tag_name: 'preview' }, '2.3.2-canary.42')).toBe(true)
  expect(canary.isCurrentRelease({ tag_name: 'preview' }, '2.3.1')).toBe(false)
  expect(canary.isCurrentRelease({ tag_name: 'preview' }, '2.3.2-pr.481.522')).toBe(false)
  expect(canary.isCurrentRelease({ tag_name: 'v2.3.1' }, '2.3.1')).toBe(true)
  expect(canary.isCurrentRelease({ tag_name: 'v2.3.1' }, '2.3.2-canary.42')).toBe(false)
  expect(canary.releaseLabel({ tag_name: 'preview' })).toBe('预览版')
  expect(canary.releaseLabel({ tag_name: 'v2.3.1' })).toBe('v2.3.1')
})
