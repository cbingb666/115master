import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Button, Image } from '@115master/ui'
import { format } from '@115master/utils'
import { useMediaQuery } from '@vueuse/core'
import dayjs from 'dayjs'
import { computed, defineComponent, shallowRef } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance, cardMoreButtonHover } from '@/components/FileItem/appearance'
import FileItemCheckbox from '@/components/FileItem/FileItemCheckbox'
import FileName from '@/components/FileName'
import { ALL_FILES_LABEL } from '@/constants'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'TrashItem',
  inheritAttrs: false,
  props: {
    item: { type: Object as PropType<Share.Entity.RbItem>, required: true },
    view: { type: String as PropType<'list' | 'card'>, default: 'list' },
    index: { type: Number, default: 0 },
    setsize: { type: Number, default: 0 },
    selected: Boolean,
    selecting: Boolean,
    disabled: Boolean,
    menuOpen: { type: Boolean, default: false },
    onToggle: { type: Function as PropType<(checked: boolean) => void>, required: true },
    onMore: { type: Function as PropType<(position: { x: number, y: number }) => void>, default: undefined },
  },
  setup(props, { attrs }) {
    const itemRef = shallowRef<HTMLElement>()
    const inViewport = useViewportVisibility(itemRef)
    const canHover = useMediaQuery('(hover: hover)')
    const hoverSelect = computed(() => props.view === 'list' && canHover.value && !props.disabled)
    const reserveCheckboxSpace = computed(() => props.view === 'list' && (props.selecting || canHover.value))
    const isFolder = computed(() => props.item.type === '2')
    const unavailable = computed(() => props.item.status === '-1' || !props.item.id)
    const originLocation = computed(() => Number(props.item.cid) === 0 ? ALL_FILES_LABEL : props.item.parent_name || ALL_FILES_LABEL)
    const iconData = computed(() => ({
      fc: (isFolder.value ? 0 : 1) as 0 | 1,
      iv: props.item.iv ?? 0,
      ico: (props.item.ico || props.item.file_name.split('.').pop() || '').toLowerCase(),
      vdi: props.item.vdi,
    }))
    const deletedIso = computed(() => {
      const value = Number(props.item.dtime)
      if (!Number.isFinite(value) || value <= 0)
        return undefined
      const parsed = dayjs.unix(value)
      return parsed.isValid() ? parsed.toISOString() : undefined
    })
    const deletedFull = computed(() => format.dateTime(props.item.dtime))
    const deletedLabel = computed(() => format.recentDateTime(props.item.dtime))
    const fileSizeLabel = computed(() => isFolder.value ? null : format.fileSize(Number(props.item.file_size)))

    function renderThumbnail() {
      return (
        <span
          class="
            group-data-[view-type=card]:bg-base-content/10 flex shrink-0 items-center
            justify-center group-data-[view-type=card]:relative
            group-data-[view-type=card]:aspect-video group-data-[view-type=card]:w-full
            group-data-[view-type=list]:relative
            group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]
          "
        >
          {props.item.u
            ? (
                <Image
                  class="
                    group-data-[view-type=list]:ring-base-content/10
                    group-data-[view-type=card]:absolute
                    group-data-[view-type=card]:aspect-square group-data-[view-type=card]:h-[70%]
                    group-data-[view-type=card]:rounded-md
                    group-data-[view-type=card]:transition-all group-data-[view-type=card]:ease-[var(--ui-ease-move)]
                    group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]
                    group-data-[view-type=list]:rounded-sm
                    group-data-[view-type=list]:ring-1
                  "
                  imgClass="group-data-[view-type=card]:object-contain"
                  src={props.item.u}
                  fit="cover"
                  lazy
                  draggable={false}
                  fallback={() => <FileIcon data={iconData.value} fill grab={false} aria-hidden="true" />}
                />
              )
            : <FileIcon data={iconData.value} grab={false} aria-hidden="true" />}
        </span>
      )
    }

    function renderFilename() {
      return (
        <a
          href="#"
          role="button"
          aria-label={props.item.file_name}
          aria-pressed={props.selected}
          aria-disabled={props.disabled}
          tabindex={props.disabled ? -1 : 0}
          draggable={false}
          class="focus-visible:outline-primary inline-block max-w-full min-w-0 cursor-default group-data-[select-mode=true]:cursor-pointer focus:outline-none focus-visible:outline-2"
          onClick={event => event.preventDefault()}
          onKeydown={(event) => {
            if (event.key === ' ' && !props.disabled) {
              event.preventDefault()
              ;(event.currentTarget as HTMLElement).click()
            }
          }}
        >
          <FileName
            name={props.item.file_name}
            directory={isFolder.value}
            lines={props.view === 'card' ? 4 : 1}
            class={['text-base-content text-sm', props.view === 'card' && 'font-medium']}
          />
        </a>
      )
    }

    function renderOrigin() {
      return (
        <div class="ui-text-muted flex min-w-0 items-center gap-2 text-xs">
          <span class="flex min-w-0 items-center">
            <span class="shrink-0">原位置：</span>
            <FileName name={originLocation.value} directory />
          </span>
          {props.item.status === '-1' && <span class="text-primary shrink-0">还原中</span>}
        </div>
      )
    }

    function renderTime(className: string) {
      return (
        <time
          class={['app-font-time ui-text-muted min-w-0', className]}
          datetime={deletedIso.value}
          title={deletedFull.value ? `删除时间：${deletedFull.value}` : undefined}
          aria-label={deletedFull.value ? `删除时间：${deletedFull.value}` : undefined}
        >
          {deletedLabel.value}
        </time>
      )
    }

    function renderContent() {
      if (props.view === 'card') {
        return (
          <div class="flex min-w-0 flex-1 flex-col gap-1 p-3">
            <span class="relative min-w-0 text-left">
              {renderFilename()}
            </span>
            {renderOrigin()}
            <div class="ui-text-muted mt-auto flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs">
              {renderTime('whitespace-nowrap')}
              {fileSizeLabel.value && (
                <span class="app-font-file-size ml-auto text-right whitespace-nowrap">
                  {fileSizeLabel.value}
                </span>
              )}
            </div>
          </div>
        )
      }

      return (
        <div class="flex min-w-0 flex-1 flex-col gap-0.5 @min-[42rem]/files:flex-row @min-[42rem]/files:items-center @min-[42rem]/files:gap-4">
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="relative min-w-0 text-left">
              {renderFilename()}
            </span>
            {renderOrigin()}
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 @min-[42rem]/files:grid @min-[42rem]/files:shrink-0 @min-[42rem]/files:grid-cols-[6rem_9rem] @min-[42rem]/files:gap-x-4">
            {fileSizeLabel.value && (
              <span class="app-font-file-size ui-text-muted shrink-0 text-right text-xs whitespace-nowrap @min-[42rem]/files:col-start-1 @min-[42rem]/files:text-sm">
                {fileSizeLabel.value}
              </span>
            )}
            {renderTime('truncate whitespace-nowrap text-xs @min-[42rem]/files:col-start-2 @min-[42rem]/files:w-full @min-[42rem]/files:text-right @min-[42rem]/files:text-sm')}
          </div>
        </div>
      )
    }

    function renderMore() {
      if (props.onMore) {
        return (
          <div class={props.view === 'card' ? 'ui-z-cover absolute top-2 right-2' : 'flex w-11 shrink-0 items-center justify-end'}>
            <Button
              variant={props.view === 'card' ? 'solid' : 'ghost'}
              size={props.view === 'card' ? 'xs' : 'sm'}
              shape="circle"
              class={[
                'pointer-coarse:size-11',
                props.view === 'card' && cardMoreButtonHover,
                !props.menuOpen && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]:pointer-events-auto [@media(hover:hover)]:group-has-[:focus-visible]:opacity-100',
              ]}
              aria-label={`更多操作：${props.item.file_name}`}
              aria-haspopup="menu"
              aria-expanded={props.menuOpen}
              title="更多"
              disabled={props.disabled}
              onClick={(event: MouseEvent) => {
                event.stopPropagation()
                const button = event.currentTarget as HTMLElement
                button.focus({ preventScroll: true })
                const bounds = button.getBoundingClientRect()
                props.onMore?.({ x: bounds.left, y: bounds.bottom })
              }}
            >
              <Icon name={I.MORE} size="sm" aria-hidden="true" />
            </Button>
          </div>
        )
      }

      if (props.view === 'list') {
        return <div class="w-11 shrink-0" aria-hidden="true" />
      }

      return null
    }

    return () => (
      <div
        {...attrs}
        ref={itemRef}
        role="listitem"
        class={[
          appearance,
          attrs.class,
          unavailable.value && 'opacity-60',
        ]}
        data-checked={props.selected}
        data-disabled={props.disabled || undefined}
        data-file-list-index={props.index}
        data-in-viewport={inViewport.value}
        data-select-mode={props.selecting}
        data-selection-space={reserveCheckboxSpace.value || undefined}
        data-stripe={props.index % 2 === 1 ? 'even' : 'odd'}
        data-view-type={props.view}
        aria-posinset={props.index + 1}
        aria-setsize={props.setsize || undefined}
      >
        <FileItemCheckbox
          key={props.view}
          viewType={props.view}
          name={props.item.file_name}
          checked={props.selected}
          disabled={props.disabled}
          animate={inViewport.value}
          hoverSelect={hoverSelect.value}
          pathSelect={false}
          selectMode={props.selecting}
          onChecked={props.onToggle}
          onEnter={() => !props.disabled && props.onToggle(!props.selected)}
        />
        <div
          class={[
            `
              focus-visible:outline-primary
              cursor-default
              group-data-[select-mode=true]:cursor-pointer group-data-[view-type=card]:flex
              group-data-[view-type=card]:min-w-0 group-data-[view-type=card]:flex-1
              group-data-[view-type=card]:flex-col group-data-[view-type=list]:flex
              group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-1
              group-data-[view-type=list]:items-center group-data-[view-type=list]:gap-2
              group-data-[view-type=list]:py-1
              focus:outline-none
              focus-visible:outline-2 @min-[42rem]/files:group-data-[view-type=list]:gap-4
            `,
            inViewport.value
              ? 'group-data-[view-type=list]:transition-[padding-left] group-data-[view-type=list]:duration-300 group-data-[view-type=list]:ease-out motion-reduce:transition-none'
              : '',
            reserveCheckboxSpace.value && 'pl-9',
          ]}
        >
          {renderThumbnail()}
          {renderContent()}
        </div>
        {renderMore()}
      </div>
    )
  },
})
