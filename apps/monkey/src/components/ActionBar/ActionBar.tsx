import type { ActionMenuGroup, ActionMenuItem } from '@115master/ui'
import type { PropType } from 'vue'
import { ActionMenu, Button, scrollbar, Tooltip } from '@115master/ui'
import { computed, defineComponent, ref, shallowRef, toValue, triggerRef, watch } from 'vue'
import { I, Icon } from '@/icons'

/**
 * 分组操作栏
 */
const ActionBar = defineComponent({
  name: 'ActionBar',
  props: {
    variant: {
      type: String as PropType<'ghost' | 'solid'>,
      default: 'ghost',
    },
    groups: {
      type: Array as PropType<readonly ActionMenuGroup[]>,
      required: true,
    },
    overflowIds: {
      type: Array as PropType<readonly string[]>,
      default: () => [],
    },
  },
  setup: (props) => {
    const loading = ref(new Set<string>())
    const moreTrigger = shallowRef<HTMLElement>()
    const moreOpen = ref(false)
    const visibleGroups = computed(() => props.groups.map(group =>
      group.filter(item => item.visible === undefined || toValue(item.visible)),
    ))
    const overflowIds = computed(() => new Set(props.overflowIds))
    const barGroups = computed(() => visibleGroups.value
      .map(group => group.filter(item => !overflowIds.value.has(item.id)))
      .filter(group => group.length > 0))
    const overflowGroups = computed(() => visibleGroups.value
      .map(group => group.filter(item => overflowIds.value.has(item.id)))
      .filter(group => group.length > 0))
    const hasOverflow = computed(() => overflowGroups.value.length > 0)

    watch(hasOverflow, (available) => {
      if (!available) {
        moreOpen.value = false
        moreTrigger.value = undefined
      }
    })

    function setLoading(item: ActionMenuItem, value: boolean) {
      if (value) {
        loading.value.add(item.id)
        triggerRef(loading)
        return
      }
      loading.value.delete(item.id)
      triggerRef(loading)
    }

    function select(item: ActionMenuItem) {
      if (loading.value.has(item.id))
        return
      const result = item.onSelect()
      if (result instanceof Promise) {
        setLoading(item, true)
        result.finally(() => {
          setLoading(item, false)
        })
      }
    }

    function focus(event: FocusEvent) {
      if (event.target instanceof HTMLElement)
        event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }

    function toggleMore(event: MouseEvent) {
      if (!(event.currentTarget instanceof HTMLElement))
        return
      moreTrigger.value = event.currentTarget
      moreTrigger.value.focus({ preventScroll: true })
      moreOpen.value = !moreOpen.value
    }

    return () => {
      const buttonClass = props.variant === 'solid'
        ? 'hover:bg-base-content/10 disabled:text-base-content/25 h-10 w-10 border-0 shadow-none'
        : 'h-11 w-11'

      return (
        <div
          class={[
            'pointer-events-auto inline-flex min-h-10 max-w-[min(100%,calc(100vw-1rem))] items-center justify-start overflow-x-auto p-1 text-sm leading-none font-medium whitespace-nowrap',
            props.variant === 'solid'
              ? '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
              : ['gap-3', ...scrollbar('xs')],
          ]}
          data-ui-scrollbar-hidden={props.variant === 'solid' ? '' : undefined}
          onFocusin={focus}
        >
          {barGroups.value.map((group, index) => (
            <div key={group.map(item => item.id).join(':')} class="flex shrink-0 items-center justify-center">
              {props.variant === 'solid' && index > 0 && <span aria-hidden="true" class="bg-base-content/15 mx-1.5 h-5 w-px shrink-0" />}
              {group.map((item) => {
                const isLoading = loading.value.has(item.id)
                const label = toValue(item.label)
                const tone = item.tone === undefined ? 'default' : toValue(item.tone)

                return (
                  <Tooltip
                    key={item.id}
                    content={label}
                    placement="top"
                  >
                    <Button
                      aria-label={label}
                      variant="ghost"
                      shape="circle"
                      class={['relative', buttonClass]}
                      disabled={isLoading || (item.disabled === undefined ? false : toValue(item.disabled))}
                      onClick={() => select(item)}
                    >
                      <span
                        class={[
                          'loading loading-spinner loading-md',
                          'absolute inset-0 m-auto',
                          'transition-all ease-[var(--ui-ease-standard)]',
                          isLoading ? 'opacity-100' : 'opacity-0',
                        ]}
                      />
                      {item.leading && (
                        <span
                          class={[
                            'flex size-5 items-center justify-center [&>*]:size-5',
                            'transition-all ease-[var(--ui-ease-standard)]',
                            tone === 'primary' ? 'text-primary' : '',
                            tone === 'destructive' ? 'text-error' : '',
                            isLoading ? 'opacity-20' : '',
                          ]}
                          aria-hidden="true"
                        >
                          {item.leading()}
                        </span>
                      )}
                    </Button>
                  </Tooltip>
                )
              })}
            </div>
          ))}
          {hasOverflow.value && (
            <Button
              aria-label="更多文件操作"
              aria-haspopup="menu"
              aria-expanded={moreOpen.value}
              variant="ghost"
              shape="circle"
              class={['shrink-0', buttonClass]}
              onClick={toggleMore}
            >
              <Icon name={I.MORE} size="sm" aria-hidden="true" />
            </Button>
          )}
          {hasOverflow.value && (
            <ActionMenu
              aria-label="更多文件操作"
              anchor={moreTrigger.value}
              placement="top-end"
              class="max-h-[calc(100dvh-1.25rem)] flex-nowrap overflow-y-auto"
              groups={overflowGroups.value}
              open={moreOpen.value}
              onUpdate:open={open => moreOpen.value = open}
            />
          )}
        </div>
      )
    }
  },
})

export default ActionBar
