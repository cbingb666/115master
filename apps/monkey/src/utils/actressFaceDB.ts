import type { ActressImageInfo, ActressImageMap } from '@/types/actress'
import { GM_notification } from '$'
import { githubCdnUrl } from '@115master/shared/cdn'
import { actressFaceCache } from './cache/actressFaceCache'
import { appLogger } from './logger'
import { GMRequest } from './request/gmRequest'

/** 头像数据库仓库地址 */
const GFRIENDS_REP_URL = githubCdnUrl({
  owner: 'gfriends',
  repo: 'gfriends',
  ref: 'latest',
})

/** 头像数据库API地址 */
const GFRIENDS_API_URLS = [
  githubCdnUrl({
    owner: 'gfriends',
    repo: 'gfriends',
    ref: 'latest',
    path: 'Filetree.json',
  }),
  // eslint-disable-next-line no-restricted-syntax -- 历史故障兜底：jsDelivr 更新 Filetree.json 失败时回退 GitHub 源站（e24760c0）
  'https://raw.githubusercontent.com/gfriends/gfriends/master/Filetree.json',
]

/**
 * 演员头像数据库
 */
export class ActressFaceDB {
  /** 缓存时长(ms) */
  private static readonly CACHE_DURATION = 24 * 60 * 60 * 1000
  /** 日志 */
  protected logger = appLogger.sub('ActressFaceDB')
  /** 使用用户脚本跨域请求，避免受宿主页面的请求策略影响。 */
  private request = new GMRequest()
  /** 头像映射 */
  private imageMap: ActressImageMap
  /** 上次更新时间 */
  private lastUpdateTime = -1
  /** 更新定时器 */
  private updateTimer: number | null
  /** 初始化Promise */
  private initPromise: Promise<void> | null = null

  constructor() {
    this.imageMap = new Map()
    this.updateTimer = null
  }

  /**
   * 初始化数据库
   * @description 重复调用会返回同一个promise
   */
  async init(): Promise<void> {
    this.initPromise ??= (async () => {
      await this.loadFromCache()
      if (await this.checkUpdate())
        await this.updateDB()
    })().catch((error) => {
      this.initPromise = null
      if (!this.imageMap.size)
        throw error
    })
    await this.initPromise
  }

  /**
   * 从远程更新数据库
   */
  async updateDB(): Promise<void> {
    try {
      GM_notification('️正在更新头像数据库...')
      for (const [index, url] of GFRIENDS_API_URLS.entries()) {
        try {
          const response = await this.request.get(url, {
            timeout: 30000,
            responseType: 'text',
            redirect: 'follow',
          })
          if (!response.ok)
            throw new Error(`HTTP ${response.status}`)
          const data: ActressImageInfo = await response.json()
          await this.processAndSaveData(data)
          GM_notification('头像数据库更新完成')
          return
        }
        catch (error) {
          this.logger.warn('头像数据源更新失败:', url, error)
          if (index === GFRIENDS_API_URLS.length - 1)
            throw error
        }
      }
    }
    catch (error) {
      GM_notification(`更新头像数据库失败 ${error instanceof Error ? error.message : '未知错误'}`)
      this.logger.error('更新头像数据库失败:', error)
      throw error
    }
  }

  /**
   * 检查是否需要更新
   */
  async checkUpdate(): Promise<boolean> {
    const now = Date.now()
    return now - this.lastUpdateTime >= ActressFaceDB.CACHE_DURATION
  }

  /**
   * 查找演员头像信息
   */
  async findActress(
    name: string,
  ): Promise<
    | { folder: string, filename: string, timestamp: number, url: string }
    | undefined
  > {
    await this.initPromise
    const actress = this.imageMap.get(name)
    if (!actress) {
      return undefined
    }
    const file = actress[0]
    return {
      ...file,
      url: `${GFRIENDS_REP_URL}/Content/${file.folder}/${file.filename}`,
    }
  }

  /**
   * 获取所有演员数据
   */
  getAllActresses(): ActressImageMap {
    return this.imageMap
  }

  /**
   * 销毁实例
   */
  destroy(): void {
    if (this.updateTimer) {
      window.clearInterval(this.updateTimer)
      this.updateTimer = null
    }
  }

  /**
   * 从缓存加载数据
   */
  private async loadFromCache(): Promise<boolean> {
    try {
      const cachedData = await actressFaceCache.getActressData()

      if (cachedData) {
        // 过期只触发更新，下载失败时仍保留可用头像。
        this.imageMap = new Map(cachedData.imageMap)
        this.lastUpdateTime = cachedData.timestamp
        return true
      }
      return false
    }
    catch (error) {
      this.logger.error('从缓存加载数据失败:', error)
      return false
    }
  }

  /**
   * 处理并保存数据
   */
  private async processAndSaveData(data: ActressImageInfo): Promise<void> {
    const newMap: ActressImageMap = new Map()

    // 处理数据并构建查找映射
    Object.entries(data.Content).forEach(([folder, files]) => {
      Object.entries(files).forEach(([originalName, filePath]) => {
        const [, timestampStr] = filePath.split('?t=')
        const timestamp = parseInt(timestampStr, 10)
        const actressName = originalName.replace('.jpg', '')
        const file = {
          folder,
          filename: filePath,
          timestamp,
        }
        const files = newMap.get(actressName)
        if (files && files?.length > 0) {
          files.push(file)
          newMap.set(actressName, files)
        }
        else {
          newMap.set(actressName, [file])
        }
      })
    })

    if (!newMap.size)
      throw new Error('头像数据库为空')

    const timestamp = Date.now()
    await actressFaceCache.saveActressData(Array.from(newMap.entries()), timestamp)
    this.imageMap = newMap
    this.lastUpdateTime = timestamp
  }
}

// 演员头像数据库实例
export const actressFaceDB = new ActressFaceDB()
