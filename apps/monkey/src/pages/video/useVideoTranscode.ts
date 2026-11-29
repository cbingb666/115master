import type { Share } from '@115master/drive115'
import type { PlayerHudNotice } from '@115master/player-ui'
import type { ComputedRef, Ref } from 'vue'
import type { useDataFileInfo } from './data/useDataFileInfo'
import { computed } from 'vue'
import { useToast } from '@/components/Toast'
import { useTranscodeAction } from '@/hooks/useDriveAction/useTranscodeAction'
import { I } from '@/icons'
import { isTranscodePushed } from '@/transcode'

interface UseVideoTranscodeOptions {
  fileInfo: ReturnType<typeof useDataFileInfo>
  fileReady: ComputedRef<boolean>
  pickCode: Ref<string | undefined>
  currentItem: ComputedRef<Share.Entity.FilesItem | undefined>
  thumbnailUnsupported: ComputedRef<boolean>
}

export function useVideoTranscode(options: UseVideoTranscodeOptions) {
  const { accelerateVideo } = useTranscodeAction()
  const toast = useToast()

  const untranscoded = computed(() => options.fileReady.value
    && (options.fileInfo.state.file_status === 0
      || (options.fileInfo.state.file_status !== 1 && options.thumbnailUnsupported.value)))

  const pushing = computed(() => options.fileReady.value
    && (Boolean(options.fileInfo.state.video_push_state)
      || isTranscodePushed({
        fileId: options.fileInfo.state.file_id,
        pickcode: options.fileInfo.state.pick_code,
      })))

  const actionLabel = computed(() => pushing.value ? '查看加速转码' : '加速转码')

  async function accelerate(notify?: (notice: PlayerHudNotice) => void) {
    if (!options.fileReady.value)
      return

    const pickcode = options.fileInfo.state.pick_code || options.pickCode.value || ''
    const fileName = options.fileInfo.state.file_name
    const result = await accelerateVideo({
      fileId: options.fileInfo.state.file_id,
      pickcode,
      sha1: options.fileInfo.state.sha1 || options.currentItem.value?.sha || '',
      name: fileName,
      alreadyPushing: pushing.value,
      alreadyTranscoded: options.fileInfo.state.file_status === 1,
    })

    if (!result.submitted)
      return

    const sameVideo = options.fileReady.value && options.fileInfo.state.pick_code === pickcode
    if (sameVideo)
      options.fileInfo.state.video_push_state = true

    const message = '已提交加速转码'
    if (notify) {
      notify({
        key: 'transcode',
        title: message,
        icon: I.TRANSCODE,
      })
    }
    else {
      toast.success(message)
    }
  }

  const sourceErrorAction = computed(() => untranscoded.value
    ? {
        label: actionLabel.value,
        description: '视频尚未转码，加速转码后可切换转码流播放。',
        onClick: () => void accelerate(),
      }
    : undefined)

  return {
    untranscoded,
    pushing,
    actionLabel,
    accelerate,
    sourceErrorAction,
  }
}
