import type { Share } from '@115master/drive115'
import type { TranscodeTargetIdentity } from './model'
import { shallowRef } from 'vue'
import { isTranscodedVideo } from './model'

const pushedFileIds = new Set<string>()
const pushedPickcodes = new Set<string>()
const version = shallowRef(0)

export function markTranscodePushed(targets: readonly TranscodeTargetIdentity[]): void {
  let changed = false
  for (const target of targets) {
    if (target.fileId && !pushedFileIds.has(target.fileId)) {
      pushedFileIds.add(target.fileId)
      changed = true
    }
    if (target.pickcode && !pushedPickcodes.has(target.pickcode)) {
      pushedPickcodes.add(target.pickcode)
      changed = true
    }
  }
  if (changed)
    version.value += 1
}

export function unmarkTranscodePushed(targets: readonly TranscodeTargetIdentity[]): void {
  let changed = false
  for (const target of targets) {
    if (target.fileId && pushedFileIds.delete(target.fileId))
      changed = true
    if (target.pickcode && pushedPickcodes.delete(target.pickcode))
      changed = true
  }
  if (changed)
    version.value += 1
}

export function isTranscodePushed(target: TranscodeTargetIdentity): boolean {
  void version.value
  return Boolean(
    (target.fileId && pushedFileIds.has(target.fileId))
    || (target.pickcode && pushedPickcodes.has(target.pickcode)),
  )
}

export function isActivelyTranscoding(item: Share.Entity.FilesItem): boolean {
  if (item.fc !== 1 || item.iv !== 1 || isTranscodedVideo(item))
    return false
  return isTranscodePushed({ fileId: item.fid, pickcode: item.pc })
}

export function clearTranscodePushed(): void {
  if (pushedFileIds.size === 0 && pushedPickcodes.size === 0)
    return
  pushedFileIds.clear()
  pushedPickcodes.clear()
  version.value += 1
}
