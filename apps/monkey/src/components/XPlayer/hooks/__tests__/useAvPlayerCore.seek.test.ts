// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

const boundary = vi.hoisted(() => {
  const handlers = new Map<string, () => void>()
  return {
    handlers,
    engine: {
      listeners: {},
      on: vi.fn((event: string, handler: () => void) => handlers.set(event, handler)),
      seek: vi.fn<() => Promise<void>>(),
      play: vi.fn(async () => { handlers.get('playing')?.() }),
      pause: vi.fn(async () => { handlers.get('paused')?.() }),
      getSelectedVideoStreamId: () => 0,
      getSelectedSubtitleStreamId: () => 0,
      destroy: vi.fn(async () => {}),
    },
  }
})
vi.mock('@libmedia/avplayer', () => ({ Events: { PLAYING: 'playing', PAUSED: 'paused' } }))
vi.mock('@/utils/loadESM', () => ({
  loadESM: async () => class {
    constructor() {
      return boundary.engine
    }
  },
}))

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  boundary.handlers.clear()
  boundary.engine.seek.mockImplementation(async () => {
    boundary.handlers.get('playing')?.()
  })
})
afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  vi.clearAllTimers()
  vi.useRealTimers()
})

async function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useAvPlayerCore({
    logger: xPlayerLogger,
    rootProps: {},
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext))!
  cores.push(core)
  await core.init(document.createElement('div'))
  return core
}

function pendingSeek() {
  let resolve!: () => void
  const pending = new Promise<void>(finish => resolve = finish)
  boundary.engine.seek.mockImplementationOnce(async () => {
    await pending
    boundary.handlers.get('playing')?.()
  })
  return resolve
}

it('从暂停或结尾跳转后保持暂停，即使解码器自行开始播放', async () => {
  const core = await setup()
  await core.seek(10)
  expect(core.paused.value).toBe(true)
  expect(boundary.engine.pause).toHaveBeenCalledOnce()
})

it.each([false, true])('跳转等待期间遵循用户最新的暂停意图：%s', async (paused) => {
  const core = await setup()
  const finish = pendingSeek()
  const seeking = core.seek(10)
  await core.play()
  if (paused)
    await core.pause()
  boundary.engine.pause.mockClear()
  finish()
  await seeking
  expect(core.paused.value).toBe(paused)
  expect(boundary.engine.pause).toHaveBeenCalledTimes(paused ? 1 : 0)
})

it('销毁后旧跳转结束不能再操作解码器', async () => {
  const core = await setup()
  const finish = pendingSeek()
  const seeking = core.seek(10)
  await core.destroy()
  boundary.engine.pause.mockClear()
  finish()
  await seeking
  expect(boundary.engine.pause).not.toHaveBeenCalled()
})
