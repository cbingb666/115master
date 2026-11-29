import type { PropType } from 'vue'
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import type { FileScore } from '@/utils/fileScore'
import { Button, Skeleton } from '@115master/ui'
import { format } from '@115master/utils'
import { onClickOutside } from '@vueuse/core'
import { computed, defineComponent, nextTick, ref, toDisplayString } from 'vue'
import FileName from '@/components/FileName'
import FileRating from '@/components/FileRating/FileRating'
import FileRatingIcon from '@/components/FileRating/FileRatingIcon'
import { I, Icon } from '@/icons'
import { isRenamePointer, playRenameRipple } from '@/utils/renameGesture'
import styles from './HeaderInfo.module.css'

export default defineComponent({
  name: 'HeaderInfo',
  props: {
    fileInfo: { type: Object as PropType<ReturnType<typeof useDataFileInfo>>, required: true },
    playlist: { type: Object as PropType<ReturnType<typeof useDataPlaylist>>, required: true },
    canRename: Boolean,
    canStar: Boolean,
    starred: Boolean,
    canRate: Boolean,
    ratingBusy: Boolean,
    score: { type: Number as PropType<FileScore>, default: 0 },
    menuOpen: Boolean,
  },
  emits: {
    rename: () => true,
    star: () => true,
    rate: (_score: FileScore) => true,
    more: (_position: { x: number, y: number }) => true,
  },
  setup(props, { emit }) {
    const ratingOpen = ref(false)
    const ratingControl = ref<HTMLDivElement>()

    function closeRating() {
      if (!ratingOpen.value)
        return

      ratingControl.value?.querySelector<HTMLInputElement>('input:focus')?.blur()
      ratingOpen.value = false
    }

    onClickOutside(ratingControl, closeRating)

    async function openRating(event: MouseEvent) {
      if (event.currentTarget instanceof HTMLButtonElement)
        event.currentTarget.blur()
      ratingOpen.value = true
      await nextTick()
      ratingControl.value?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true })
    }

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

    const fileName = computed(() => props.fileInfo.state?.file_name?.toUpperCase() ?? '')

    const name = computed(() => {
      return position.value ? `(${position.value})${fileName.value}` : fileName.value
    })

    function keepRatingActivation(event: KeyboardEvent) {
      if (event.key === ' ' || event.key === 'Enter')
        event.stopPropagation()
    }

    async function handleRatingKeydown(event: KeyboardEvent) {
      keepRatingActivation(event)
      if (!ratingOpen.value || event.key !== 'Escape')
        return

      event.preventDefault()
      event.stopPropagation()
      closeRating()
      await nextTick()
      ratingControl.value?.querySelector('button')?.focus({ preventScroll: true })
    }

    function openMore(event: MouseEvent) {
      if (event.currentTarget instanceof HTMLElement) {
        const bounds = event.currentTarget.getBoundingClientRect()
        emit('more', { x: bounds.left, y: bounds.bottom })
      }
    }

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
            class="col-span-full grid min-h-8 min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] items-center gap-x-2"
          >
            <Skeleton data-app-video-title-skeleton="" class="col-span-full h-7 w-80 max-w-full" />
          </div>
        )
      }

      const favoriteLabel = props.starred ? '取消收藏' : '收藏'
      return (
        <div
          key={2}
          class="col-span-full grid min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] gap-x-2"
        >
          <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-1">
            <div class="col-span-full flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 @min-[40rem]/player:flex-nowrap">
              <h2
                data-app-video-title=""
                aria-label={name.value}
                class={['flex min-w-0 basis-full items-center text-base leading-7 font-semibold text-inherit sm:text-lg @min-[40rem]/player:basis-auto', props.canRename && 'relative cursor-pointer select-none']}
                title={name.value}
                onDblclick={rename}
              >
                {position.value && <span class="shrink-0 tabular-nums">{`(${position.value})`}</span>}
                <FileName name={fileName.value} title={false} />
              </h2>
              <span class="ui-text-muted shrink-0 text-xs leading-5 whitespace-nowrap">{format.fileSize(Number(props.fileInfo.state?.file_size))}</span>
              <div class={styles.ratingSlot}>
                <div
                  ref={ratingControl}
                  class={styles.ratingControl}
                  data-open={ratingOpen.value ? '' : undefined}
                  onKeydown={handleRatingKeydown}
                  onKeyup={keepRatingActivation}
                >
                  <div
                    class={styles.ratingTrigger}
                    inert={ratingOpen.value || undefined}
                    aria-hidden={ratingOpen.value || undefined}
                  >
                    <Button
                      variant="ghost"
                      shape="circle"
                      size="sm"
                      class={['pointer-coarse:size-11', props.score ? 'text-primary' : 'text-inherit']}
                      aria-label={props.score ? `评分，当前 ${props.score} 星，满分 5 星` : '评分'}
                      aria-expanded={ratingOpen.value}
                      title="评分"
                      disabled={!props.canRate}
                      onClick={openRating}
                    >
                      <FileRatingIcon score={props.score} />
                    </Button>
                  </div>
                  <div
                    class={styles.ratingEditor}
                    inert={!ratingOpen.value || undefined}
                    aria-hidden={!ratingOpen.value || undefined}
                  >
                    <FileRating
                      editable
                      score={props.score}
                      disabled={!props.canRate}
                      busy={props.ratingBusy}
                      onChange={score => emit('rate', score)}
                    />
                  </div>
                </div>
              </div>
              <Button
                variant="ghost"
                shape="circle"
                size="sm"
                class={['hidden shrink-0 sm:inline-flex', props.starred ? 'text-primary' : 'ui-text-muted']}
                aria-label={favoriteLabel}
                title={favoriteLabel}
                aria-pressed={props.starred}
                disabled={!props.canStar}
                onClick={() => emit('star')}
              >
                <Icon name={props.starred ? I.BOOKMARK_FILL : I.BOOKMARK} />
              </Button>
              <Button
                variant="ghost"
                shape="circle"
                size="sm"
                class="shrink-0 text-inherit pointer-coarse:size-11"
                aria-label="更多文件操作"
                title="更多文件操作"
                aria-haspopup="menu"
                aria-expanded={props.menuOpen}
                onClick={openMore}
              >
                <Icon name={I.MORE} />
              </Button>
            </div>
            {path.value.length
              ? (
                  <div class="col-span-full grid min-w-0 grid-cols-subgrid items-start gap-x-2 text-[13px] leading-5">
                    <nav
                      aria-label="目录"
                      class="col-span-full max-w-full min-w-0 overflow-x-auto p-0 text-[13px] leading-5 text-inherit [&_a]:rounded-sm [&_a]:outline-none [&_a]:hover:underline [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-current"
                    >
                      <ul class="flex min-h-min min-w-0 items-center whitespace-nowrap">
                        {path.value.map(item => (
                          <li
                            key={item.cid}
                            class="flex max-w-fit min-w-12 flex-1 items-center [&+li]:before:ms-2 [&+li]:before:me-3 [&+li]:before:block [&+li]:before:size-1.5 [&+li]:before:shrink-0 [&+li]:before:rotate-45 [&+li]:before:border-t [&+li]:before:border-r [&+li]:before:opacity-40 [&+li]:before:content-[''] rtl:[&+li]:before:-rotate-135"
                          >
                            <a href={`#/drive/${item.cid}`} title={item.name} class="flex min-w-0 cursor-pointer items-center gap-2">
                              <FileName name={item.name} directory title={false} />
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
