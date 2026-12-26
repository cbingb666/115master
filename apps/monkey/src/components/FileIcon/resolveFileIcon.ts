import type { IconValue } from '@/icons'
import { extensionIcon, resolve115FileIcon, videoIcon } from '@/components/FileIcon/officialIcons'
import { I } from '@/icons/registry'
import { isImageExtension } from '@/utils/imageType'

export interface FileIconData {
  fc: number
  n?: string
  ico?: string
  iv?: number
  vdi?: number
  cid?: string
}

export type FileIconContext = 'directory' | 'listing' | 'gallery' | 'offsite-gallery' | 'trash' | 'torrent' | 'torrent-source' | 'extract' | 'upload' | 'drag' | 'location'

type FileKind = 'folder' | 'video' | 'image' | 'subtitle' | 'archive' | 'audio' | 'document' | 'unknown'

export type ResolvedFileIcon
  = | { type: 'local', kind: FileKind }
    | { type: 'icon', name: IconValue }
    | { type: 'image', src: string, fallback: IconValue }

const videoExtensions = /^(?:mp4|mkv|webm|avi|mov|wmv|flv|m4v|mpeg|mpg|rmvb|ts|m2ts)$/
const extractVideoExtensions = /^(?:mp4|mkv|avi|mov|wmv|webm|ts|m4v)$/
const dragImages = /^(?:jpg|jpeg|png|gif|bmp|webp|svg|tif|tiff|heic|heif)$/
const dragAudio = /^(?:mp3|flac|wav|aac|ogg|m4a|ape|wma)$/

function nameExtension(name: string | undefined): string {
  return name?.split('.').pop() ?? ''
}

function fileKind(data: FileIconData): FileKind {
  if (!data.fc)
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
  if (/^(?:docx?|pptx?|xlsx?|txt|pdf|nfo|md|epub|rtf|html?|conf|csv|json|xml|mobi|odt)$/.test(ext))
    return 'document'
  return 'unknown'
}

function icon(name: IconValue): ResolvedFileIcon {
  return { type: 'icon', name }
}

function image(src: string): ResolvedFileIcon {
  return { type: 'image', src, fallback: I.DOCUMENT }
}

export function resolveFileIcon(data: FileIconData, context: FileIconContext): ResolvedFileIcon {
  const folder = data.fc === 0
  const video = data.iv === 1
  const extension = data.ico ?? ''

  switch (context) {
    case 'directory':
    case 'gallery':
      return { type: 'local', kind: fileKind(data) }
    case 'location':
      if (!folder)
        return icon(I.FILE_ARCHIVE)
      return icon(data.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER)
    case 'torrent-source':
      return icon(I.DOCUMENT)
    case 'upload':
      return icon(folder ? I.FILE_FOLDER : I.DOCUMENT)
    case 'drag':
      if (folder)
        return icon(I.FILE_FOLDER)
      if (video)
        return icon(I.FILE_VIDEO)
      if (dragImages.test(extension))
        return icon(I.FILE_IMAGE)
      if (dragAudio.test(extension))
        return icon(I.AUDIO_TRACK)
      return icon(I.DOCUMENT)
    case 'extract': {
      const ext = nameExtension(data.n).toLowerCase()
      if (folder)
        return icon(I.FILE_FOLDER)
      if (isImageExtension(ext))
        return icon(I.FILE_IMAGE)
      return image(extractVideoExtensions.test(ext) ? videoIcon(0) : extensionIcon(ext))
    }
    case 'torrent': {
      const ext = data.n?.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase() ?? ''
      return resolve115FileIcon({ fc: 1, iv: Number(videoExtensions.test(ext)), ico: ext })
    }
    case 'trash':
      return resolve115FileIcon({ ...data, ico: (extension || nameExtension(data.n)).toLowerCase() })
    case 'listing':
    case 'offsite-gallery':
      return resolve115FileIcon(data)
  }
}
