// @vitest-environment jsdom
import type { AvPlayerRuntimeInfo } from '../../hooks/playerCore/avPlayerRuntimeInfo'
import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { EventMitt } from '../../events'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { useVideoColor } from '../useVideoColor'

it('shows default-zero beauty settings only while the attached source supports smoothing and resets to zero', async () => {
  const host = document.createElement('div')
  const canvas = document.createElement('canvas')
  const video = document.createElement('video')
  const core = reactive({
    type: PlayerCoreType.AvPlayer,
    runtimeInfo: undefined as AvPlayerRuntimeInfo | undefined,
    getRenderElement: () => host.querySelector('canvas, video'),
  })
  const playerCore = shallowRef(core)
  const context = {
    playerCore,
    refs: { playerElementRef: shallowRef(host) },
    rootPropsVm: { disabledHDR: ref(false) },
    eventMitt: new EventMitt(),
    logger: { sub: () => ({ warn: vi.fn() }) },
  } as unknown as PlayerContext
  const scope = effectScope()
  try {
    const { beauty, isModified, reset } = scope.run(() => useVideoColor(context))!
    expect(beauty.supported.value).toBe(false)
    expect(beauty.mode.value).toBe('guided')
    expect(beauty.smoothing.value).toBe(0)
    expect(isModified.value).toBe(false)

    host.append(canvas)
    await nextTick()
    expect(beauty.supported.value).toBe(false)

    core.runtimeInfo = { mode: 'custom', videoRenderer: 'webgpu', workers: { videoRenderer: true } }
    await nextTick()
    expect(beauty.supported.value).toBe(true)
    expect(beauty.smoothing.value).toBe(0)

    beauty.setSmoothing(0.4)
    expect(beauty.smoothing.value).toBe(0.4)
    expect(isModified.value).toBe(true)

    beauty.setMode('gan')
    reset()
    expect(beauty.mode.value).toBe('guided')
    expect(beauty.smoothing.value).toBe(0)
    expect(isModified.value).toBe(false)

    core.runtimeInfo = { mode: 'custom', videoRenderer: 'webgpu', workers: { videoRenderer: false } }
    await nextTick()
    expect(beauty.supported.value).toBe(false)

    canvas.replaceWith(video)
    await nextTick()
    expect(beauty.supported.value).toBe(true)
    expect(beauty.smoothing.value).toBe(0)

    playerCore.value = reactive({ ...core, type: PlayerCoreType.Native })
    await nextTick()
    expect(beauty.supported.value).toBe(false)
  }
  finally {
    scope.stop()
  }
})
