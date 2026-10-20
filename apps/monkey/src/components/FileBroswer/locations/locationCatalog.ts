import type { Ref } from 'vue'
import { shallowRef } from 'vue'

export interface LocationItem {
  key: string
  label: string
  cid: string
}

export interface LocationGroup {
  key: string
  label: string
  order: number
  state: 'loading' | 'ready' | 'stale' | 'error'
  items: readonly LocationItem[]
  error?: {
    message: string
    retryable: boolean
  }
}

export interface LocationSource {
  key: string
  label: string
  order: number
  load: (signal: AbortSignal) => Promise<readonly LocationItem[]>
}

export interface LocationCatalog {
  groups: Readonly<Ref<readonly LocationGroup[]>>
  load: () => Promise<void>
  retry: (key: string) => Promise<void>
}

export function createLocationCatalog(sources: readonly LocationSource[]): LocationCatalog {
  const ordered = [...sources].sort((a, b) => a.order - b.order)
  const groups = shallowRef<readonly LocationGroup[]>(ordered.map(source => ({
    key: source.key,
    label: source.label,
    order: source.order,
    state: 'loading',
    items: [],
  })))
  let controller: AbortController | undefined
  let generation = 0

  async function read(
    source: LocationSource,
    signal: AbortSignal,
    previous?: LocationGroup,
  ): Promise<LocationGroup> {
    try {
      return {
        key: source.key,
        label: source.label,
        order: source.order,
        state: 'ready',
        items: await source.load(signal),
      }
    }
    catch (cause) {
      return {
        key: source.key,
        label: source.label,
        order: source.order,
        state: previous?.items.length ? 'stale' : 'error',
        items: previous?.items ?? [],
        error: {
          message: cause instanceof Error ? cause.message : String(cause),
          retryable: typeof cause === 'object'
            && cause !== null
            && 'retryable' in cause
            && cause.retryable === true,
        },
      }
    }
  }

  async function load() {
    const current = ++generation
    controller?.abort()
    const active = new AbortController()
    controller = active
    const previous = new Map(groups.value.map(group => [group.key, group]))
    groups.value = ordered.map(source => ({
      key: source.key,
      label: source.label,
      order: source.order,
      state: 'loading',
      items: previous.get(source.key)?.items ?? [],
    }))
    await Promise.all(ordered.map(async (source) => {
      const group = await read(source, active.signal, previous.get(source.key))
      if (current === generation && !active.signal.aborted)
        groups.value = groups.value.map(item => item.key === source.key ? group : item)
    }))
  }

  async function retry(key: string) {
    const source = ordered.find(item => item.key === key)
    if (!source)
      return
    const current = ++generation
    controller?.abort()
    const active = new AbortController()
    controller = active
    const previous = groups.value.find(item => item.key === key)
    groups.value = groups.value.map(item => item.key === key
      ? { ...item, state: 'loading', error: undefined }
      : item)
    const group = await read(source, active.signal, previous)
    if (current === generation && !active.signal.aborted)
      groups.value = groups.value.map(item => item.key === key ? group : item)
  }

  return { groups, load, retry }
}
