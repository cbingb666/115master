import type { PaginationLabels } from '@115master/ui'

// 是否为 plus 版本
export const PLUS_VERSION = import.meta.env.VITE_PLUS_VERSION

export const ALL_FILES_LABEL = '全部文件'

// CDN
export const CDN_BASE_URL = 'https://fastly.jsdelivr.net'

// MASTER BASE URL
export const MASTER_BASE_URL = 'https://115.com/web/lixian/master'

/** 友好错误信息 */
export const FRIENDLY_ERROR_MESSAGE = {
  // 未知错误
  UNKNOWN_ERROR: '未知错误',
  // 视频未转码，无法获取封面
  CANNOT_VIDEO_COVER_WITHOUT_TRANSCODING: '视频未转码，无法获取封面',
}

/** 分页默认每页大小 */
export const PAGINATION_DEFAULT_PAGE_SIZE = 30

export const PAGINATION_PAGE_SIZE_OPTIONS = [30, 50, 100, 200, 500, 1000] as const

/** 分页器本地化文案 */
export const PAGINATION_LABELS = {
  previousPage: '上一页',
  nextPage: '下一页',
  jumpToPage: '跳转到页码',
  pageSize: '每页数量',
  pageSizeOption: (size: number) => `${size} / 页`,
} satisfies PaginationLabels
