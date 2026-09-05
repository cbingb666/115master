import type { LocationSource } from './locationCatalog'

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
    load: async () => [{ key: 'root:0', label: '根目录', cid: '0' }],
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
