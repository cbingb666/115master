import type { Drive115 } from '@115master/drive115'
import type { LocationSource } from './locationCatalog'
import { ALL_FILES_LABEL } from '@/constants'

interface ShortcutStore {
  items: readonly {
    id: string
    name: string
  }[]
  error: Error | null
  load: () => Promise<void>
}

export function createRootLocationSource(): LocationSource {
  return {
    key: 'root',
    label: '位置',
    order: 10,
    load: async () => [{ key: 'root:0', label: ALL_FILES_LABEL, cid: '0' }],
  }
}

export function createShortcutLocationSource(store: ShortcutStore): LocationSource {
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
  offline: Pick<Drive115['offline'], 'getOfflineDownloadPath'>,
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
