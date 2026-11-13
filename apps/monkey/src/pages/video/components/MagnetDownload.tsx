import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { openOfflineTasks } from '@/components/OfflineTasks/runtime'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useLockFn } from '@/hooks/useLockFn'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'MagnetDownload',
  props: {
    cid: String,
    path: { type: Array as PropType<Share.Entity.PathItem[]>, required: true },
  },
  setup(props) {
    const action = useCloudDownloadAction()

    const download = useLockFn(async () => {
      if (!props.cid || props.path[props.path.length - 1]?.cid !== props.cid)
        return
      await action.cloudDownload(props.cid, props.path)
    })

    return () => (
      <PlayerControlSurface>
        <Button
          variant="ghost"
          shape="circle"
          aria-label="磁力下载"
          title="磁力下载"
          disabled={!props.cid || props.path[props.path.length - 1]?.cid !== props.cid}
          onClick={download}
        >
          <Icon name={I.ADD_LINK} class={controlStyles.btn.icon} />
        </Button>
        <Button
          variant="ghost"
          shape="circle"
          aria-label="下载任务"
          title="下载任务"
          onClick={openOfflineTasks}
        >
          <Icon name={I.LIST} class={controlStyles.btn.icon} aria-hidden="true" />
        </Button>
      </PlayerControlSurface>
    )
  },
})
