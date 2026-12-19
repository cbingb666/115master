import type { TransferDestination, TransferSource } from './destination'
import { createSharedComposable } from '@vueuse/core'
import { computed, onScopeDispose, watch } from 'vue'
import { useUserAqStore } from '@/store/userAq'
import { currentDestination, missingDestination, validateDestination } from './destination'
import { useTransferPreference } from './useTransferPreference'

interface TransferForms {
  upload: (target: TransferDestination, signal: AbortSignal) => void
  offline: (target: TransferDestination, signal: AbortSignal) => Promise<boolean>
}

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

interface TransferView {
  active: boolean
  nav: { area: string, cid: string }
  isSearch: boolean
  query: { tags: string }
  error: unknown
  path: TransferDestination['path']
  beginRefresh: () => () => Promise<boolean>
}

export function useTransferEntry(source: TransferSource, store: TransferView, forms: TransferForms, beforeOpen?: () => Promise<void>) {
  const begin = useOpening()
  const preference = source === 'global' ? useTransferPreference() : undefined
  const destination = preference?.destination ?? computed(() => {
    if (!store.active || store.nav.area !== 'all' || store.isSearch || store.query.tags)
      return currentDestination('', [])
    if (store.error)
      return missingDestination('current', '无法访问当前目录，请重新选择目录')
    return currentDestination(store.nav.cid, store.path)
  })

  async function open(kind: keyof TransferForms) {
    const signal = begin()
    const target = preference ? preference.resolve(signal) : validateDestination(destination.value, signal)
    const refresh = kind === 'offline' ? store.beginRefresh() : undefined
    const [checked] = await Promise.all([target, beforeOpen?.()])
    if (signal.aborted)
      return
    if (kind === 'upload') {
      forms.upload(checked, signal)
      return
    }
    if (await forms.offline(checked, signal) && !signal.aborted)
      await refresh?.()
  }

  return { destination, open }
}
