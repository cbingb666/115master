import type { Drive115 } from '@115master/drive115'
import type { LocationSource } from './locationCatalog'
import { ALL_FILES_LABEL } from '@/constants'

export interface ShortcutLocationStore {
  items: readonly {
    id: string
    name: string
  }[]
  error: Error | null
  load: () => Promise<void>
}

export interface OfflineDownloadPathResult {
  state: boolean
  message?: string
  data: readonly {
    file_id: string
    file_name: string
  }[]
}

export interface OfflineDownloadPathSource {
  getOfflineDownloadPath: () => Promise<OfflineDownloadPathResult>
}

/** 同一目录选择器实例中，默认目录与最近保存共用单次 downpath 请求，避免重复请求且支持重试刷新。 */
export function shareOfflineDownloadPath(
  offline: OfflineDownloadPathSource,
): OfflineDownloadPathSource {
  let inflight: Promise<OfflineDownloadPathResult> | undefined
  return {
    getOfflineDownloadPath() {
      if (!inflight) {
        inflight = offline.getOfflineDownloadPath().finally(() => {
          inflight = undefined
        })
      }
      return inflight
    },
  }
}

export function createRootLocationSource(): LocationSource {
  return {
    key: 'root',
    label: '位置',
    order: 10,
    load: async () => [{ key: 'root:0', label: ALL_FILES_LABEL, cid: '0' }],
  }
}

export function createDefaultLocationSource(
  offline: OfflineDownloadPathSource,
): LocationSource {
  return {
    key: 'default',
    label: '默认目录',
    order: 15,
    async load(signal) {
      const result = await offline.getOfflineDownloadPath()
      if (signal.aborted)
        return []
      if (!result.state)
        throw new Error(result.message || '加载默认目录失败')
      const first = result.data[0]
      if (!first)
        return []
      return [{
        key: `default:${first.file_id}`,
        label: first.file_id === '0' ? ALL_FILES_LABEL : first.file_name,
        cid: first.file_id,
      }]
    },
  }
}

export function createShortcutLocationSource(store: ShortcutLocationStore): LocationSource {
  return {
    key: 'shortcuts',
    label: '快捷入口',
    order: 20,
    async load(signal) {
      await store.load()
      if (signal.aborted)
        return []
      if (store.error && store.items.length === 0)
        throw store.error
      return store.items.map(item => ({
        key: `shortcut:${item.id}`,
        label: item.name,
        cid: item.id,
      }))
    },
  }
}

export function createRecentLocationSource(
  offline: OfflineDownloadPathSource,
): LocationSource {
  return {
    key: 'recent',
    label: '最近保存',
    order: 30,
    async load(signal) {
      const result = await offline.getOfflineDownloadPath()
      if (signal.aborted)
        return []
      if (!result.state)
        throw new Error(result.message || '加载最近保存目录失败')
      return result.data.map(item => ({
        key: `recent:${item.file_id}`,
        label: item.file_id === '0' ? ALL_FILES_LABEL : item.file_name,
        cid: item.file_id,
      }))
    },
  }
}

export function createMoveLocationSource(
  file: Pick<Drive115['file'], 'getMoveTargets'>,
): LocationSource {
  return {
    key: 'moves',
    label: '最近移动',
    order: 30,
    async load(signal) {
      const result = await file.getMoveTargets()
      if (signal.aborted)
        return []
      if (!result.state)
        throw new Error(result.message || '加载最近移动目录失败')
      return result.data.list.map(item => ({
        key: `move:${item.cid}`,
        label: item.cid === '0' ? ALL_FILES_LABEL : item.n,
        cid: item.cid,
      }))
    },
  }
}
