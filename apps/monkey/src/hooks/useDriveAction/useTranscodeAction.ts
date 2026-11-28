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
  count: 0,
  singlePushed: false,
}

export function useTranscodeAction() {
  const modal = useAppModal()
  const toast = useToast()

  const runItems = useLockFn(async (
    items: readonly Share.Entity.FilesItem[],
    onConfirmed?: () => void,
  ): Promise<TranscodeDialogResult> => {
    if (items.length === 0)
      return EMPTY_RESULT

    const only = items.length === 1 ? items[0] : undefined
    const input = only && isSingleAcceleratableVideo(only)
      ? {
          kind: 'single' as const,
          target: {
            fileId: only.fid,
            pickcode: only.pc,
            sha1: only.sha,
            name: only.n,
            alreadyTranscoded: isTranscodedVideo(only),
          } satisfies TranscodeSingleTarget,
        }
      : {
          kind: 'batch' as const,
          items,
        }

    const result = await openTranscodeDialog({
      input,
      api: drive115.video,
      modal,
    })

    if (result.submitted) {
      onConfirmed?.()
      toast.success(`已提交 ${result.count} 个视频加速转码`)
    }

    return result
  })

  const runVideo = useLockFn(async (target: TranscodeSingleTarget): Promise<TranscodeDialogResult> => {
    return openTranscodeDialog({
      input: { kind: 'single', target },
      api: drive115.video,
      modal,
    })
  })

  async function accelerateItems(
    items: readonly Share.Entity.FilesItem[],
    onConfirmed?: () => void,
  ): Promise<TranscodeDialogResult> {
    return (await runItems(items, onConfirmed)) ?? EMPTY_RESULT
  }

  async function accelerateVideo(target: TranscodeSingleTarget): Promise<TranscodeDialogResult> {
    return (await runVideo(target)) ?? EMPTY_RESULT
  }

  return {
    accelerateItems,
    accelerateVideo,
  }
}
