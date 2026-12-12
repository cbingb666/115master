import type { ActionMenuItem } from '@115master/ui'
import type { PlayerContext } from './usePlayerProvide'
import { computed, ref, shallowRef } from 'vue'
import { I } from '../icons'
import { actionIcon } from '../utils/action'

/** 设置标签页类型 */
export type SettingsTab = 'play' | 'shortcuts'

/**
 * 使用右键菜单
 */
export function useContextMenu(ctx: Pick<PlayerContext, 'shortcuts' | 'playbackInfo' | 'rootProps' | 'rootEmit'>) {
  /** 菜单是否显示 */
  const visible = ref(false)
  /** 菜单位置 */
  const position = shallowRef({ x: 0, y: 0 })
  /** 播放信息与文件信息相邻；独立使用播放器时保留单独入口。 */
  const playbackInfoItem: ActionMenuItem = {
    id: 'playbackInfo',
    label: '播放信息',
    leading: actionIcon(I.PLAYBACK_INFO),
    hint: () => ctx.shortcuts.getShortcutsTip('playbackInfo'),
    onSelect: () => ctx.playbackInfo.toggleVisible(),
  }
  const groups = computed(() => {
    const externalGroups = ctx.rootProps.contextMenuGroups?.() ?? []
    const hasFileInfo = externalGroups.some(group => group.some(item => item.id === 'info'))
    if (!hasFileInfo)
      return [...externalGroups, [playbackInfoItem]]
    return externalGroups.map(group => group.flatMap(item => item.id === 'info' ? [item, playbackInfoItem] : [item]))
  })

  /** 打开设置弹窗 */
  const openSettings = (tab: SettingsTab = 'play') => {
    ctx.rootEmit('openPreferences', tab)
  }

  function openAt(menuPosition: { x: number, y: number }) {
    position.value = menuPosition
    visible.value = true
  }

  /** 处理右键事件 */
  const handleContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    openAt({ x: event.clientX, y: event.clientY })
  }

  return {
    visible,
    position,
    groups,
    handleContextMenu,
    openAt,
    openSettings,
  }
}
