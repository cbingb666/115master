import type { PropType } from 'vue'
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { format } from '@115master/utils'
import { computed, defineComponent, toDisplayString } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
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

    const styles = clsx({
      /** 容器样式 */
      container: {
        main: 'col-span-full grid min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] gap-x-2',
        error: 'text-error col-span-full',
      },
      /** 文件信息样式 */
      fileInfo: {
        container: 'col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-0.5',
        title: 'col-span-full flex min-w-0 items-center gap-2',
        name: 'flex min-w-0 text-base leading-7 font-semibold text-white sm:text-lg',
        position: 'ui-text-muted bg-base-300 inline-flex shrink-0 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums',
        size: 'ui-text-muted shrink-0 text-xs leading-5 whitespace-nowrap',
        path: {
          container: [
            'breadcrumbs',
            'min-w-0 p-0 text-[13px] leading-5 text-white [&_a]:rounded-sm [&_a]:outline-none [&_a]:hover:underline [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-white',
          ],
        },
      },
    })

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
            class={styles.container.error}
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
            class={['min-h-11 items-center', styles.container.main]}
          >
            <div data-app-video-title-skeleton="" class="skeleton col-span-full h-7 w-80 max-w-full rounded-lg" />
          </div>
        )
      }

      return (
        <div
          key={2}
          class={styles.container.main}
        >
          <div class={styles.fileInfo.container}>
            <div class={styles.fileInfo.title}>
              {position.value
                ? (
                    <span data-app-video-position="" class={styles.fileInfo.position}>{position.value}</span>
                  )
                : null}
              <div class="flex min-w-0 items-baseline gap-2">
                <h2
                  data-app-video-title=""
                  aria-label={name.value}
                  class={[styles.fileInfo.name, props.canRename && 'relative cursor-pointer select-none']}
                  title={name.value}
                  onDblclick={rename}
                >
                  <FileName name={name.value} />
                </h2>
                <span class={styles.fileInfo.size}>{format.fileSize(Number(props.fileInfo.state?.file_size))}</span>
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
                      class={styles.fileInfo.path.container}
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
