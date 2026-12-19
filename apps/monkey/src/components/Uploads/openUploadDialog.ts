import type { TransferTarget } from '@/components/TransferDestination/target'
import { snapshotTarget } from '@/components/TransferDestination/target'
import { uploads } from '@/uploads/runtime'

let opening: ReturnType<typeof snapshotTarget> | undefined

export function openUploadDialog(target: TransferTarget) {
  if (uploads.dialogOpen.value)
    return
  opening = snapshotTarget(target)
  uploads.dialogOpen.value = true
}

export function takeUploadTarget() {
  const target = opening
  opening = undefined
  return target
}
