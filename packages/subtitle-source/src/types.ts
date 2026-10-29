import type { IRequest } from '@115master/shared'

/**
 * 字幕客户端依赖配置
 */
export interface SubtitleDeps {
  request: IRequest
}

/** 每次搜索的取消信号与部分下载失败通知。 */
export interface SubtitleSearchOptions {
  signal?: AbortSignal
  onDownloadError?: () => void
}
