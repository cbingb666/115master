import type { PlayerContext } from '../usePlayerProvide'
import { expect, it, vi } from 'vitest'
import { useContextMenu } from '../useContextMenu'

it('将播放信息紧接在文件信息下方，并从右键菜单移除偏好设置', () => {
  const toggleVisible = vi.fn()
  const ctx = {
    rootProps: {
      contextMenuGroups: () => [
        [{ id: 'download', label: '下载' }, { id: 'info', label: '文件信息' }],
        [{ id: 'delete', label: '删除' }],
      ],
    },
    shortcuts: { getShortcutsTip: () => 'Shift+S' },
    playbackInfo: { toggleVisible },
  } as unknown as PlayerContext
  const menu = useContextMenu(ctx)
  expect(menu.groups.value.map(group => group.map(item => item.label)))
    .toEqual([['下载', '文件信息', '播放信息'], ['删除']])
  menu.groups.value[0]![2]!.onSelect?.()
  expect(toggleVisible).toHaveBeenCalledOnce()
})

it('没有文件动作时仍提供播放信息入口', () => {
  const ctx = {
    rootProps: {},
    shortcuts: { getShortcutsTip: () => '' },
    playbackInfo: { toggleVisible: vi.fn() },
  } as unknown as PlayerContext
  expect(useContextMenu(ctx).groups.value.flat().map(item => item.label)).toEqual(['播放信息'])
})

it('从头部锚点和右键位置打开同一个菜单', () => {
  const ctx = {
    rootProps: {},
    shortcuts: { getShortcutsTip: () => '' },
    playbackInfo: { toggleVisible: vi.fn() },
  } as unknown as PlayerContext
  const menu = useContextMenu(ctx)
  menu.openAt({ x: 100, y: 80 })
  expect(menu.visible.value).toBe(true)
  expect(menu.position.value).toEqual({ x: 100, y: 80 })
  const preventDefault = vi.fn()
  menu.handleContextMenu({ preventDefault, clientX: 150, clientY: 120 } as unknown as MouseEvent)
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(menu.position.value).toEqual({ x: 150, y: 120 })
})
