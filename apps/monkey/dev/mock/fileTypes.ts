import { isImageExtension } from '../../src/utils/imageType'

export function getMockFileType(extension: string): number {
  const ext = extension.toLowerCase()
  if (isImageExtension(ext))
    return 2
  if (['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'ape'].includes(ext))
    return 3
  if (['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'ts', 'm2ts', 'wmv', 'flv', 'mpeg', 'mpg'].includes(ext))
    return 4
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'].includes(ext))
    return 5
  if (['exe', 'msi', 'apk', 'ipa', 'deb', 'rpm', 'dmg', 'pkg'].includes(ext))
    return 6
  if (['epub', 'mobi', 'azw', 'azw3'].includes(ext))
    return 7
  if (['txt', 'md', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json', 'html', 'conf', 'srt', 'ass', 'ssa', 'vtt', 'nfo'].includes(ext))
    return 1
  return 99
}
