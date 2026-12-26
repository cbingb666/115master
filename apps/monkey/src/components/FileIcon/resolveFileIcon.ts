import { isImageExtension } from '@/utils/imageType'

export interface FileIconData {
  fc: number
  n?: string
  ico?: string
  iv?: number
}

export type FileKind = 'folder' | 'video' | 'image' | 'subtitle' | 'archive' | 'audio' | 'document' | 'unknown'

const videoExtensions = /^(?:mp4|mkv|webm|avi|mov|wmv|flv|m4v|mpeg|mpg|rmvb|ts|m2ts)$/

function nameExtension(name: string | undefined): string {
  return name?.match(/\.([^./\\]+)$/)?.[1] ?? ''
}

export function resolveFileIcon(data: FileIconData): FileKind {
  if (data.fc === 0)
    return 'folder'
  const ext = (data.ico || nameExtension(data.n)).toLowerCase()
  if (data.iv === 1 || videoExtensions.test(ext))
    return 'video'
  if (isImageExtension(ext))
    return 'image'
  if (/^(?:srt|ssa|ass|sub|vtt|idx|sup|smi)$/.test(ext))
    return 'subtitle'
  if (/^(?:zip|rar|7z|tar|gz|bz2|xz|part|zst|iso|tgz)$/.test(ext))
    return 'archive'
  if (/^(?:mp3|flac|aac|ogg|m4a|wav|ape|wma|opus|alac|aiff|dts)$/.test(ext))
    return 'audio'
  if (/^(?:docx?|pptx?|xlsx?|txt|pdf|nfo|md|epub|rtf|html?|conf|csv|json|xml|mobi|odt|torrent)$/.test(ext))
    return 'document'
  return 'unknown'
}
