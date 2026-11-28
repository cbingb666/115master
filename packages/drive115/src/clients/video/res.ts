import type { z } from 'zod'
import type { ApiResponseBase } from '../../share/base.ts'
import type { TranscodeCandidatesResponseSchema, TranscodeSubmissionResponseSchema } from './schema.ts'

/** 应用浏览器下载 */
export type FilesAppChromeDown = ApiResponseBase<{
  data: {
    [key: string]: {
      url: {
        url: string
      }
    }
  }
}>

/** 下载 */
export type FilesDownload = ApiResponseBase<{
  file_url: string
}>

/** 视频文件信息 */
export type FilesVideo = ApiResponseBase<{
  /** 是否开启内嵌字幕 */
  inlay_power: number
  /** 是否开启视频推送 */
  video_push_state: boolean
  /** 下载地址 */
  download_url: string[]
  /** 文件状态 */
  file_status: number
  /** 缩略图 */
  thumb_url: string
  /** 视频高度 */
  height?: string | number
  /** 视频宽度 */
  width?: string | number
  /** 视频地址 */
  video_url: string
  /** 视频地址（demo） */
  video_url_demo: string
  /** 定义列表 */
  definition_list?: {
    [key: string]: string
  }
  /** 多轨道列表 */
  multitrack_list: string[]
  /** 播放时长 */
  play_long?: string | number
  /** 字幕信息 */
  subtitle_info: string[]
  /** 大纲信息 */
  outline_info: string[]
  /** 选集代码 */
  pick_code: string
  /** 文件名 */
  file_name: string
  /** 文件大小 */
  file_size: string
  /** 父级ID */
  parent_id: string
  /** 文件ID */
  file_id: string
  /** 是否标记 */
  is_mark: string
  /** SHA1 */
  sha1: string
  /** 音频列表 */
  audio_list: string
  /** 用户定义 */
  user_def: number
  /** 用户旋转 */
  user_rotate: number
  /** 用户翻转 */
  user_turn: number
}>

/** Pro 下载响应 */
export type FilesAppChromeDownurl = ApiResponseBase<{
  url: string
  data: string
}>

/** m3u8 响应 */
export type VideoM3u8 = ApiResponseBase<{ data: string }>

export type TranscodeSubmission = z.output<typeof TranscodeSubmissionResponseSchema>
export type TranscodeCandidates = z.output<typeof TranscodeCandidatesResponseSchema>
