import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { TransferTarget } from '@/components/TransferDestination/target'
import { computed, defineComponent } from 'vue'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import TransferDestination from '@/components/TransferDestination/TransferDestination'
import { useActressAvatar } from '@/hooks/useActressAvatar'

const CloudDownloadDestination = defineComponent({
  name: 'CloudDownloadDestination',

  props: {
    disabled: Boolean,
    source: String as PropType<TransferTarget['source']>,
    manual: Boolean,
    error: String,
    onReset: Function as PropType<() => void>,
    path: {
      type: Array as PropType<Partial<Share.Entity.PathItem>[]>,
      required: true,
    },
    onSelectDirectory: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const lastPath = computed(() => props.path[props.path.length - 1])
    const actressUrl = useActressAvatar(() => lastPath.value?.name)

    const thumbnailData = computed(() => {
      const last = lastPath.value
      if (!last)
        return null

      /** 使用完整的文件夹信息，如果没有则使用基础信息 */
      const data = {
        n: last.name || '',
        cid: last.cid || '',
        fc: 0 as const,
        iv: 0,
      } as Share.Entity.FilesItem

      return {
        data,
        isVideo: false,
        actressUrl: actressUrl.value,
        hasImagePreview: false,
      }
    })

    return () => (
      <TransferDestination
        source={props.source}
        manual={props.manual}
        disabled={props.disabled}
        segments={props.path.map(item => item.name ?? '')}
        canReset={!!props.onReset}
        error={props.error}
        onReset={props.onReset}
        onChange={props.onSelectDirectory}
      >
        {thumbnailData.value && (
          <div class="size-8 shrink-0 sm:size-10">
            <FileItemThumbnail {...thumbnailData.value} />
          </div>
        )}
      </TransferDestination>
    )
  },
})

export default CloudDownloadDestination
