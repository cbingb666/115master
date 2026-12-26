import { URL_115 } from '@115master/drive115/offline-web'
import { isImageExtension } from './imageType'

export class Utils115 {
  /** 是否是文件夹 */
  static isFolder(fc: number) {
    return fc === 0
  }

  /** 是否是视频 */
  static isVideo(iv: number) {
    return iv === 1
  }

  /** 是否是图片 */
  static isImage(ico: string) {
    return isImageExtension(ico)
  }

  /** 是否支持打开文档 */
  static isSupportOpenDoc(ico: string) {
    return ['txt', 'xlsx', 'docx', 'pptx', 'xls', 'doc', 'ppt', 'html', 'conf'].includes(ico)
  }

  /**
   * 获取打开文档的链接
   */
  static GetOpenDocUrl({
    pickCode,
    ico,
    sha1,
    shareId,
    from,
  }: {
    pickCode: string
    ico: string
    sha1: string
    shareId?: string
    from?: string
  }) {
    const params = new URLSearchParams()
    params.set('ct', 'preview')
    params.set('ac', 'location')
    params.set('pickcode', pickCode)
    params.set('sha1', sha1 || '')
    params.set('from', from || '')
    params.set('ico', ico)
    if (shareId) {
      params.set('share_id', shareId)
    }
    if (ico === 'txt') {
      params.set('t', '1')
    }
    return new URL(`?${params.toString()}`, URL_115.NORMAL)
  }

  /**
   * 获取缩略图
   * @param url 缩略图url
   * @param size 缩略图大小，默认480, 可选100, 200, 480, 720, 1080, 1440, 2160
   * @returns 缩略图url
   */
  static getScaleThumbnail(url: string, size: number = 480) {
    return url.replace('_100', `_${size}`)
  }
}
