import type { z } from 'zod'
import type { ApiResponseBase, Sorter } from '../../share/base.ts'
import type { FilesItem, MoviesSubtitleItem, PathItem, RbItem } from '../../share/entity.ts'
import type { FileInfoSchema, VideoHistoryResponseSchema } from './schema.ts'

/** 文件/目录属性，缺失的可选字段不表示零。 */
export type FileInfoData = z.infer<typeof FileInfoSchema>
export interface FileInfo {
  state: boolean
  data?: FileInfoData
}

/** 快捷入口 */
export interface ShortcutItem {
  /** 文件夹名称 */
  file_name: string
  /** 文件夹 ID */
  file_id: string
  /** 后端排序值 */
  sort: string
}

/** 获取快捷入口列表 */
export type GetShortcuts = ApiResponseBase<{
  errno?: string
  data: {
    list: ShortcutItem[]
  }
}>

/** 最近移动目标目录 */
export interface MoveTargetItem {
  history_id: string
  type: number
  user_id: number
  cid: string
  aid: string
  pid: string
  n: string
  pc: string
  s: number
  fc: number
  hdf: number
  sha1: string
  t: string
  te: string
  tp: string
}

/** 获取最近移动目标目录 */
export type GetMoveTargets = ApiResponseBase<{
  data: {
    total: number
    list: MoveTargetItem[]
  }
}>

/** 设置快捷入口 */
export type SetShortcuts = ApiResponseBase<{
  errno?: string
}>

/** 获取文件列表 */
export type Files = ApiResponseBase<{
  /** 总数 */
  count: number
  /** 文件数量 */
  file_count: number
  /** 目录数量 */
  folder_count: number
  /** 是否升序 */
  is_asc: Sorter['asc']
  /** 排序方式 */
  order: Sorter['o'] | 'star_time'
  /** 目录置顶 (是否混合排序) */
  fc_mix: Sorter['fc_mix']
  /** 偏移量 */
  offset: number
  /** 当前页 */
  cur: number
  /** 数据 */
  data: FilesItem[]
  /** 路径 */
  path: PathItem[]
}>

/** 收藏 */
export type FilesStar = ApiResponseBase<unknown>

export type VideoHistory = z.infer<typeof VideoHistoryResponseSchema>

/** 播放历史 */
export type FilesHistory = ApiResponseBase<{
  data: {
    add_time: number
    category: number
    file_name: string
    hash: string
    pick_code: string
    thumb: string
    time: number
  }
}>

/** 电影字幕 */
export type MoviesSubtitle = ApiResponseBase<{
  data: {
    autoload: MoviesSubtitleItem | null
    list: MoviesSubtitleItem[]
  }
}>

/** 文件信息 */
export type FilesIndexInfo = ApiResponseBase<{
  data: {
    /** 空间信息 */
    space_info: {
      /** 剩余空间 */
      all_remain: {
        size: number
        size_format: string
      }
      /** 已用空间 */
      all_use: {
        size: number
        size_format: string
      }
      /** 总空间 */
      all_total: {
        size: number
        size_format: string
      }
    }
  }
}>

/** 设置文件排序 */
export type PostFilesOrder = ApiResponseBase<unknown>

/** 重命名文件 */
export type PostFilesBatchRename = ApiResponseBase<unknown>

/** 添加文件夹 */
export type PostFilesAdd = ApiResponseBase<unknown>

/** 删除文件 (移入回收站) */
export type PostRbDelete = ApiResponseBase<{
  errno: string
}>

/** 获取回收站列表 */
export interface GetRbList {
  state: boolean
  error: string
  /** 总数 */
  count: string
  /** 是否已设回收站密码 */
  rb_pass: number
  /** 偏移量 */
  offset: number
  /** 每页大小 */
  page_size: number
  /** 排序方式 */
  order: string
  /** 是否升序 */
  is_asc: number
  /** 列表；回收站为空时接口可能省略此字段。 */
  data?: RbItem[]
}

/** 还原回收站文件 */
export type PostRbRevert = ApiResponseBase<{
  errno: string
}>

/** 彻底删除回收站文件 */
export type PostRbClean = ApiResponseBase<{
  errno: string
}>

/** 清空回收站 */
export type PostRbCleanAll = ApiResponseBase<{
  errno: string
}>

/** 回收站文件属性 */
export type GetRbInfo = ApiResponseBase<{
  data: Record<string, string>
}>

/** 移动文件 */
export type PostFilesMove = ApiResponseBase<unknown>

/** 获取移动进度 */
export type GetFilesMoveProgress = ApiResponseBase<{
  /** 进度 (0-100) */
  progress: number
}>

/** 搜索 */
// 不支持的纯筛选可能返回 state: true、data: []，却缺失分页元数据。
export type GetFilesSearch = ApiResponseBase<{
  /** 数据 */
  data: FilesItem[]
  /** 总数 */
  count?: number
  /** 是否升序 */
  is_asc: Sorter['asc']
  /** 排序方式 */
  order: Sorter['o']
  /** 偏移量 */
  offset?: number
  /** 当前页 */
  cur?: number
}>

/** 置顶文件 */
export type PostFilesTop = ApiResponseBase<unknown>

export type FilesScore = ApiResponseBase<{
  errno?: string
}>
