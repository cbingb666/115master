import type { ShortcutsCatalog } from '@/preferences/shortcuts/shortcuts.types'
import { ACTION_GROUPS } from '@/preferences/shortcuts/shortcuts.const'

/** Monkey 视频页为播放器扩展的快捷键目录。 */
export const VIDEO_SHORTCUTS = {
  actionMap: {
    toggleFavorite: {
      name: '收藏',
      group: ACTION_GROUPS.EXTERNAL,
    },
    playWithIINA: {
      name: 'IINA 播放',
      group: ACTION_GROUPS.EXTERNAL,
    },
  },
  actionKeyBindings: {
    toggleFavorite: [],
    playWithIINA: [],
  },
} satisfies ShortcutsCatalog
