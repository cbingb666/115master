// @vitest-environment jsdom
import type { AvPlayerRuntimeInfo } from '../../hooks/playerCore/avPlayerRuntimeInfo'
import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { EventMitt } from '../../events'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { useVideoColor } from '../useVideoColor'

it('accepts and preserves beauty settings before a source supports smoothing and across core switches', async () => {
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

    beauty.setSmoothing(0.4)
    beauty.setMode('gan')
    expect(beauty.smoothing.value).toBe(0.4)
    expect(beauty.mode.value).toBe('gan')
    expect(isModified.value).toBe(true)

    host.append(canvas)
    await nextTick()
    expect(beauty.supported.value).toBe(false)
    expect(beauty.smoothing.value).toBe(0.4)
    expect(beauty.mode.value).toBe('gan')

    core.runtimeInfo = { mode: 'custom', videoRenderer: 'webgpu', workers: { videoRenderer: true } }
    await nextTick()
    expect(beauty.supported.value).toBe(true)
    expect(beauty.smoothing.value).toBe(0.4)
    expect(beauty.mode.value).toBe('gan')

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

    beauty.setSmoothing(0.65)
    playerCore.value = reactive({ ...core, type: PlayerCoreType.Native })
    await nextTick()
    expect(beauty.supported.value).toBe(false)
    expect(beauty.smoothing.value).toBe(0.65)
  }
  finally {
    scope.stop()
  }
})

it('按分组追踪修改状态并支持单项、分组与全部重置（含调试面板）', () => {
  const host = document.createElement('div')
  const context = {
    playerCore: shallowRef(undefined),
    refs: { playerElementRef: shallowRef(host) },
    rootPropsVm: { disabledHDR: ref(false) },
    eventMitt: new EventMitt(),
    logger: { sub: () => ({ warn: vi.fn() }) },
  } as unknown as PlayerContext
  const scope = effectScope()
  try {
    const videoColor = scope.run(() => useVideoColor(context))!

    expect(videoColor.groupModified.value).toEqual({
      picture: false,
      portrait: false,
      display: false,
    })
    expect(videoColor.isModified.value).toBe(false)

    videoColor.setGrading('brightness', 25)
    videoColor.setGrading('highlights', -30)
    expect(videoColor.groupModified.value).toEqual({
      picture: true,
      portrait: false,
      display: false,
    })
    expect(videoColor.isModified.value).toBe(true)

    videoColor.resetGrading('brightness')
    expect(videoColor.grading.brightness).toBe(0)
    expect(videoColor.grading.highlights).toBe(-30)
    expect(videoColor.groupModified.value.picture).toBe(true)

    videoColor.setGrading('skinWhitening', 45)
    videoColor.beauty.setSmoothing(0.6)
    videoColor.beauty.setMode('gan')
    expect(videoColor.groupModified.value).toEqual({
      picture: true,
      portrait: true,
      display: false,
    })

    videoColor.beauty.resetSmoothing()
    expect(videoColor.beauty.smoothing.value).toBe(0)
    expect(videoColor.grading.skinWhitening).toBe(45)
    expect(videoColor.beauty.mode.value).toBe('gan')
    expect(videoColor.groupModified.value.portrait).toBe(true)

    videoColor.debug.setVisible(true)
    expect(videoColor.groupModified.value).toEqual({
      picture: true,
      portrait: true,
      display: true,
    })

    videoColor.resetGroup('picture')
    expect(videoColor.grading.highlights).toBe(0)
    expect(videoColor.groupModified.value).toEqual({
      picture: false,
      portrait: true,
      display: true,
    })
    expect(videoColor.grading.skinWhitening).toBe(45)
    expect(videoColor.debug.visible.value).toBe(true)

    videoColor.beauty.setSmoothing(0.5)
    videoColor.resetGroup('portrait')
    expect(videoColor.grading.skinWhitening).toBe(0)
    expect(videoColor.beauty.smoothing.value).toBe(0)
    expect(videoColor.beauty.mode.value).toBe('guided')
    expect(videoColor.groupModified.value).toEqual({
      picture: false,
      portrait: false,
      display: true,
    })
    expect(videoColor.debug.visible.value).toBe(true)

    videoColor.setDisabledHDR(true)
    videoColor.resetGroup('display')
    expect(videoColor.disabledHDR.value).toBe(false)
    expect(videoColor.debug.visible.value).toBe(false)
    expect(videoColor.groupModified.value).toEqual({
      picture: false,
      portrait: false,
      display: false,
    })
    expect(videoColor.isModified.value).toBe(false)

    videoColor.setGrading('contrast', 20)
    videoColor.setGrading('skinWhitening', 35)
    videoColor.beauty.setSmoothing(0.4)
    videoColor.beauty.setMode('gan')
    videoColor.setDisabledHDR(true)
    videoColor.debug.setVisible(true)
    expect(videoColor.isModified.value).toBe(true)

    videoColor.reset()
    expect(videoColor.grading.contrast).toBe(0)
    expect(videoColor.grading.skinWhitening).toBe(0)
    expect(videoColor.beauty.smoothing.value).toBe(0)
    expect(videoColor.beauty.mode.value).toBe('guided')
    expect(videoColor.disabledHDR.value).toBe(false)
    expect(videoColor.debug.visible.value).toBe(false)
    expect(videoColor.groupModified.value).toEqual({
      picture: false,
      portrait: false,
      display: false,
    })
    expect(videoColor.isModified.value).toBe(false)
  }
  finally {
    scope.stop()
  }
})
