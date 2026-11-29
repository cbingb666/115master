export interface SubtitlePreviewItem {
  id: string
  label: string
  format: string
  source?: string
  /** 原始字幕文件下载地址（仅已知网络地址） */
  downloadUrl?: string
}

export type SubtitlePreviewLoader = (id: string, signal: AbortSignal) => Promise<Blob>
