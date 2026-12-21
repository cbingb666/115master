import type { Share } from '@115master/drive115'
import type { OriginalImageResult } from './originalImage'
import { getFilesItemId } from '@/utils/filesItem'

interface PreloadPolicy {
  browseInterval: number
  saveData?: boolean
  effectiveType?: string
  deviceMemory?: number
  maxCacheBytes?: number
}

interface PreloadLoader {
  prefetch?: (item: Share.Entity.FilesItem, signal: AbortSignal) => Promise<OriginalImageResult>
  setCurrent?: (item: Share.Entity.FilesItem) => void
}

/** 数量只控制预取窗口；下载仍逐张进行，API 由共享队列限流。 */
export function originalPreloadCount(policy: PreloadPolicy) {
  if (policy.saveData || ['slow-2g', '2g', '3g'].includes(policy.effectiveType ?? '') || (policy.deviceMemory !== undefined && policy.deviceMemory <= 4))
    return 2
  return policy.browseInterval < 700 ? 6 : 4
}

/** 窗口随当前图片移动，保留重叠请求，取消已经不相关的后台下载。 */
export function createOriginalImagePreloader(loader: PreloadLoader) {
  let targets: Share.Entity.FilesItem[] = []
  let active: { id: string, controller: AbortController } | undefined
  let enabled = false
  let disposed = false
  const attempted = new Set<string>()

  function pump() {
    if (!enabled || disposed || active || !loader.prefetch)
      return
    const item = targets.find(candidate => !attempted.has(getFilesItemId(candidate)))
    if (!item)
      return
    const id = getFilesItemId(item)
    attempted.add(id)
    const request = { id, controller: new AbortController() }
    active = request
    void loader.prefetch(item, request.controller.signal).catch(() => {}).finally(() => {
      if (active === request)
        active = undefined
      pump()
    })
  }

  function refresh(files: Share.Entity.FilesItem[], index: number, direction: -1 | 1, policy: PreloadPolicy) {
    if (disposed || !files[index])
      return
    loader.setCurrent?.(files[index]!)
    const count = originalPreloadCount(policy)
    const budget = policy.maxCacheBytes ?? 96 * 1024 * 1024
    const currentSize = Number(files[index]!.s)
    let bytes = currentSize > 0 && currentSize <= 64 * 1024 * 1024 ? currentSize : 0
    targets = []
    const add = (offset: number) => {
      const item = files[index + offset]
      if (item && targets.length < count) {
        const size = Number(item.s) || 0
        // 先为近邻留出空间，避免远处大图把刚预取的下一张驱逐出缓存。
        if (size > 0 && bytes + size > budget)
          return
        targets.push(item)
        bytes += Math.max(0, size)
      }
    }
    add(direction)
    add(-direction)
    for (let distance = 2; distance <= count; distance++)
      add(direction * distance)
    for (let distance = 2; distance <= count; distance++)
      add(-direction * distance)
    const ids = new Set(targets.map(getFilesItemId))
    for (const id of attempted) {
      if (!ids.has(id))
        attempted.delete(id)
    }
    // 快翻可能在前台接管前就离开当前图，保留仍在窗口内的预取。
    if (active && active.id !== getFilesItemId(files[index]!) && !ids.has(active.id))
      active.controller.abort()
    pump()
  }

  return {
    select(files: Share.Entity.FilesItem[], index: number, direction: -1 | 1, policy: PreloadPolicy) {
      enabled = false
      // 再次进入窗口时交给 loader 检查缓存有效期；命中缓存不会新增请求。
      attempted.clear()
      if (active)
        attempted.add(active.id)
      refresh(files, index, direction, policy)
    },
    refresh,
    start() {
      enabled = true
      pump()
    },
    pause() {
      enabled = false
    },
    dispose() {
      disposed = true
      enabled = false
      targets = []
      active?.controller.abort()
    },
  }
}
