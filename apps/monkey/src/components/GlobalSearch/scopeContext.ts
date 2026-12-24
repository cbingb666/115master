import { shallowRef } from 'vue'

export interface CurrentFolderScope {
  cid: string
  name: string
  /** 展示用完整路径，例如 `全部文件 / 视频与字幕`。 */
  path: string
  /** 用于本机路径过滤的文件树路径，例如 `/视频与字幕`。 */
  fsPath: string
}

/**
 * 当前目录页上下文。由 drive 页面发布，全局搜索浮层读取；
 * 不在目录页（例如视频页）时为空，因此不显示范围切换。
 */
export const currentFolderScope = shallowRef<CurrentFolderScope>()
