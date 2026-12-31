import type { KeyValueCache, MovieTransport } from '../model/types.ts'
import type { GfriendsAliasIndex } from './gfriendsAliases.ts'
import { ACTRESS_CACHE_NAMESPACE, GFRIENDS_CACHE_KEY } from '../cache/keys.ts'
import { indexGfriendsAliases } from './gfriendsAliases.ts'

export interface ActressImageEntry {
  folder: string
  filename: string
  timestamp: number
}

export interface ActressImageInfo {
  Content: Record<string, Record<string, string>>
  Information?: {
    TotalNum: number
    TotalSize: number
    Timestamp: number
  }
}

export type ActressImageMap = Map<string, ActressImageEntry[]>

export interface ActressFaceCacheData {
  imageMap: Array<[string, ActressImageEntry[]]>
  timestamp: number
}

export interface ActressFaceLogger {
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

export interface GfriendsActressDBOptions {
  transport: MovieTransport
  /** 演员头像仓库基础地址（由宿主按自身 CDN 策略注入） */
  repoBaseUrl: string
  /** Filetree.json 候选下载地址列表（按顺序尝试，主源失败时自动回退） */
  filetreeUrls: readonly string[]
  cache?: KeyValueCache
  cacheNamespace?: string
  cacheKey?: string
  notify?: (message: string) => void
  logger?: ActressFaceLogger
  cacheDurationMs?: number
}

const DEFAULT_CACHE_DURATION_MS = 24 * 60 * 60 * 1000

export class GfriendsActressDB {
  private readonly cacheDurationMs: number
  private readonly cacheNamespace: string
  private readonly cacheKey: string
  private readonly repoBaseUrl: string
  private readonly filetreeUrls: readonly string[]
  private imageMap: ActressImageMap = new Map()
  private aliasIndex?: GfriendsAliasIndex
  private lastUpdateTime = -1
  private initPromise: Promise<void> | null = null

  constructor(private readonly options: GfriendsActressDBOptions) {
    this.cacheDurationMs = options.cacheDurationMs ?? DEFAULT_CACHE_DURATION_MS
    this.cacheNamespace = options.cacheNamespace ?? ACTRESS_CACHE_NAMESPACE
    this.cacheKey = options.cacheKey ?? GFRIENDS_CACHE_KEY
    this.repoBaseUrl = options.repoBaseUrl.replace(/\/+$/, '')
    this.filetreeUrls = [...options.filetreeUrls]
  }

  /** 初始化数据库，重复调用复用同一次初始化 Promise。 */
  async init({ notify = true } = {}): Promise<void> {
    this.initPromise ??= (async () => {
      await this.loadFromCache()
      if (await this.checkUpdate())
        await this.updateDB({ notify })
    })().catch((error) => {
      this.initPromise = null
      if (!this.imageMap.size)
        throw error
    })
    await this.initPromise
  }

  /** 从远程拉取并刷新演员头像索引，主源失败时自动回退备用源。 */
  async updateDB({ notify = true } = {}): Promise<void> {
    try {
      if (!this.filetreeUrls.length)
        throw new Error('未配置头像索引数据源地址')
      if (notify)
        this.options.notify?.('正在更新头像库…')
      for (const [index, url] of this.filetreeUrls.entries()) {
        try {
          const response = await this.options.transport(url, {
            method: 'GET',
            timeout: 30000,
            responseType: 'text',
            redirect: 'follow',
          })
          if (!response.ok)
            throw new Error(`HTTP ${response.status}`)
          const data: ActressImageInfo = await response.json()
          await this.processAndSaveData(data)
          if (notify)
            this.options.notify?.('头像库已更新')
          return
        }
        catch (error) {
          this.options.logger?.warn('头像数据源更新失败:', url, error)
          if (index === this.filetreeUrls.length - 1)
            throw error
        }
      }
    }
    catch (error) {
      if (notify)
        this.options.notify?.('头像库更新失败')
      this.options.logger?.error('更新头像数据库失败:', error)
      throw error
    }
  }

  async checkUpdate(): Promise<boolean> {
    return Date.now() - this.lastUpdateTime >= this.cacheDurationMs
  }

  async getAliasIndex(): Promise<GfriendsAliasIndex> {
    await this.init({ notify: false })
    return this.aliasIndex ??= indexGfriendsAliases(this.imageMap)
  }

  async findActress(name: string): Promise<(ActressImageEntry & { url: string }) | undefined> {
    await this.initPromise
    const actress = this.imageMap.get(name)
    if (!actress?.length)
      return undefined
    const file = actress[0]!
    return {
      ...file,
      url: `${this.repoBaseUrl}/Content/${file.folder}/${file.filename}`,
    }
  }

  private async loadFromCache(): Promise<boolean> {
    if (!this.options.cache)
      return false
    try {
      const entry = await this.options.cache.getEntry<ActressFaceCacheData>(
        this.cacheNamespace,
        this.cacheKey,
        { includeExpired: true },
      )
      const cachedData = entry && !entry.negative ? entry.value : null
      if (cachedData) {
        this.imageMap = new Map(cachedData.imageMap)
        this.aliasIndex = undefined
        this.lastUpdateTime = cachedData.timestamp
        return true
      }
      return false
    }
    catch (error) {
      this.options.logger?.error('从缓存加载数据失败:', error)
      return false
    }
  }

  private async processAndSaveData(data: ActressImageInfo): Promise<void> {
    const newMap: ActressImageMap = new Map()
    Object.entries(data.Content ?? {}).forEach(([folder, files]) => {
      Object.entries(files).forEach(([originalName, filePath]) => {
        const [, timestampStr] = filePath.split('?t=')
        const timestamp = Number.parseInt(timestampStr, 10)
        const actressName = originalName.replace('.jpg', '')
        const file: ActressImageEntry = {
          folder,
          filename: filePath,
          timestamp,
        }
        const existing = newMap.get(actressName)
        if (existing && existing.length > 0)
          existing.push(file)
        else
          newMap.set(actressName, [file])
      })
    })

    if (!newMap.size)
      throw new Error('暂无头像数据')

    const timestamp = Date.now()
    await this.options.cache?.set<ActressFaceCacheData>(
      this.cacheNamespace,
      this.cacheKey,
      { imageMap: Array.from(newMap.entries()), timestamp },
      { ttlMs: this.cacheDurationMs },
    )
    this.imageMap = newMap
    this.aliasIndex = undefined
    this.lastUpdateTime = timestamp
  }
}
