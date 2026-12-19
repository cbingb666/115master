import type { TransferSource } from './destination'
import type { TransferTarget } from '@/components/TransferDestination/target'
import { createSharedComposable } from '@vueuse/core'
import { computed, onScopeDispose, watch } from 'vue'
import { openUploadDialog } from '@/components/Uploads/openUploadDialog'
import { useUserAqStore } from '@/store/userAq'
import { currentDestination, missingDestination, validateDestination } from './destination'
import { useTransferPreference } from './useTransferPreference'

type CloudDownload = (target: TransferTarget, path?: undefined, urls?: undefined, signal?: AbortSignal) => Promise<boolean>

/** 两处入口共享一次打开请求，切换账号或再次点击时作废先前的目录查询。 */
const useOpening = createSharedComposable(() => {
  const user = useUserAqStore()
  let current: AbortController | undefined
  const cancel = () => current?.abort()
  watch(() => user.state?.data?.uid, cancel, { flush: 'sync' })
  onScopeDispose(cancel)
  return () => {
    cancel()
    current = new AbortController()
    return current.signal
  }
})

export interface TransferView {
  active: boolean
  refreshing?: boolean
  items?: readonly { fc: number, cid?: string }[]
  nav: { area: string, cid: string }
  isSearch: boolean
  query: { tags: string }
  error: unknown
  path: TransferTarget['path']
  beginRefresh: () => () => Promise<boolean>
}

export function useTransferEntry(source: TransferSource, getView: () => TransferView | undefined, cloudDownload: CloudDownload) {
  const begin = useOpening()
  const preference = source === 'global' ? useTransferPreference() : undefined
  if (preference) {
    watch([() => getView()?.items, () => getView()?.nav.cid], ([items, current], [previous, origin]) => {
      const { path } = preference.destination.value
      if (origin !== current || !items || !previous || !path.length)
        return
      const removed = path.some(({ cid }) => cid !== '0'
        && previous.some(item => item.fc === 0 && item.cid === cid)
        && !items.some(item => item.fc === 0 && item.cid === cid))
      if (removed)
        void preference.refresh()
    })
    watch(() => getView()?.refreshing, (refreshing, previous) => {
      if (previous && refreshing === false)
        void preference.refresh()
    })
  }
  const destination = preference?.destination ?? computed(() => {
    const store = getView()
    if (!store?.active || store.nav.area !== 'all' || store.isSearch || store.query.tags)
      return currentDestination('', [])
    if (store.error)
      return missingDestination('current', '无法访问当前目录，请重新选择目录')
    return currentDestination(store.nav.cid, store.path)
  })

  async function open(kind: 'upload' | 'offline', closed?: Promise<void>) {
    const signal = begin()
    const target = preference ? preference.resolve(signal) : validateDestination(destination.value, signal)
    const refresh = kind === 'offline' ? getView()?.beginRefresh() : undefined
    const [checked] = await Promise.all([target, closed])
    if (signal.aborted)
      return
    if (kind === 'upload') {
      openUploadDialog(checked, signal)
      return
    }
    if (await cloudDownload(checked, undefined, undefined, signal) && !signal.aborted)
      await refresh?.()
  }

  const preview = computed(() => {
    const { cid, path, error } = destination.value
    return cid && !error ? { cid, label: path.map(item => item.name).join(' / ') } : null
  })
  return { destination, preview, open }
}
