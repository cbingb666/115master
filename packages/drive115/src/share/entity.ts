export interface TagItem {
  /** 颜色 */
  color: string
  /** 创建时间 */
  create_time: number
  /** 标签ID */
  id: string
  /** 名称 */
  name: string
  /** 排序 */
  sort: string
  /** 更新时间 */
  update_time: number
}

/** 文件项基础 */
export interface FileItemBase {
  /** 收藏 */
  m: '0' | '1' | 0 | 1
  /** 文件名 */
  n: string
  /** 文件名带高亮html */
  ns: string
  /** pickcode */
  pc: string
  /** 文件大小 */
  s: number | string
  /** 创建时间；搜索接口可能返回 YYYY-MM-DD 或秒级时间戳字符串。 */
  t: number | string
  /** 更新时间 */
  tu: number
  /** 播放时长 */
  play_long: number
  /** 当前时间 */
  current_time: number
  /** sha1 */
  sha: string
  /** 是否是视频 */
  iv: number
  /** 文件分类。0 文件夹，1 文件 */
  fc: 0 | 1
  /** 文件后缀名 */
  ico: string
  /** 父级ID */
  pid: string
  /**
   * 视频清晰度
   * 1 标清
   * 2 高清
   * 3 超清
   * 4 1080P
   * 5 4K
   * 100 原画
   */
  vdi?: number
  /** 收藏时间，秒级时间戳。 */
  star_time?: number | string
  /** 是否置顶 */
  is_top: number
  /** 标签 */
  fl?: TagItem[]
  /** 图片缩略图 */
  u: string
  /** 评分 (官方 UI 为 0-5，0 表示未评分；读取端兼容服务端可能返回的任意整数) */
  score: number
}

/** 文件项 */
export interface FileItem extends FileItemBase {
  fc: 1
  fid: string
  /** Web 文件列表返回的所在目录 ID；部分接口使用 pid。 */
  cid?: string
}

/** 目录项 */
export interface FolderItem extends FileItemBase {
  fc: 0
  cid: string
  /** 是否为快捷入口 */
  issct?: '0' | '1' | 0 | 1
}

/** 文件列表项（判别联合：fc 为 1 是文件，0 是目录） */
export type FilesItem = FileItem | FolderItem

/** 回收站文件/目录项 */
export interface RbItem {
  /** 文件/目录 ID */
  id: string
  /** 文件名 */
  file_name: string
  /** 类型。1 文件，2 文件夹 */
  type: '1' | '2'
  /** 文件大小 (字节) */
  file_size: string
  /** 删除时间 (Unix 时间戳) */
  dtime: string
  /** 状态。0 正常，-1 文件夹还原中 */
  status: '0' | '-1'
  /** 原目录 ID，0 为根目录 */
  cid: number
  /** 原目录名称 */
  parent_name: string
  /** 是否是视频 */
  iv?: number
  /** 视频清晰度 */
  vdi?: number
  /** 文件后缀名 */
  ico?: string
  /** 缩略图 URL */
  u?: string
  /** 播放时长 (秒) */
  play_long?: number
}

/** 路径项 */
export interface PathItem {
  /** 目录ID */
  cid: string
  /** 目录名称 */
  name: string
  /** 空间ID */
  aid: string
  /** 父级ID */
  pid: string
  p_cid: string
  isp: string
  iss: string
  fv: string
  fvs: string
}

/** 内置字幕项 */
export interface MoviesSubtitleItemBuiltIn {
  /** 语言 */
  language: string
  /** 字幕ID */
  sid: string
  /** 字幕标题 */
  title: string
  /** 字幕类型 */
  type: 'srt' | 'ass' | 'vtt'
  /** url */
  url: string
}

/** 网盘字幕项 */
export interface MoviesSubtitleItemFile extends MoviesSubtitleItemBuiltIn {
  caption_map_id: string
  /** 文件ID */
  file_id: string
  /** 文件名 */
  file_name: string
  /** 是否是字幕映射 */
  is_caption_map: boolean
  /** 文件提取码 */
  pick_code: string
  /** sha1 */
  sha1: string
  /** 同步时间 */
  sync_time: number
}

/** 字幕项 */
export type MoviesSubtitleItem = MoviesSubtitleItemBuiltIn
  & MoviesSubtitleItemFile
