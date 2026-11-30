import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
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
      <Button
        variant="ghost"
        shape="circle"
        size="sm"
        class="x-player-toolbar-button"
        aria-label="磁力下载"
        title="磁力下载"
        disabled={!props.cid || props.path[props.path.length - 1]?.cid !== props.cid}
        onClick={download}
      >
        <Icon name={I.ADD_LINK} size="custom" class="x-player-toolbar-icon" />
      </Button>
    )
  },
})
