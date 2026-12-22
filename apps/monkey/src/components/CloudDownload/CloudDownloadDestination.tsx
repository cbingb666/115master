import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { computed, defineComponent } from 'vue'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import CloudDownloadDestinationCard from './CloudDownloadDestinationCard'

const CloudDownloadDestination = defineComponent({
  name: 'CloudDownloadDestination',

  props: {
    disabled: Boolean,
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
    const lastName = computed(() => props.path[props.path.length - 1]?.name)
    const actressUrl = useActressAvatar(() => lastName.value)

    return () => (
      <CloudDownloadDestinationCard
        disabled={props.disabled}
        path={props.path}
        onSelectDirectory={props.onSelectDirectory}
        v-slots={{
          thumbnail: (last: Partial<Share.Entity.PathItem>) => (
            <FileItemThumbnail
              data={{
                n: last.name || '',
                cid: last.cid || '',
                fc: 0 as const,
                iv: 0,
              } as Share.Entity.FilesItem}
              isVideo={false}
              actressUrl={actressUrl.value}
              hasImagePreview={false}
            />
          ),
        }}
      />
    )
  },
})

export default CloudDownloadDestination
