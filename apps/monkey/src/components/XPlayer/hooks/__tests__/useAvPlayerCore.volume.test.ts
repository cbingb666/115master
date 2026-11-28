// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '@/components/XPlayer/events'
import { Logger } from '@/utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

const engine = vi.hoisted(() => ({
  on: vi.fn(),
  load: vi.fn().mockResolvedValue(undefined),
  getStreams: vi.fn().mockResolvedValue([]),
  getDuration: vi.fn(() => 1000n),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  resume: vi.fn().mockResolvedValue(undefined),
  isSuspended: () => false,
  pause: vi.fn(),
  destroy: vi.fn().mockResolvedValue(undefined),
  resize: vi.fn(),
}))
vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
vi.mock('../playerCore/libmedia', async importOriginal => ({
  ...await importOriginal<typeof import('../playerCore/libmedia')>(),
  loadAvPlayerModule: async () => ({
    default: class {
      constructor() {
        return engine
      }
    },
    Events: {},
  }),
}))

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []

async function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useAvPlayerCore({
    rootProps: {},
    eventMitt: new EventMitt(),
    logger: new Logger('test'),
  } as PlayerContext))!
  cores.push(core)
  await core.init(document.createElement('div'))
  core.setAutoPlay(false)
  engine.setVolume.mockClear()
  return core
}

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
})

it('加载视频保留已设置的低音量', async () => {
  const core = await setup()
  core.setVolume(20)
  await core.load('https://example.com/movie.mkv')
  expect(engine.setVolume).toHaveBeenLastCalledWith(expect.closeTo(0.6))
})

it('静音期间调节音量保持无声，解除静音恢复新音量', async () => {
  const core = await setup()
  core.setVolume(20)
  core.setMute(true)
  engine.setVolume.mockClear()
  core.setVolume(40)
  await core.load('https://example.com/movie.mkv')
  expect(engine.setVolume).toHaveBeenCalled()
  expect(engine.setVolume.mock.calls.every(([volume]) => volume === 0)).toBe(true)
  core.setMute(false)
  expect(engine.setVolume).toHaveBeenLastCalledWith(expect.closeTo(1.2))
})

it.each([
  [0, false, 0],
  [100, false, 3],
  [20, true, 0],
  [0, true, 0],
  [100, true, 0],
])('音量 %s、静音 %s 初始化正确', async (volume, muted, expected) => {
  const core = await setup()
  core.setVolume(Number(volume))
  core.setMute(Boolean(muted))
  await core.load('https://example.com/movie.mkv')
  expect(engine.setVolume).toHaveBeenLastCalledWith(expected)
})
