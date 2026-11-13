import type { ValueOf } from 'type-fest'

/**
 * 视频源扩展名
 */

export const VIDEO_SOURCE_EXTENSION = {
  mp4: 'mp4',
  m3u8: 'm3u8',
  m2ts: 'm2ts',
  ts: 'ts',
  flv: 'flv',
  avi: 'avi',
  mkv: 'mkv',
  rm: 'rm',
  rmvb: 'rmvb',
  wmv: 'wmv',
  asf: 'asf',
  mov: 'mov',
  webm: 'webm',
  iso: 'iso',
  unknown: 'unknown',
}

/**
 * AvPlayer 启用的视频源扩展名
 */
export const AVPLAYER_ENABLED_EXTENSIONS = [
  VIDEO_SOURCE_EXTENSION.mp4,
  VIDEO_SOURCE_EXTENSION.mov,
  VIDEO_SOURCE_EXTENSION.mkv,
  VIDEO_SOURCE_EXTENSION.avi,
  VIDEO_SOURCE_EXTENSION.rm,
  VIDEO_SOURCE_EXTENSION.rmvb,
  VIDEO_SOURCE_EXTENSION.wmv,
  VIDEO_SOURCE_EXTENSION.asf,
  VIDEO_SOURCE_EXTENSION.iso,
] satisfies ValueOf<typeof VIDEO_SOURCE_EXTENSION>[]
