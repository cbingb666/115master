import type { FileBrowserSaveOptions } from '@/components/FileBroswer/useFileBrowserDialog'
import type { TransferTarget } from '@/components/TransferDestination/target'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import { useUserAqStore } from '@/store/userAq'
import { missingDestination, validateDestination } from './destination'

export const useTransferPreference = createSharedComposable(() => {
  const user = useUserAqStore()
  const key = computed(() => {
    const uid = user.state?.data?.uid
    return uid ? `115Master_transfer_directory:${uid}` : ''
  })
  const destination = shallowRef<TransferTarget>(missingDestination('global', '尚未设置全局默认目录'))
  const error = ref('')
  const saving = ref(false)
  const revision = ref(0)
  let session: AbortController
  let savedCid = ''
  let request = 0
  let applied = 0

  async function resolve(signal: AbortSignal) {
    if (!savedCid)
      return destination.value
    const id = ++request
    const target = await validateDestination({ source: 'global', cid: savedCid, path: [] }, signal)
    if (!signal.aborted && id > applied) {
      applied = id
      destination.value = target
    }
    return target
  }

  useEventListener(window, 'storage', (event) => {
    if (event.key === key.value || event.key === null)
      revision.value++
  })
  watch([key, revision], ([name], _, cleanup) => {
    const controller = new AbortController()
    applied = ++request
    session = controller
    cleanup(() => controller.abort())
    error.value = ''
    saving.value = false
    savedCid = ''
    try {
      if (name)
        savedCid = localStorage.getItem(name) ?? ''
    }
    catch {
      destination.value = missingDestination('global', '无法读取全局默认目录')
      return
    }
    if (!savedCid) {
      destination.value = missingDestination('global', '尚未设置全局默认目录')
      return
    }
    destination.value = missingDestination('global', '正在确认全局默认目录…')
    void resolve(controller.signal)
  }, { immediate: true, flush: 'sync' })

  async function choose(pick: (options: FileBrowserSaveOptions) => Promise<{ cid: string } | false>) {
    const name = key.value
    if (!name || saving.value)
      return
    const { signal } = session
    saving.value = true
    error.value = ''
    try {
      const selection = await pick({ intent: 'save', transfer: true, initialCid: destination.value.cid || '0', signal })
      if (!selection || signal.aborted)
        return
      const target = await validateDestination({ source: 'global', cid: selection.cid, path: [] }, signal)
      if (signal.aborted)
        return
      if (!target.cid || target.error) {
        error.value = target.error || '请选择有效目录'
        return
      }
      localStorage.setItem(name, target.cid)
      applied = ++request
      savedCid = target.cid
      destination.value = target
    }
    catch {
      if (!signal.aborted)
        error.value = '无法保存全局默认目录，请重试'
    }
    finally {
      if (!signal.aborted)
        saving.value = false
    }
  }

  return { destination, saving, error, choose, resolve, refresh: () => resolve(session.signal) }
})
