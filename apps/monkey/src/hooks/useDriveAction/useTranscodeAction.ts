import type { Share } from '@115master/drive115'
import type { TranscodeDialogResult } from '@/components/Transcode'
import type { TranscodeSingleTarget } from '@/transcode'
import { useAppModal } from '@/app/modal'
import { useToast } from '@/components/Toast'
import { openTranscodeDialog } from '@/components/Transcode'
import { useLockFn } from '@/hooks/useLockFn'
import { isSingleAcceleratableVideo, isTranscodedVideo } from '@/transcode'
import { drive115 } from '@/utils/drive115Instance'

const EMPTY_RESULT: TranscodeDialogResult = {
  submitted: false,
}

export function useTranscodeAction() {
  const modal = useAppModal()
  const toast = useToast()

  const runItem = useLockFn(async (
    item: Share.Entity.FilesItem,
    onConfirmed?: () => void,
  ): Promise<TranscodeDialogResult> => {
    if (!isSingleAcceleratableVideo(item))
      return EMPTY_RESULT

    const parsedSize = Number(item.s)
    const target: TranscodeSingleTarget = {
      fileId: item.fid,
      pickcode: item.pc,
      sha1: item.sha,
      name: item.n,
      size: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : undefined,
      extension: item.ico || undefined,
      alreadyTranscoded: isTranscodedVideo(item),
    }

    const result = await openTranscodeDialog({
      target,
      api: drive115.video,
      modal,
    })

    if (result.submitted) {
      onConfirmed?.()
      toast.success('已提交加速转码')
    }

    return result
  })

  const runVideo = useLockFn(async (target: TranscodeSingleTarget): Promise<TranscodeDialogResult> => {
    return openTranscodeDialog({
      target,
      api: drive115.video,
      modal,
    })
  })

  async function accelerateItem(
    item: Share.Entity.FilesItem,
    onConfirmed?: () => void,
  ): Promise<TranscodeDialogResult> {
    return (await runItem(item, onConfirmed)) ?? EMPTY_RESULT
  }

  async function accelerateVideo(target: TranscodeSingleTarget): Promise<TranscodeDialogResult> {
    return (await runVideo(target)) ?? EMPTY_RESULT
  }

  return {
    accelerateItem,
    accelerateVideo,
  }
}
