import type { PropType } from 'vue'
import type { LocationGroup, LocationItem } from './locationCatalog'
import { FileName, Loading } from '@115master/ui'
import { computed, defineComponent, ref } from 'vue'
import LocationIcon from '@/components/LocationIcon/LocationIcon'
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
  /** 头像以目录名为键，由调用方查询，位置列表不发起网络请求。 */
  avatars: Object as PropType<Readonly<Record<string, string | undefined>>>,
  variant: {
    type: String as PropType<'rail' | 'sheet' | 'strip'>,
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

const FileBrowserLocations = defineComponent({
  name: 'FileBrowserLocations',
  props,
  setup(props, { slots }) {
    const expanded = ref(false)
    const opened = ref<string[]>([])

    function values(group: LocationGroup) {
      if (!['recent', 'moves'].includes(group.key) || opened.value.includes(group.key))
        return group.items
      return group.items.slice(0, 10)
    }

    function limited(group: LocationGroup) {
      return ['recent', 'moves'].includes(group.key) && group.items.length > 10
    }

    function toggle(key: string) {
      opened.value = opened.value.includes(key)
        ? opened.value.filter(value => value !== key)
        : [...opened.value, key]
    }

    const locations = computed(() => props.groups.flatMap(group => values(group).map(value => ({ group, value }))))
    const activeKey = computed(() => {
      if (!props.activeCid)
        return undefined
      for (const group of props.groups) {
        const match = group.items.find(entry => entry.cid === props.activeCid)
        if (match)
          return match.key
      }
      return undefined
    })

    function open(cid: string) {
      expanded.value = false
      props.onOpen(cid)
    }

    function isActive(value: LocationItem) {
      return activeKey.value !== undefined && activeKey.value === value.key
    }

    function locationClass(value: LocationItem) {
      return isActive(value)
        ? 'bg-primary/10 hover:bg-primary/15 text-primary font-medium'
        : 'hover:bg-base-content/5'
    }

    function item(group: LocationGroup, value: LocationItem) {
      return (
        <li key={value.key}>
          <button
            type="button"
            aria-current={isActive(value) ? 'location' : undefined}
            aria-label={`${group.label}：${value.label}`}
            class={[
              'focus-visible:ring-primary flex w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none',
              locationClass(value),
              props.variant === 'sheet' ? 'h-11' : 'h-9',
            ]}
            title={value.label}
            onClick={() => open(value.cid)}
          >
            {group.key === 'root' && <Icon name={I.ALL_FILE} size="sm" />}
            {group.key === 'default' && <LocationIcon icon={value.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER} />}
            {group.key === 'shortcuts' && <LocationIcon avatar={props.avatars?.[value.label.trim()]} />}
            {slots.label?.(value) ?? <FileName name={value.label} directory title={false} />}
          </button>
        </li>
      )
    }

    function chip(group: LocationGroup, value: LocationItem) {
      return (
        <button
          key={value.key}
          type="button"
          aria-current={isActive(value) ? 'location' : undefined}
          aria-label={`${group.label}：${value.label}`}
          class={[
            'focus-visible:ring-primary flex h-9 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm focus-visible:ring-2 focus-visible:outline-none',
            locationClass(value),
          ]}
          title={value.label}
          onClick={() => open(value.cid)}
        >
          {group.key === 'root' && <Icon name={I.ALL_FILE} size="xs" />}
          {group.key === 'default' && <LocationIcon icon={value.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER} size="sm" />}
          {group.key === 'shortcuts' && <LocationIcon avatar={props.avatars?.[value.label.trim()]} size="sm" />}
          <FileName class="max-w-28" name={value.label} directory truncate="end" title={false} />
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
              {expanded.value && props.groups.filter(limited).map(group => (
                <button
                  key={`more:${group.key}`}
                  type="button"
                  aria-expanded={opened.value.includes(group.key)}
                  aria-label={opened.value.includes(group.key)
                    ? `收起${group.label}目录`
                    : `显示其余 ${group.items.length - 10} 个${group.label}目录`}
                  class="bg-base-content/5 ui-text-muted hover:bg-base-content/10 hover:text-base-content focus-visible:ring-primary flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                  onClick={() => toggle(group.key)}
                >
                  <Icon
                    name={I.ARROW_DOWN}
                    size="xs"
                    class={opened.value.includes(group.key) ? 'rotate-180 transition-transform motion-reduce:transition-none' : 'transition-transform motion-reduce:transition-none'}
                  />
                  {opened.value.includes(group.key)
                    ? '收起'
                    : `显示其余 ${group.items.length - 10} 个`}
                </button>
              ))}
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
          class={[
            'shrink-0 px-3',
            props.variant === 'sheet'
              ? 'w-full bg-transparent py-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
              : 'w-full bg-(--ui-surface-subtle-bg) pt-2 pb-4',
          ]}
          data-file-browser-locations={props.variant}
        >
          {props.groups.filter(group => group.items.length > 0 || group.state !== 'ready').map(group => (
            <section key={group.key} class="mb-4 last:mb-0">
              <h3 class="ui-text-muted mb-1.5 px-3 text-xs font-medium">
                {group.label}
              </h3>
              <ul class="flex flex-col gap-0.5">
                {values(group).map(value => item(group, value))}
                {limited(group) && (
                  <li>
                    <button
                      type="button"
                      aria-expanded={opened.value.includes(group.key)}
                      aria-label={opened.value.includes(group.key)
                        ? `收起${group.label}目录`
                        : `显示其余 ${group.items.length - 10} 个${group.label}目录`}
                      class="ui-text-muted hover:bg-base-content/5 hover:text-base-content focus-visible:ring-primary flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      onClick={() => toggle(group.key)}
                    >
                      <Icon
                        name={I.ARROW_DOWN}
                        size="xs"
                        class={opened.value.includes(group.key) ? 'rotate-180 transition-transform motion-reduce:transition-none' : 'transition-transform motion-reduce:transition-none'}
                      />
                      {opened.value.includes(group.key)
                        ? '收起'
                        : `显示其余 ${group.items.length - 10} 个`}
                    </button>
                  </li>
                )}
              </ul>
              {group.state === 'loading' && group.items.length === 0 && (
                <div class="px-3 py-2">
                  <Loading variant="text" size="xs" label="正在加载…" />
                </div>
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
