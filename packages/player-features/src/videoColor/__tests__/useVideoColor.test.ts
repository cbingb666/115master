// @vitest-environment jsdom
import type { AvPlayerRuntimeInfo } from '@115master/player-session'
import { EventMitt, PlayerCoreType } from '@115master/player-session'
import { expect, it } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { useVideoColor } from '../useVideoColor.js'

it('accepts and preserves beauty settings before a source supports smoothing and across core switches', async () => {
  const host = document.createElement('div')
  const canvas = document.createElement('canvas')
  const video = document.createElement('video')
  const core = reactive({
    type: PlayerCoreType.AvPlayer,
    runtimeInfo: undefined as AvPlayerRuntimeInfo | undefined,
    paused: true,
    currentTime: 0,
    playbackRate: 1,
    videoWidth: 640,
    videoHeight: 360,
    getRenderElement: () => host.querySelector<HTMLCanvasElement | HTMLVideoElement>('canvas, video'),
  })
  const playerCore = shallowRef(core)
  const context = {
    playerCore,
    playerElementRef: shallowRef(host),
    disabledHDR: ref(false),
    getCurrentSource: () => undefined,
    eventMitt: new EventMitt(),
  }
  const scope = effectScope()
  try {
    const { beauty, isModified, reset } = scope.run(() => useVideoColor(context))!
    expect(beauty.supported.value).toBe(false)
    expect(beauty.smoothing.value).toBe(0)
    expect(isModified.value).toBe(false)

    beauty.setSmoothing(0.4)
    expect(beauty.smoothing.value).toBe(0.4)
    expect(isModified.value).toBe(true)

    host.append(canvas)
    await nextTick()
    expect(beauty.supported.value).toBe(false)
    expect(beauty.smoothing.value).toBe(0.4)

    core.runtimeInfo = { mode: 'custom', videoRenderer: 'webgpu', workers: { videoRenderer: true } }
    await nextTick()
    expect(beauty.supported.value).toBe(true)
    expect(beauty.smoothing.value).toBe(0.4)

    reset()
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
    playerElementRef: shallowRef(host),
    disabledHDR: ref(false),
    getCurrentSource: () => undefined,
    eventMitt: new EventMitt(),
  }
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
    expect(videoColor.groupModified.value).toEqual({
      picture: true,
      portrait: true,
      display: false,
    })

    videoColor.beauty.resetSmoothing()
    expect(videoColor.beauty.smoothing.value).toBe(0)
    expect(videoColor.grading.skinWhitening).toBe(45)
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
    videoColor.setDisabledHDR(true)
    videoColor.debug.setVisible(true)
    expect(videoColor.isModified.value).toBe(true)

    videoColor.reset()
    expect(videoColor.grading.contrast).toBe(0)
    expect(videoColor.grading.skinWhitening).toBe(0)
    expect(videoColor.beauty.smoothing.value).toBe(0)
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
