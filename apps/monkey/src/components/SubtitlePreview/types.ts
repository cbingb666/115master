export interface SubtitlePreviewItem {
  id: string
  label: string
  format: string
  source?: string
}

export type SubtitlePreviewLoader = (id: string, signal: AbortSignal) => Promise<Blob>
