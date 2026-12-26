import type { FileIconData, ResolvedFileIcon } from '@/components/FileIcon/resolveFileIcon'
import { I } from '@/icons/registry'
import { isImageExtension } from '@/utils/imageType'
import { getMockFileType } from './fileTypes'

export { extensionIcon, videoIcon } from '../../src/components/FileIcon/officialIcons'

export function resolve115FileIcon(item: FileIconData): ResolvedFileIcon {
  if (item.fc === 0)
    return { type: 'icon', name: I.FILE_FOLDER }
  if (item.iv === 1)
    return { type: 'icon', name: I.FILE_VIDEO }
  const ext = item.ico ?? ''
  if (isImageExtension(ext))
    return { type: 'icon', name: I.FILE_IMAGE }
  const icons = { 1: I.DOCUMENT, 3: I.FILE_AUDIO, 5: I.FILE_ARCHIVE, 6: I.FILE_SOFTWARE }
  const type = getMockFileType(ext)
  return { type: 'icon', name: type in icons ? icons[type as keyof typeof icons] : I.FILE_OTHER }
}
