export const EVENTS = {
  PLAY: 'play',
  PLAYING: 'playing',
  PAUSED: 'paused',
  LOADED: 'loaded',
  SEEKING: 'seeking',
  SEEKED: 'seeked',
  WAITING: 'waiting',
  TIMEOUT: 'timeout',
  CANPLAY: 'canplay',
  TIMEUPDATE: 'timeupdate',
  ENDED: 'ended',
  ERROR: 'error',
  RENDER_HOST_CHANGE: 'render-host-change',
} as const satisfies Record<string, string>

type PlaybackEventName = Exclude<keyof MediaEvents, typeof EVENTS.RENDER_HOST_CHANGE | typeof EVENTS.ERROR>

export type MediaEvents = {
  [K in Exclude<(typeof EVENTS)[keyof typeof EVENTS], typeof EVENTS.RENDER_HOST_CHANGE | typeof EVENTS.ERROR>]: undefined
} & {
  [EVENTS.RENDER_HOST_CHANGE]: Window
  [EVENTS.ERROR]: unknown
}

interface PlaybackEventData {
  mediaId: string
  seconds: number
}

export type PlaybackEvent = PlaybackEventData & (
  | { kind: PlaybackEventName }
  | { kind: typeof EVENTS.ERROR, cause: unknown }
)
