import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Button, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { isActivelyTranscoding, isUntranscodedVideo } from '@/transcode'

const DriveTranscodeButton = defineComponent({
  name: 'DriveTranscodeButton',
  props: {
    items: {
      type: Array as PropType<readonly Share.Entity.FilesItem[]>,
      required: true,
    },
  },
  emits: {
    accelerate: (_items: readonly Share.Entity.FilesItem[]) => true,
  },
  setup(props, { emit }) {
    const untranscodedVideos = computed(() =>
      props.items.filter(item => isUntranscodedVideo(item) && !isActivelyTranscoding(item)),
    )

    return () => {
      const count = untranscodedVideos.value.length
      if (count === 0)
        return null

      return (
        <Tooltip content={`批量加速当前列表 ${count} 个未转码视频`}>
          <Button
            color="warning"
            variant="soft"
            size="sm"
            class="gap-1.5 rounded-full whitespace-nowrap"
            aria-label={`加速当前列表 ${count} 个未转码视频`}
            data-app-drive-transcode=""
            onClick={() => emit('accelerate', untranscodedVideos.value)}
          >
            <Icon name={I.TRANSCODE} size="sm" aria-hidden="true" />
            <span class="tabular-nums">{`加速 ${count}`}</span>
          </Button>
        </Tooltip>
      )
    }
  },
})

export default DriveTranscodeButton
