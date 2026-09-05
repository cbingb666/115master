import type { ExtractPublicPropTypes, PropType } from 'vue'
import type { LocationGroup, LocationItem } from './locationCatalog'
import { computed, defineComponent, ref } from 'vue'
import { I, Icon } from '@/icons'

const props = {
  activeCid: {
    type: String,
    required: true,
  },
  groups: {
    type: Array as PropType<readonly LocationGroup[]>,
    required: true,
  },
  variant: {
    type: String as PropType<'rail' | 'strip'>,
    required: true,
  },
  onOpen: {
    type: Function as PropType<(cid: string) => void>,
    default: () => {},
  },
  onRetry: {
    type: Function as PropType<(key: string) => void>,
    default: () => {},
  },
} as const

export type FileBrowserLocationsProps = ExtractPublicPropTypes<typeof props>

const FileBrowserLocations = defineComponent({
  name: 'FileBrowserLocations',
  props,
  setup(props) {
    const expanded = ref(false)
    const locations = computed(() => props.groups.flatMap(group => group.items.map(value => ({ group, value }))))

    function open(cid: string) {
      expanded.value = false
      props.onOpen(cid)
    }

    function item(group: LocationGroup, value: LocationItem) {
      return (
        <li key={value.key}>
          <button
            type="button"
            aria-current={props.activeCid === value.cid ? 'location' : undefined}
            aria-label={`${group.label}：${value.label}`}
            class="hover:bg-base-content/5 aria-[current=location]:bg-primary/10 aria-[current=location]:text-primary focus-visible:ring-primary flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
            title={value.label}
            onClick={() => open(value.cid)}
          >
            <Icon name={group.key === 'root' ? I.ALL_FILE : I.SHORTCUT} size="sm" />
            <span class="min-w-0 truncate">{value.label}</span>
          </button>
        </li>
      )
    }

    function chip(group: LocationGroup, value: LocationItem) {
      return (
        <button
          key={value.key}
          type="button"
          aria-current={props.activeCid === value.cid ? 'location' : undefined}
          aria-label={`${group.label}：${value.label}`}
          class="bg-base-content/5 hover:bg-base-content/10 aria-[current=location]:bg-primary/15 aria-[current=location]:text-primary focus-visible:ring-primary flex h-9 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm focus-visible:ring-2 focus-visible:outline-none"
          title={value.label}
          onClick={() => open(value.cid)}
        >
          <Icon name={group.key === 'root' ? I.ALL_FILE : I.SHORTCUT} size="xs" />
          <span class="max-w-28 truncate">{value.label}</span>
        </button>
      )
    }

    function fault(group: LocationGroup) {
      if (!group.error)
        return undefined
      return (
        <div class="text-error px-3 text-xs" role="status">
          <p class="truncate" title={group.error.message}>{group.error.message}</p>
          <button
            type="button"
            class="focus-visible:ring-primary mt-1 rounded font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => props.onRetry(group.key)}
          >
            重新加载
            {group.label}
          </button>
        </div>
      )
    }

    return () => {
      if (props.variant === 'strip') {
        const visible = expanded.value ? locations.value : locations.value.slice(0, 4)
        return (
          <nav
            aria-label="位置"
            class="border-base-content/5 border-t px-4 py-2"
            data-file-browser-locations="strip"
          >
            <div class={expanded.value ? 'grid grid-cols-2 gap-1.5' : 'flex min-w-0 gap-2 overflow-x-auto'}>
              {visible.map(({ group, value }) => chip(group, value))}
              {props.groups.filter(group => group.state === 'error' || group.state === 'stale').map(group => fault(group))}
              {locations.value.length > 4 && (
                <button
                  type="button"
                  aria-expanded={expanded.value}
                  class="hover:bg-base-content/10 focus-visible:ring-primary h-9 shrink-0 rounded-full px-3 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none"
                  onClick={() => expanded.value = !expanded.value}
                >
                  {expanded.value ? '收起' : '全部位置'}
                </button>
              )}
            </div>
          </nav>
        )
      }

      return (
        <nav
          aria-label="位置"
          class="bg-base-content/2 border-base-content/5 w-52 shrink-0 border-r px-3 py-4"
          data-file-browser-locations="rail"
        >
          {props.groups.filter(group => group.items.length > 0 || group.state !== 'ready').map(group => (
            <section key={group.key} class="mb-4 last:mb-0">
              <h3 class="text-base-content/50 mb-1.5 px-3 text-xs font-medium">
                {group.label}
              </h3>
              <ul class="flex flex-col gap-0.5">
                {group.items.map(value => item(group, value))}
              </ul>
              {group.state === 'loading' && group.items.length === 0 && (
                <p class="text-base-content/45 px-3 py-2 text-xs" role="status">正在加载…</p>
              )}
              {(group.state === 'error' || group.state === 'stale') && fault(group)}
            </section>
          ))}
        </nav>
      )
    }
  },
})

export default FileBrowserLocations
