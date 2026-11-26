import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { format } from '@115master/utils'
import dayjs from 'dayjs'
import { defineComponent } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import FileName from '@/components/FileName'
import { ALL_FILES_LABEL } from '@/constants'

export default defineComponent({
  name: 'TrashItem',
  props: {
    item: { type: Object as PropType<Share.Entity.RbItem>, required: true },
    view: { type: String as PropType<'list' | 'card'>, default: 'list' },
    selected: Boolean,
    selecting: Boolean,
    disabled: Boolean,
    onToggle: { type: Function as PropType<(checked: boolean) => void>, required: true },
  },
  setup(props) {
    return () => (
      <li
        role="listitem"
        class="group hover:bg-base-content/5 data-[view-type=list]:even:bg-base-content/[0.03] dark:data-[view-type=list]:even:bg-base-content/5 dark:hover:bg-base-content/10 data-[checked=true]:bg-primary/10! data-[checked=true]:hover:bg-primary/15! data-[checked=true]:ring-primary/10 @container relative flex min-w-0 rounded-xs data-[view-type=card]:flex-col data-[view-type=card]:rounded-lg data-[view-type=card]:data-[checked=true]:ring-6 data-[view-type=list]:items-center data-[view-type=list]:overflow-x-clip data-[view-type=list]:px-(--main-content-gutter) max-sm:select-none max-sm:[-webkit-touch-callout:none]"
        data-checked={props.selected}
        data-view-type={props.view}
      >
        <label
          key={props.view}
          class={[
            'ui-z-cover absolute flex items-center transition duration-300 ease-[var(--ui-ease-move)] group-data-[view-type=card]:top-3 group-data-[view-type=card]:left-3 group-data-[view-type=list]:top-1/2 group-data-[view-type=list]:left-0 group-data-[view-type=list]:w-9 group-data-[view-type=list]:-translate-y-1/2 motion-reduce:transition-none',
            props.selecting ? 'group-data-[view-type=list]:translate-x-[var(--main-content-gutter)]' : 'pointer-events-none group-data-[view-type=card]:opacity-0 group-data-[view-type=list]:-translate-x-9',
          ]}
        >
          <input
            type="checkbox"
            class={[
              'checkbox checkbox-sm checked:bg-primary checked:text-primary-content checked:border-primary',
              !props.selected ? 'group-data-[view-type=card]:border-black/25 group-data-[view-type=card]:bg-white group-data-[view-type=card]:shadow-sm' : '',
            ]}
            aria-label={`选择 ${props.item.file_name}`}
            aria-hidden={!props.selecting}
            checked={props.selected}
            disabled={props.disabled}
            tabindex={props.selecting ? 0 : -1}
            onChange={event => props.onToggle((event.target as HTMLInputElement).checked)}
          />
        </label>
        <a
          href="#"
          role="button"
          aria-label={props.item.file_name}
          aria-pressed={props.selected}
          aria-disabled={props.disabled}
          tabindex={props.disabled ? -1 : 0}
          draggable={false}
          class={[
            'focus-visible:outline-primary flex min-w-0 flex-1 cursor-default transition-[padding-left] duration-300 ease-[var(--ui-ease-move)] group-data-[view-type=card]:flex-col group-data-[view-type=list]:items-center group-data-[view-type=list]:gap-3 group-data-[view-type=list]:py-1 focus:outline-none focus-visible:outline-2 motion-reduce:transition-none',
            props.selecting ? 'cursor-pointer group-data-[view-type=list]:pl-9' : '',
          ]}
          onClick={event => event.preventDefault()}
          onKeydown={(event) => {
            if (event.key === ' ' && !props.disabled) {
              event.preventDefault()
              ;(event.currentTarget as HTMLElement).click()
            }
          }}
        >
          <span class="group-data-[view-type=card]:bg-base-content/10 flex shrink-0 items-center justify-center group-data-[view-type=card]:aspect-video group-data-[view-type=card]:min-h-0 group-data-[view-type=card]:w-full group-data-[view-type=card]:rounded-lg group-data-[view-type=list]:size-14">
            <FileIcon
              data={{
                fc: props.item.type === '2' ? 0 : 1,
                iv: props.item.iv ?? 0,
                ico: (props.item.ico || props.item.file_name.split('.').pop() || '').toLowerCase(),
                vdi: props.item.vdi,
              }}
              aria-hidden="true"
            />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-1 group-data-[view-type=card]:w-full group-data-[view-type=card]:p-3 @[560px]:group-data-[view-type=list]:flex-row @[560px]:group-data-[view-type=list]:items-center @[560px]:group-data-[view-type=list]:gap-4">
            <span class="min-w-0 flex-1">
              <FileName name={props.item.file_name} directory={props.item.type === '2'} lines={props.view === 'card' ? 4 : 1} class="text-sm group-data-[view-type=card]:font-medium" />
              <span class="text-base-content/50 flex min-w-0 text-xs">
                <span class="shrink-0">原位置：</span>
                <FileName name={Number(props.item.cid) === 0 ? ALL_FILES_LABEL : props.item.parent_name || ALL_FILES_LABEL} directory />
              </span>
            </span>
            <span class="text-base-content/50 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs group-data-[view-type=card]:flex-col group-data-[view-type=card]:items-start">
              {props.item.status === '-1' && <span class="text-primary">还原中</span>}
              <span class="app-font-file-size @[560px]:group-data-[view-type=list]:w-20">{props.item.type === '2' ? '文件夹' : format.fileSize(Number(props.item.file_size))}</span>
              <time class="app-font-time @[560px]:group-data-[view-type=list]:w-36 @[560px]:group-data-[view-type=list]:text-right" title="删除时间" datetime={dayjs.unix(Number(props.item.dtime)).toISOString()}>{dayjs.unix(Number(props.item.dtime)).format('YYYY-MM-DD HH:mm')}</time>
            </span>
          </span>
        </a>
      </li>
    )
  },
})
