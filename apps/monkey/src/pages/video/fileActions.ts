import type { ActionMenuTone } from '@115master/ui'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { IconValue } from '@/icons'
import { ALL_FILES_LABEL } from '@/constants'

export interface FileAction {
  id: string
  label: string
  icon: IconValue
  iconColor?: string
  tone?: ActionMenuTone
  disabled?: boolean
  disabledReason?: string
  onAction: (ctx: PlayerContext) => void | Promise<void>
}

/** 播放器文件操作的顺序和可用性。 */
export function groupFileActions(actions: FileAction[], canImprove: boolean): FileAction[][] {
  return [
    ['top', 'star', 'rating', 'tag'],
    ['move', 'improve', 'rename'],
    ['download', 'accelerate', 'info'],
    ['delete'],
  ].map(group => group.flatMap((id) => {
    const action = actions.find(item => item.id === id)
    if (action?.id === 'improve' && !canImprove)
      return [{ ...action, disabled: true, disabledReason: action.disabledReason ?? `已在「${ALL_FILES_LABEL}」` }]
    return action ? [action] : []
  })).filter(group => group.length > 0)
}
