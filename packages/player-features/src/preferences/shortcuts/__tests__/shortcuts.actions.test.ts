import type { VideoSource } from '@115master/player-session'
import { expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { DEFAULT_SHORTCUT_HANDLERS } from '../shortcuts.actions.js'
import { calculateAllConflicts, isSameKeyBinding } from '../shortcuts.utils.js'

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
