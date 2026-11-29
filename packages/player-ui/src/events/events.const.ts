import { EVENTS as MEDIA_EVENTS } from '@115master/player-session'

export const EVENTS = {
  OPEN_SUBTITLE_SETTINGS: 'open-subtitle-settings',
  OPEN_VIDEO_COLOR_SETTINGS: 'open-video-color-settings',
  OPEN_CURRENT_SUBTITLE_TIMELINE: 'open-current-subtitle-timeline',
  ...MEDIA_EVENTS,
} as const
