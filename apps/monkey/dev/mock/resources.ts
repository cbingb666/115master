import { I } from '@/icons'
import { Utils115 } from '@/utils/utils115'
import { getMockFileType } from './fileTypes'
import { world } from './state'

function localNavigation(value: string) {
  const url = new URL(value, location.href)
  if (url.hostname !== '115.com' || !url.pathname.startsWith('/web/lixian/master'))
    return url.href
  const pickcode = url.searchParams.get('pick_code')
  const hash = url.hash || (pickcode ? `#/video/${encodeURIComponent(pickcode)}` : '#/drive/0')
  return `${location.origin}/${location.search}${hash}`
}

export function prepareResources() {
  Utils115.getFileIcon = (item) => {
    if (Utils115.isFolder(item.fc))
      return I.FILE_FOLDER
    if (Utils115.isVideo(item.iv))
      return I.FILE_VIDEO
    if (Utils115.isImage(item.ico))
      return I.FILE_IMAGE
    switch (getMockFileType(item.ico)) {
      case 1: return I.DOCUMENT
      case 3: return I.FILE_AUDIO
      case 5: return I.FILE_ARCHIVE
      case 6: return I.FILE_SOFTWARE
    }
    return I.FILE_OTHER
  }
  Utils115.GetOpenDocUrl = ({ pickCode }) => new URL(world.byPickcode(pickCode).url, location.href)

  const rewriteLink = (event: Event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null
    if (link?.href)
      link.href = localNavigation(link.href)
  }
  for (const name of ['click', 'auxclick', 'contextmenu'])
    document.addEventListener(name, rewriteLink, { capture: true })
}
