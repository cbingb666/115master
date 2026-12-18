import { beforeEach, expect, it, vi } from 'vitest'

const installation = vi.hoisted(() => ({
  script: { version: '' },
  record: undefined as unknown,
}))
vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: { script: installation.script },
  GM_getValue: () => installation.record,
  GM_setValue: (_key: string, value: unknown) => installation.record = value,
}))

async function start(version: string) {
  vi.resetModules()
  installation.script.version = version
  return import('../version')
}

beforeEach(() => {
  installation.record = undefined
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

it('distinguishes a pre-release from the stable tag', async () => {
  expect((await start('1.2.3-rc.9')).pendingUpdate()).toBe(false)
  expect((await start('1.2.3-rc.10')).pendingUpdate()).toBe(true)
  expect((await start('1.2.3')).pendingUpdate()).toBe(true)
  expect((await start('1.2.3-rc.11')).pendingUpdate()).toBe(false)
})
