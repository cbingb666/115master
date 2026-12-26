import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { FileName, Image } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import LocationIcon from '@/components/LocationIcon/LocationIcon'
import { I, Icon } from '@/icons'

const CloudDownloadDestinationCard = defineComponent({
  name: 'CloudDownloadDestinationCard',

  props: {
    avatar: String,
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
    const pathParts = computed(() => {
      const [restPath, lastPath] = [props.path.slice(0, -1), props.path[props.path.length - 1]]
      return {
        restPath,
        lastPath,
      }
    })

    const renderIcon = () => (
      <LocationIcon icon={pathParts.value.lastPath?.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER} size="lg" />
    )

    return () => (
      <div class="flex min-w-0 basis-full flex-col gap-1 sm:gap-2 max-sm:[&~.ui-button]:basis-0">
        <h3 class="leading-tight font-medium sm:leading-normal">保存到</h3>
        <button
          aria-label={`选择保存目录，当前：${pathParts.value.lastPath?.name ?? '未选择'}`}
          class="app-cloud-download-destination-card app-field-choice rounded-field focus-visible:outline-primary relative flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg"
          type="button"
          disabled={props.disabled}
          onClick={props.onSelectDirectory}
        >
          <div class="flex size-10 shrink-0 items-center justify-center" aria-hidden="true">
            {pathParts.value.lastPath && (
              props.avatar
                ? (
                    <Image
                      src={props.avatar}
                      class="size-full rounded-full"
                      imgClass="object-top"
                      fit="cover"
                      draggable={false}
                      fallback={() => <span class="grid size-full place-items-center">{renderIcon()}</span>}
                    />
                  )
                : renderIcon()
            )}
          </div>
          <div class="flex min-w-0 flex-1 flex-col">
            <FileName class="text-sm font-medium" name={pathParts.value.lastPath?.name ?? ''} directory />
            {pathParts.value.restPath.length > 0 && (
              <FilePathSummary class="ui-text-muted text-sm" segments={pathParts.value.restPath.map(p => p.name ?? '')} />
            )}
          </div>
          <Icon
            class="text-base-content/40 shrink-0"
            name={I.RIGHT}
            size="sm"
          />
        </button>
      </div>
    )
  },
})

export default CloudDownloadDestinationCard
