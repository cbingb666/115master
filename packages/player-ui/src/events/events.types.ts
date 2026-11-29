import type { MediaEvents } from '@115master/player-session'
import type { EVENTS } from './events.const'

export type Events = MediaEvents & {
  [EVENTS.OPEN_SUBTITLE_SETTINGS]: undefined
  [EVENTS.OPEN_VIDEO_COLOR_SETTINGS]: undefined
  [EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE]: undefined
}
