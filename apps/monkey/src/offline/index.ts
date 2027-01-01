import type { FetchSegment } from '@115master/offline-catalog'
import { computed } from 'vue'
import { GMRequest } from '@/utils/request/gmRequest'
import { createCatalog } from './catalog'
import { definitions } from './definitions'

const fetch: FetchSegment = (url, start, end, signal) => new GMRequest({ credentials: 'omit' }).get(url, {
  headers: { Range: `bytes=${start}-${end}` },
  responseType: 'arraybuffer',
  redirect: 'error',
  timeout: 60000,
  maxResponseBytes: end - start + 1,
  signal,
})

export const catalogs = definitions.map(def => ({ def, ...createCatalog({ ...def, fetch }) }))
export const offlineVersions = computed(() => catalogs.map(item => item.current.value?.enabled ? item.current.value.generation : ''))

export async function lookupOffline(code: string, signal: AbortSignal) {
  for (const catalog of catalogs) {
    const key = catalog.def.key(code)
    if (!key || !catalog.available)
      continue
    signal.throwIfAborted()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(800)])
    try {
      const found = await catalog.lookupMany([key], deadline)
      deadline.throwIfAborted()
      if (found) {
        const result = catalog.def.resolve(code, found.rows[0], found.snapshot)
        if (result)
          return result
      }
    }
    catch {
      signal.throwIfAborted()
      if (!deadline.aborted)
        catalog.error.value = '读取失败，请重新安装资料库'
    }
  }
}
