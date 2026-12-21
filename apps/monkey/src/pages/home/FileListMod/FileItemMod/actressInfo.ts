import { image as imageUtil } from '@115master/utils'
import { actressFaceDB } from '@/adapters/movieSource'
import { FileListType, FileType } from '@/pages/home/types'
import { IMAGE_CACHE_NAMESPACES, IMAGE_CACHE_TTL_MS, imageCache } from '@/utils/cache'
import { appLogger } from '@/utils/logger'
import { userSettings } from '@/utils/userSettings'
import { FileItemModBase } from './base'

/**
 * FileItemMod 演员信息
 */
export class FileItemModActressInfo extends FileItemModBase {
  protected override readonly watchSettings = ['showOfficialActressAvatar'] as const

  /** 日志 */
  protected logger = appLogger.sub('FileItemModActressInfo')

  private loadToken = 0
  private avatarImg: HTMLImageElement | null = null
  private objectUrl: string | null = null

  async onLoad() {
    // 如果文件列表类型为网格或不是文件夹，则不加载演员信息
    if (
      this.itemInfo.fileListType === FileListType.grid
      || this.itemInfo.attributes.file_type !== FileType.folder
    ) {
      return
    }

    const title = this.itemInfo.attributes.title?.trim()
    if (!title) {
      return
    }

    const token = ++this.loadToken
    await actressFaceDB.init()
    if (token !== this.loadToken) {
      return
    }

    const actress = await actressFaceDB.findActress(title)
    if (token !== this.loadToken || !actress) {
      return
    }

    const wrap = this.itemNode.querySelector('.file-name-wrap')
    if (!wrap) {
      return
    }

    this.itemNode.classList.add('with-actress-info')
    const actressDom = document.createElement('img')
    actressDom.alt = actress.filename
    actressDom.loading = 'lazy'
    actressDom.className = 'actress-info-img'
    wrap.prepend(actressDom)
    this.avatarImg = actressDom

    try {
      /** 尝试从缓存获取图片 */
      const cacheKey = `actress-face-${actress.url}`
      const cachedImage = await imageCache.get(IMAGE_CACHE_NAMESPACES.remote, cacheKey)
      if (token !== this.loadToken) {
        return
      }

      if (cachedImage) {
        const objectUrl = URL.createObjectURL(cachedImage.blob)
        this.objectUrl = objectUrl
        actressDom.src = objectUrl
      }
      else {
        actressDom.src = actress.url
        try {
          const response = await fetch(actress.url)
          if (token !== this.loadToken || !response.ok) {
            return
          }
          const blob = await response.blob()
          if (token !== this.loadToken) {
            return
          }

          /** 压缩图片后再缓存 */
          const compressedBlob = await imageUtil.compress(blob, {
            maxWidth: 200,
            maxHeight: 200,
            quality: 0.8,
            type: 'image/webp',
          })

          // 存储到 imageCache（remote 命名空间）
          await imageCache.set(IMAGE_CACHE_NAMESPACES.remote, cacheKey, compressedBlob, { ttlMs: IMAGE_CACHE_TTL_MS })
        }
        catch (error) {
          this.logger.error('缓存演员头像失败:', error)
        }
      }
    }
    catch (error) {
      if (token !== this.loadToken) {
        return
      }
      // 出错时直接使用原始URL
      this.logger.error('加载演员头像缓存失败:', error)
      actressDom.src = actress.url
    }
  }

  onDestroy() {
    this.loadToken++
    this.avatarImg?.remove()
    this.avatarImg = null
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl)
      this.objectUrl = null
    }
    this.itemNode.classList.remove('with-actress-info')
  }

  protected override isEnabled(): boolean {
    return userSettings.value.showOfficialActressAvatar
  }
}
