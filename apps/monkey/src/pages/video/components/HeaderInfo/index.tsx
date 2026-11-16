import type { PropType } from 'vue'
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { format } from '@115master/utils'
import { computed, defineComponent, toDisplayString } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { isRenamePointer, playRenameRipple } from '@/utils/renameGesture'

export default defineComponent({
  name: 'HeaderInfo',
  props: {
    fileInfo: { type: Object as PropType<ReturnType<typeof useDataFileInfo>>, required: true },
    playlist: { type: Object as PropType<ReturnType<typeof useDataPlaylist>>, required: true },
    canRename: Boolean,
  },
  emits: ['rename'],
  setup(props, { emit }) {
    async function rename(event: MouseEvent) {
      if (!props.canRename || !isRenamePointer(event))
        return

      event.preventDefault()
      event.stopPropagation()
      const target = event.currentTarget as HTMLElement
      const pickCode = props.fileInfo.state.pick_code
      await playRenameRipple(target, event)
      if (target.isConnected && props.canRename && props.fileInfo.state.pick_code === pickCode)
        emit('rename')
    }

    const path = computed(() => {
      return (props.playlist.state?.path ?? []).filter(
        item => Number(item.cid) !== 0,
      )
    })

    const name = computed(() => {
      return props.fileInfo.state?.file_name?.toUpperCase() ?? ''
    })

    const position = computed(() => {
      const data = props.playlist.state?.data
      if (!data || data.length <= 1) {
        return
      }

      const index = data.findIndex(
        item => item.pc === props.fileInfo.state?.pick_code,
      )
      if (index < 0) {
        return
      }

      return `${index + 1}/${data.length}`
    })

    return () => {
      if (props.fileInfo.error) {
        return (
          <div
            key={0}
            class="text-error col-span-full"
          >
            <div class="flex items-center gap-2">
              <Icon name={I.ERROR} class="text-error" />
              {'获取文件信息失败 '}
            </div>
            <div>{toDisplayString(props.fileInfo.error)}</div>
          </div>
        )
      }

      if (props.fileInfo.isLoading || !props.fileInfo.isReady) {
        return (
          <div
            key={1}
            class="col-span-full grid min-h-11 min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] items-center gap-x-2"
          >
            <div data-app-video-title-skeleton="" class="skeleton col-span-full h-7 w-80 max-w-full rounded-lg" />
          </div>
        )
      }

      return (
        <div
          key={2}
          class="col-span-full grid min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] gap-x-2"
        >
          <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-0.5">
            <div class="col-span-full flex min-w-0 items-center gap-2">
              {position.value
                ? (
                    <span data-app-video-position="" class="ui-text-muted bg-base-300 inline-flex shrink-0 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums">{position.value}</span>
                  )
                : null}
              <div class="flex min-w-0 items-baseline gap-2">
                <h2
                  data-app-video-title=""
                  aria-label={name.value}
                  class={['flex min-w-0 text-base leading-7 font-semibold text-white sm:text-lg', props.canRename && 'relative cursor-pointer select-none']}
                  title={name.value}
                  onDblclick={rename}
                >
                  <FileName name={name.value} />
                </h2>
                <span class="ui-text-muted shrink-0 text-xs leading-5 whitespace-nowrap">{format.fileSize(Number(props.fileInfo.state?.file_size))}</span>
              </div>
            </div>
            {path.value.length
              ? (
                  <div class="col-span-full grid min-w-0 grid-cols-subgrid items-start gap-x-2 text-[13px] leading-5">
                    <Icon
                      name={I.PATH}
                      size="sm"
                      class="ui-text-muted mt-0.5 justify-self-start"
                      {...{ role: 'img' }}
                      aria-label="目录"
                      aria-hidden="false"
                    />
                    <nav
                      aria-label="目录"
                      class="breadcrumbs min-w-0 p-0 text-[13px] leading-5 text-white [&_a]:rounded-sm [&_a]:outline-none [&_a]:hover:underline [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-white"
                    >
                      <ul class="min-w-0">
                        {path.value.map(item => (
                          <li
                            key={item.cid}
                            class="max-w-fit min-w-0 flex-1 before:shrink-0"
                          >
                            <a href={`#/drive/${item.cid}`} title={item.name} class="min-w-0">
                              <FileName name={item.name} directory />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </nav>
                  </div>
                )
              : null}
          </div>
        </div>
      )
    }
  },
})
