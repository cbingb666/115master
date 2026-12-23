// @vitest-environment jsdom

import type { VideoSource } from '@115master/player-session'
import type { ShortcutControls } from '../shortcuts.runtime.types.js'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, effectScope, ref, shallowRef } from 'vue'
import { DEFAULT_SHORTCUT_HANDLERS } from '../shortcuts.actions.js'
import { DEFAULT_ACTION_CATALOG } from '../shortcuts.catalog.js'
import { ACTION_GROUPS, DEFAULT_ACTION_KEY_BINDINGS } from '../shortcuts.const.js'
import { calculateAllConflicts, isSameKeyBinding } from '../shortcuts.utils.js'
import { useShortcutListener } from '../useShortcutListener.js'

let scope: ReturnType<typeof effectScope> | undefined

afterEach(() => {
  scope?.stop()
  scope = undefined
  vi.restoreAllMocks()
})

it('切换结束后提示实际画质', async () => {
  const current = shallowRef<VideoSource>({ name: '原画', url: '/movie', type: 'auto', quality: 100, displayQuality: '原画', extension: 'MP4' })
  const hud = { show: vi.fn(), showProgressJump: vi.fn(), showPlaybackRate: vi.fn(), showVolume: vi.fn() }
  const source = {
    current,
    async cycleQualityDown() {
      await Promise.resolve()
      current.value = { ...current.value, quality: 80, displayQuality: '1080P' }
    },
  }
  const pending = DEFAULT_SHORTCUT_HANDLERS.qualityDown.keydown({ source, hud })
  expect(hud.show).not.toHaveBeenCalled()
  await pending
  expect(hud.show).toHaveBeenCalledWith({ key: 'quality', title: '画质', value: '1080P' })
})

it('冲突检测与事件匹配均忽略修饰键顺序和大小写', () => {
  const first = 'Ctrl+Shift+A'
  const second = 'Shift+Ctrl+a'
  expect(isSameKeyBinding(first, second)).toBe(true)
  const conflicts = calculateAllConflicts({ togglePlay: [first], toggleMute: [second] })
  expect(conflicts.get(first)).toMatchObject([{ actionKey: 'toggleMute' }])
  expect(conflicts.get(second)).toMatchObject([{ actionKey: 'togglePlay' }])
})

it('还原倍速动作默认不绑定且不引入默认冲突', () => {
  expect(DEFAULT_ACTION_CATALOG.playbackRateReset).toMatchObject({
    name: '还原倍速',
    group: ACTION_GROUPS.PLAY,
  })
  expect(DEFAULT_ACTION_KEY_BINDINGS.playbackRateReset).toEqual([])
  expect(DEFAULT_ACTION_KEY_BINDINGS.toggleClipMode).toEqual(['x'])
  expect(calculateAllConflicts(DEFAULT_ACTION_KEY_BINDINGS).size).toBe(0)
  expect(DEFAULT_SHORTCUT_HANDLERS.playbackRateReset.allowRepeat).toBeUndefined()
})

it('还原倍速处理器调用 reset 并显示倍速 HUD', () => {
  const reset = vi.fn()
  const showPlaybackRate = vi.fn()
  const controls = {
    playbackRate: { reset },
    hud: { showPlaybackRate },
  } as unknown as ShortcutControls

  DEFAULT_SHORTCUT_HANDLERS.playbackRateReset.keydown(controls, {} as KeyboardEvent, {} as never)

  expect(reset).toHaveBeenCalledOnce()
  expect(showPlaybackRate).toHaveBeenCalledOnce()
})

it('还原倍速绑定后重复按键只触发一次', () => {
  const reset = vi.fn()
  const showPlaybackRate = vi.fn()
  const controls = {
    playbackRate: { reset },
    hud: { showPlaybackRate },
  } as unknown as ShortcutControls
  scope = effectScope()
  scope.run(() => {
    useShortcutListener({
      controls,
      recordState: { isRecording: ref(false), startRecording: vi.fn(), stopRecording: vi.fn() },
      handlers: computed(() => DEFAULT_SHORTCUT_HANDLERS),
      keyBindings: computed(() => ({ ...DEFAULT_ACTION_KEY_BINDINGS, playbackRateReset: ['r'] })),
      acceptKey: () => true,
      acceptAction: () => true,
    })
  })

  const fire = (type: 'keydown' | 'keyup', repeat = false) => {
    window.dispatchEvent(new KeyboardEvent(type, { code: 'KeyR', key: 'r', repeat }))
  }
  fire('keydown')
  fire('keydown', true)
  fire('keydown', true)
  fire('keyup')

  expect(reset).toHaveBeenCalledOnce()
  expect(showPlaybackRate).toHaveBeenCalledOnce()
})
