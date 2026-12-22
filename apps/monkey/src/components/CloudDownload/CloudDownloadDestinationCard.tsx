import type { Share } from '@115master/drive115'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import { FileName } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import LocationIcon from '@/components/LocationIcon/LocationIcon'
import { I, Icon } from '@/icons'

/** 站内外共用的离线下载保存位置卡片；缩略图通过 slot 注入以解耦站内演员头像库。 */
const CloudDownloadDestinationCard = defineComponent({
  name: 'CloudDownloadDestinationCard',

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
  slots: Object as SlotsType<{
    thumbnail?: (last: Partial<Share.Entity.PathItem>) => VNodeChild
  }>,
  setup(props, { slots }) {
    const pathParts = computed(() => {
      const [restPath, lastPath] = [props.path.slice(0, -1), props.path[props.path.length - 1]]
      return {
        restPath,
        lastPath,
      }
    })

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
          <div class="flex size-10 shrink-0 items-center justify-center">
            {pathParts.value.lastPath && (
              slots.thumbnail?.(pathParts.value.lastPath) ?? (
                <LocationIcon
                  icon={pathParts.value.lastPath.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER}
                  size="lg"
                />
              )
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
