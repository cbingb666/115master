import type { ActionMenuGroup } from '@115master/ui'
import type { PlayerContext } from './usePlayerProvide'
import { computed, ref, shallowRef } from 'vue'
import { I } from '@/icons'
import { actionIcon } from '@/utils/action'

/** 设置标签页类型 */
export type SettingsTab = 'play' | 'shortcuts'

/**
 * 使用右键菜单
 */
export function useContextMenu(ctx: PlayerContext) {
  /** 菜单是否显示 */
  const visible = ref(false)
  /** 菜单位置 */
  const position = shallowRef({ x: 0, y: 0 })
  /** 菜单项 */
  const playerGroups: ActionMenuGroup[] = [
    [
      {
        id: 'settings',
        label: '偏好设置',
        leading: actionIcon(I.SETTINGS),
        hint: () => ctx.shortcuts.getShortcutsTip('shortcuts'),
        onSelect: () => ctx.rootEmit('openPreferences', 'play'),
      },
      {
        id: 'statistics',
        label: 'Statistics',
        leading: actionIcon(I.STATISTICS_INFO),
        hint: () => ctx.shortcuts.getShortcutsTip('statistics'),
        onSelect: () => ctx.statistics.toggleVisible(),
      },
    ],
  ]
  const groups = computed(() => [
    ...(ctx.rootProps.contextMenuGroups?.(ctx) ?? []),
    ...playerGroups,
  ])

  /** 打开设置弹窗 */
  const openSettings = (tab: SettingsTab = 'play') => {
    ctx.rootEmit('openPreferences', tab)
  }

  /** 处理右键事件 */
  const handleContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    position.value = { x: event.clientX, y: event.clientY }
    visible.value = true
  }

  return {
    visible,
    position,
    groups,
    handleContextMenu,
    openSettings,
  }
}
