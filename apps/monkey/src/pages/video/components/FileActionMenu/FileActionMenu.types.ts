import type { ActionMenuTone } from '@115master/ui'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { IconValue } from '@/icons'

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

export interface FileActionMenuProps {
  groups: FileAction[][]
  ctx: PlayerContext
}
