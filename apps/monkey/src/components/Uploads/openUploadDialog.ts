import type { TransferTarget } from '@/components/TransferDestination/target'
import { watch } from 'vue'
import { snapshotTarget } from '@/components/TransferDestination/target'
import { uploads } from '@/uploads/runtime'

let opening: ReturnType<typeof snapshotTarget> | undefined

export function openUploadDialog(target: TransferTarget, signal?: AbortSignal) {
  if (uploads.dialogOpen.value || signal?.aborted)
    return
  opening = snapshotTarget(target)
  uploads.dialogOpen.value = true
  if (signal) {
    const cancel = () => uploads.dialogOpen.value = false
    signal.addEventListener('abort', cancel, { once: true })
    watch(uploads.dialogOpen, () => {
      signal.removeEventListener('abort', cancel)
      opening = undefined
    }, { once: true, flush: 'sync' })
  }
}

export function takeUploadTarget() {
  const target = opening
  opening = undefined
  return target
}
