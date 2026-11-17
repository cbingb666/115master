import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { computed, defineComponent, watch } from 'vue'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { actressFaceDB } from '@/utils/actressFaceDB'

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
    const pathParts = computed(() => {
      const [restPath, lastPath] = [props.path.slice(0, -1), props.path[props.path.length - 1]]
      return {
        restPath,
        lastPath,
      }
    })

    /** 异步获取女演员封面 */
    const actressAsyncState = useAsyncState(async () => {
      const last = pathParts.value.lastPath
      if (!last?.name) {
        return null
      }
      await actressFaceDB.init()
      const actress = await actressFaceDB.findActress(last.name.trim())
      return actress as { url: string } | null
    }, null, {
      immediate: true,
    })

    /** 监听路径变化，重新获取女演员封面 */
    watch(() => pathParts.value.lastPath?.name, () => {
      actressAsyncState.execute()
    })

    const thumbnailData = computed(() => {
      const last = pathParts.value.lastPath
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
        isFolder: true,
        isVideo: false,
        actressUrl: actressAsyncState.isReady.value && actressAsyncState.state.value?.url ? actressAsyncState.state.value.url : undefined,
        hasImagePreview: false,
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
          <div class="size-10 shrink-0">
            {thumbnailData.value && (
              <FileItemThumbnail
                {...thumbnailData.value}
              />
            )}
          </div>
          <div class="flex min-w-0 flex-1 flex-col">
            <FileName class="text-sm font-medium" name={pathParts.value.lastPath?.name ?? ''} directory />
            <FileName class="ui-text-muted text-sm" name={pathParts.value.restPath.map(p => p.name).join(' / ')} directory />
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

export default CloudDownloadDestination
